// Гидрация: довести локальную копию до актуальной (скачивание).

use super::put::is_mov_name;
use super::*;

// ─── Гидрация ────────────────────────────────────────────────────────────────

/// Что решили делать после осмотра индекса. Считается под коротким локом,
/// исполняется без него.
#[derive(Debug, Clone)]
enum Plan {
    NoOp(EnsureOutcome),
    Download {
        file_id: String,
        project_id: String,
        s3_key: String,
        expected_etag: Option<String>,
        size: Option<i64>,
    },
}

impl StorageService {
    /// Сделать так, чтобы по этому пути лежал актуальный файл.
    ///
    /// Принимает путь, который у вызывающего кода УЖЕ есть, — не `file_id`. Это
    /// осознанно: шов встраивается в существующий код заменой
    /// `readFile(p)` → `readFile(ensureLocal(p))`, без переписывания.
    ///
    /// Создать папку зеркала на диске — по требованию, вместе с её подпапками.
    ///
    /// Структуру целиком материализовать не нужно: она видна из каталога и без
    /// диска. Папка нужна физически ровно в двух случаях — её открыли в Finder и
    /// в неё кладут файл. Оба случая зовут это.
    ///
    /// Подпапки создаём тоже: «открыть папку» человек понимает как «увидеть в
    /// Finder её структуру», а не одну пустую директорию.
    ///
    /// `false` — путь не под зеркалом (создавать нечего, это не наша забота).
    pub async fn ensure_dir(&self, path: &Path) -> Result<bool, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Ok(false);
        }

        // Проверяем, что путь вообще осмыслен: класть папку по опечатке внутрь
        // зеркала — значит намусорить там, где мусор потом примут за данные.
        let node = match paths::classify(&root, &self.dirs(), path) {
            Some(crate::storage::MirrorNode::Unknown) | None => {
                return Err(format!("Папка не найдена в каталоге: {}", path.display()))
            }
            Some(n) => n,
        };

        std::fs::create_dir_all(path)
            .map_err(|e| format!("create_dir_all {}: {e}", path.display()))?;

        // Внутри проекта достраиваем подпапки, известные каталогу.
        if let crate::storage::MirrorNode::Folder {
            project_id,
            folder_path,
        } = node
        {
            let pid = project_id.clone();
            let known = self.with_sync(move |s| s.index.folder_paths(&pid)).await?;
            let prefix = if folder_path.is_empty() {
                String::new()
            } else {
                format!("{folder_path}/")
            };
            for rel in known {
                // Только то, что лежит ВНУТРИ запрошенной папки.
                let Some(tail) = rel.strip_prefix(&prefix) else {
                    continue;
                };
                if tail.is_empty() || (prefix.is_empty() && rel.is_empty()) {
                    continue;
                }
                let mut p = path.to_path_buf();
                for seg in tail.split('/').filter(|s| !s.is_empty()) {
                    p.push(seg);
                }
                let _ = std::fs::create_dir_all(&p);
            }
        }
        Ok(true)
    }

    /// Локальные копии, которые можно освободить.
    ///
    /// Только состояние `Fresh`: копия совпадает с облаком, и удалить её
    /// безопасно. Изменённое локально или ещё не залитое сюда НЕ попадает —
    /// иначе кнопка «удалить копию» стала бы кнопкой «потерять работу».
    pub async fn local_files(&self) -> Result<Vec<LocalFileRow>, String> {
        let candidates = self.with_sync(|s| s.index.eviction_candidates()).await?;
        let root = self.mirror_root();
        let dirs = self.dirs();

        let mut out: Vec<LocalFileRow> = candidates
            .into_iter()
            .filter(|c| c.state == crate::storage::FileState::Fresh)
            .map(|c| {
                let path = std::path::PathBuf::from(&c.local_path);
                // Имя клиента и проекта берём из раскладки, а не из пути: путь
                // человеку читать долго, а раскладка уже знает эти имена.
                let project = parse_mirror_path(&root, &dirs, &path)
                    .and_then(|loc| dirs.dirs_of(&loc.project_id).cloned())
                    .map(|(client, proj)| format!("{client} / {proj}"))
                    .unwrap_or_default();
                LocalFileRow {
                    file_id: c.file_id,
                    name: c.name,
                    path: c.local_path,
                    project,
                    size_bytes: c.local_size,
                    last_access: c.last_access,
                    pinned: c.pinned,
                }
            })
            .collect();

        // Самые крупные сверху: освобождают место они.
        out.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        Ok(out)
    }

    /// Удалить локальную копию одного файла, оставив его в облаке.
    ///
    /// Отказываемся, если копия не `Fresh`: незалитые байты существуют только
    /// здесь, и удаление означало бы их потерю.
    pub async fn drop_local(&self, file_id: &str) -> Result<i64, String> {
        let id = file_id.to_string();
        let st = self
            .with_sync({
                let id = id.clone();
                move |s| s.index.badge_state(&id)
            })
            .await?
            .ok_or_else(|| format!("Нет локальной копии: {file_id}"))?;

        if st.state != crate::storage::FileState::Fresh {
            return Err(format!(
                "Копия не синхронизирована ({:?}) — сначала дождитесь заливки",
                st.state
            ));
        }

        let path = self.mirror_path_for(&id).await?;
        let freed = std::fs::metadata(&path)
            .map(|m| m.len() as i64)
            .unwrap_or(0);
        // Файла может не быть — удалили мимо программы. Это не ошибка, состояние
        // всё равно надо привести в порядок.
        let _ = std::fs::remove_file(&path);
        self.with_sync(move |s| s.index.mark_evicted(&id)).await?;
        Ok(freed)
    }

    /// Файлы в зеркале, которые надо залить: положенные человеком и изменённые им.
    ///
    /// `detect_local_changes` находит только правки того, что УЖЕ есть в каталоге.
    /// Новый файл, брошенный в папку через Finder, каталогу неизвестен, и без
    /// отдельного обхода он остался бы лежать локально навсегда.
    /// Всё, что лежит здесь и не уехало в облако.
    ///
    /// Два источника, и оба нужны: обход зеркала находит файлы, которых в каталоге
    /// нет вовсе, а `local_modified_paths` — те, что в каталоге есть, но здесь их
    /// правили. Ни один из двух списков сам по себе на вопрос «всё ли отправлено»
    /// не отвечает.
    pub async fn not_uploaded(&self, limit: usize) -> Result<Vec<NotUploadedRow>, String> {
        let root = self.mirror_root();
        let новые = self.pending_uploads(limit).await?;
        // Правленые — из индекса, но и их показываем только из папок охвата: папку
        // убрали из программы — её копии больше не наша забота.
        let правленые = self.retain_in_scope(self.local_modified_paths().await?);

        let mut rows = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for (path, base) in новые
            .into_iter()
            .map(|p| (p, "new"))
            .chain(правленые.into_iter().map(|p| (p, "modified")))
        {
            if !seen.insert(path.clone()) {
                continue;
            }
            let md = std::fs::metadata(&path).ok();
            // Ручная остановка важнее причины появления: она объясняет, почему файл
            // стоит, и её человек ищет в этом списке в первую очередь.
            let reason = if self.is_upload_declined(&path) {
                "stopped"
            } else {
                base
            };
            let folder = path
                .parent()
                .and_then(|d| d.strip_prefix(&root).ok())
                .map(|r| r.to_string_lossy().to_string())
                .unwrap_or_default();
            rows.push(NotUploadedRow {
                name: path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default(),
                path: path.to_string_lossy().to_string(),
                folder,
                size_bytes: md.as_ref().map(|m| m.len() as i64).unwrap_or(0),
                mtime: md
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0),
                reason: reason.to_string(),
            });
        }
        Ok(rows)
    }

    pub async fn pending_uploads(&self, limit: usize) -> Result<Vec<PathBuf>, String> {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return Ok(Vec::new());
        }

        let mut out = Vec::new();
        // Только папки, добавленные в программу. Остальное содержимое зеркала не
        // наше: его могла положить другая программа на этой машине, и каталог
        // ЭТОЙ программы о нём не знает — без охвата каждый такой файл выглядел бы
        // новым и уезжал бы в облако заново.
        let mut stack = self.scope_walk_roots(&root);
        while let Some(dir) = stack.pop() {
            if out.len() >= limit {
                break;
            }
            let Ok(rd) = std::fs::read_dir(&dir) else {
                continue;
            };
            for de in rd.flatten() {
                let path = de.path();
                let name = de.file_name().to_string_lossy().to_string();
                // Скрытые и огрызки недокачанных файлов не наши.
                if name.starts_with('.') || name.ends_with(".part") {
                    continue;
                }
                if de.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                    stack.push(path);
                    continue;
                }
                if out.len() >= limit {
                    break;
                }
                // Файл вне логической структуры (например, брошен в корень зеркала)
                // заливать некуда — пропускаем молча.
                let Some(loc) = parse_mirror_path(&root, &self.dirs(), &path) else {
                    continue;
                };
                let known = self
                    .with_sync({
                        let loc = loc.clone();
                        move |s| {
                            s.index
                                .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
                        }
                    })
                    .await?;
                if known.is_none() {
                    out.push(path);
                }
            }
        }
        Ok(out)
    }

    /// Разобрать путь в зеркале, отличая «это не файл» от «карта устарела».
    ///
    /// Обе ситуации выглядят одинаково — `parse_mirror_path` вернул `None`, — но
    /// значат противоположное. Первая нормальна (папка проекта, папка клиента).
    /// Вторая означает, что клиента или проект переименовали, и путь больше не
    /// узнаётся. Если ответить «не в зеркале», файл молча не скачается, а
    /// обработка получит путь к несуществующему файлу — худший вид ошибки.
    /// Поэтому на неизвестном пути сначала пересобираем карту, а потом ругаемся.
    async fn resolve_file(
        &self,
        root: &Path,
        path: &Path,
    ) -> Result<Option<crate::storage::MirrorLocation>, String> {
        if let Some(loc) = parse_mirror_path(root, &self.dirs(), path) {
            return Ok(Some(loc));
        }
        if !matches!(
            paths::classify(root, &self.dirs(), path),
            Some(crate::storage::MirrorNode::Unknown)
        ) {
            return Ok(None); // Честно не файл: корень, клиент или папка проекта.
        }

        self.refresh_dirs().await;
        if let Some(loc) = parse_mirror_path(root, &self.dirs(), path) {
            return Ok(Some(loc));
        }
        if matches!(
            paths::classify(root, &self.dirs(), path),
            Some(crate::storage::MirrorNode::Unknown)
        ) {
            return Err(format!(
                "Путь в зеркале не опознан: {}. Обновите список проектов — клиента или проект могли переименовать.",
                path.display()
            ));
        }
        Ok(None)
    }

    /// **Вне зеркала — no-op.** Поэтому вызов можно ставить везде, где путь
    /// превращается в файл, не разбираясь «здесь надо или нет».
    pub async fn ensure_local(&self, path: &Path) -> Result<EnsureResult, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Ok(EnsureResult {
                path: path.to_string_lossy().to_string(),
                outcome: EnsureOutcome::NotInMirror,
                bytes: None,
            });
        }

        let Some(loc) = self.resolve_file(&root, path).await? else {
            // Под зеркалом, но не файл (например, сама папка проекта).
            return Ok(EnsureResult {
                path: path.to_string_lossy().to_string(),
                outcome: EnsureOutcome::NotInMirror,
                bytes: None,
            });
        };

        // Перед решением сверяемся с диском: без этого `ensure_local` спокойно
        // затрёт файл, который правили руками, — состояние `LocalModified` просто
        // никогда бы не появилось.
        if let Some(e) = self
            .with_sync({
                let loc = loc.clone();
                move |s| {
                    s.index
                        .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
                }
            })
            .await?
        {
            self.detect_local_change(&e.id).await?;
        }

        let plan = self.plan_for(&loc, path).await?;

        let (file_id, project_id, s3_key, expected_etag, size) = match plan {
            Plan::NoOp(outcome) => {
                return Ok(EnsureResult {
                    path: path.to_string_lossy().to_string(),
                    outcome,
                    bytes: None,
                })
            }
            Plan::Download {
                file_id,
                project_id,
                s3_key,
                expected_etag,
                size,
            } => (file_id, project_id, s3_key, expected_etag, size),
        };

        // Single-flight: пока один качает, остальные ждут здесь.
        let lock = self.file_lock(&file_id);
        let _guard = lock.lock().await;

        // Перепроверка под локом: пока ждали, файл мог уже скачаться.
        let recheck = self.plan_for(&loc, path).await?;
        if let Plan::NoOp(outcome) = recheck {
            self.drop_file_lock(&file_id);
            return Ok(EnsureResult {
                path: path.to_string_lossy().to_string(),
                outcome,
                bytes: None,
            });
        }

        let res = self
            .download(
                &file_id,
                &project_id,
                &s3_key,
                expected_etag.as_deref(),
                size,
                path,
            )
            .await;
        if matches!(&res, Ok(result) if result.outcome == EnsureOutcome::Downloaded)
            && is_mov_name(&loc.name)
        {
            if let Err(error) = self.ensure_mov_poster(&loc, path, &s3_key).await {
                // Скачивание исходника уже завершено и не зависит от технического кадра.
                eprintln!("[storage] MOV poster skipped after hydrate: {error}");
            }
        }
        self.drop_file_lock(&file_id);
        res
    }

    /// Дерево решений из R2_SYNC_PLAN.md, 6.1. Только БД и один `exists` —
    /// в сеть здесь не ходим.
    async fn plan_for(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
        path: &Path,
    ) -> Result<Plan, String> {
        let loc = loc.clone();
        let target = path.to_path_buf();
        self.with_sync(move |s| {
            let entry = s
                .index
                .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)?;

            let Some(e) = entry else {
                // В индексе нет. Если файл на диске есть — его положили руками:
                // это LocalOnly, его надо залить, а не качать. Перепутать нельзя:
                // попытка скачать несуществующее в облаке падает непонятно.
                return Ok(if target.exists() {
                    Plan::NoOp(EnsureOutcome::LocalOnly)
                } else {
                    Plan::NoOp(EnsureOutcome::NotInMirror)
                });
            };

            let Some(s3_key) = e.s3_key.clone() else {
                // Логическая папка: качать нечего, но каталог на диске создадим.
                std::fs::create_dir_all(&target)
                    .map_err(|err| format!("create_dir_all {}: {err}", target.display()))?;
                return Ok(Plan::NoOp(EnsureOutcome::AlreadyFresh));
            };

            let badge = s.index.badge_state(&e.id)?;
            let state = badge.map(|b| b.state).unwrap_or(FileState::Cloud);

            // Быстрый путь: копия есть и совпадает с облаком — ни одного запроса.
            let fresh_on_disk = matches!(state, FileState::Fresh) && target.exists();
            if fresh_on_disk {
                s.index.touch_access(&e.id)?;
                return Ok(Plan::NoOp(EnsureOutcome::AlreadyFresh));
            }

            // Локально правили и не заливали — качать нельзя, затрём работу.
            if matches!(state, FileState::LocalModified | FileState::Conflict) && target.exists() {
                return Ok(Plan::NoOp(EnsureOutcome::LocalOnly));
            }

            Ok(Plan::Download {
                file_id: e.id.clone(),
                project_id: e.project_id.clone(),
                s3_key,
                expected_etag: e.content_hash.clone().or(e.etag.clone()),
                size: e.size_bytes,
            })
        })
        .await
    }

    /// Скачивание. Глобальный лок здесь НЕ держится.
    async fn download(
        &self,
        file_id: &str,
        project_id: &str,
        s3_key: &str,
        expected_version: Option<&str>,
        expected_size: Option<i64>,
        target: &Path,
    ) -> Result<EnsureResult, String> {
        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;

        // Ссылка запрашивается ЗДЕСЬ, а не заранее пачкой: TTL по умолчанию час,
        // и на длинной очереди заранее выписанные ссылки протухнут.
        let presigned = provider
            .presign_get(project_id, s3_key, Some(3600))
            .await
            .map_err(|e| e.to_string())?;

        let transfer_id = self
            .with_sync(|s| {
                s.index.set_state(file_id, "Downloading", None)?;
                s.index.enqueue_transfer(
                    Some(file_id),
                    project_id,
                    "down",
                    &target.to_string_lossy(),
                    expected_size,
                )
            })
            .await?;

        let result = self
            .stream_to_file(&presigned.url, target, transfer_id)
            .await;

        match result {
            Ok((bytes, sha)) => {
                let mtime = file_mtime(target).unwrap_or(0);
                let version = expected_version.map(|s| s.to_string());
                let sha_for_db = sha.clone();
                self.with_sync(move |s| {
                    s.index.finish_transfer(transfer_id, None)?;
                    // baseline: размер и mtime НА МОМЕНТ синхронизации, а не
                    // «текущие с диска». Без этого «в облаке новее» не отличить
                    // от «у меня новее».
                    s.index.mark_synced(
                        file_id,
                        "Fresh",
                        &target.to_string_lossy(),
                        bytes,
                        mtime,
                        version.as_deref().or(Some(&sha_for_db)),
                    )
                })
                .await?;
                // Значок обязан смениться сразу: скачивание могло начаться не из
                // интерфейса (префетч, гидрация перед обработкой), и тогда обновить
                // строку больше некому.
                self.emit_changed(&[target.to_string_lossy().to_string()]);
                Ok(EnsureResult {
                    path: target.to_string_lossy().to_string(),
                    outcome: EnsureOutcome::Downloaded,
                    bytes: Some(bytes),
                })
            }
            Err(e) => {
                let msg = e.clone();
                self.with_sync(move |s| {
                    s.index.finish_transfer(transfer_id, Some(&msg))?;
                    s.index.set_state(file_id, "Error", Some(&msg))
                })
                .await?;
                Err(e)
            }
        }
    }

    /// Поток в `.part` и атомарное переименование.
    ///
    /// Писать сразу в целевой файл нельзя: обрыв оставит обрезанный файл, который
    /// по всем признакам выглядит целым, и следующий запуск примет его за готовый.
    async fn stream_to_file(
        &self,
        url: &str,
        target: &Path,
        transfer_id: i64,
    ) -> Result<(i64, String), String> {
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("create_dir_all {}: {e}", parent.display()))?;
        }
        let part = paths::part_path(target);

        let mut res = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|e| format!("GET: {e}"))?;
        if !res.status().is_success() {
            return Err(format!("GET вернул {}", res.status().as_u16()));
        }

        let mut file =
            std::fs::File::create(&part).map_err(|e| format!("create {}: {e}", part.display()))?;
        let mut hasher = Sha256::new();
        let mut total: i64 = 0;
        let mut last_reported: i64 = 0;

        use std::io::Write;
        while let Some(chunk) = res.chunk().await.map_err(|e| format!("chunk: {e}"))? {
            if self.is_cancelled(transfer_id) {
                drop(file);
                let _ = std::fs::remove_file(&part);
                self.forget_cancel(transfer_id);
                return Err("Передача отменена".into());
            }
            file.write_all(&chunk)
                .map_err(|e| format!("write {}: {e}", part.display()))?;
            hasher.update(&chunk);
            total += chunk.len() as i64;

            // Прогресс пишем не на каждый чанк: иначе на большом файле получим
            // десятки тысяч записей в БД вместо полезной работы.
            if total - last_reported >= 4 * 1024 * 1024 {
                last_reported = total;
                let _ = self
                    .with_sync(|s| s.index.set_transfer_progress(transfer_id, total))
                    .await;
            }
        }
        file.flush().map_err(|e| format!("flush: {e}"))?;
        drop(file);

        std::fs::rename(&part, target).map_err(|e| {
            let _ = std::fs::remove_file(&part);
            format!("rename {} → {}: {e}", part.display(), target.display())
        })?;

        Ok((total, format!("{:x}", hasher.finalize())))
    }
}
