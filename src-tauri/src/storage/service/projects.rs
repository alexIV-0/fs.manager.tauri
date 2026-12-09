// Проекты: каталог, прогрев, сведения о пути.

use super::*;

impl StorageService {
    /// Убедиться, что каталог проекта хоть раз загружен с бэкенда.
    ///
    /// ── Зачем ───────────────────────────────────────────────────────────────
    /// Листинг папок читает **только локальный индекс** — это правильно, иначе
    /// каждый показ папки стоил бы запроса. Но первый `/tree` кто-то должен
    /// позвать, и до этой правки не звал никто: `catch_up` дёргали лишь модалка
    /// «Информация» и раннер перед витком. Поэтому свежеподключённое хранилище
    /// показывало проекты (они приходят из `/projects`) и **пустоту внутри них** —
    /// выглядело как «облако не работает», хотя файлы в облаке есть.
    ///
    /// `tree_at`, а не `cursor`: курсор нулевой и у проекта, по которому обход
    /// сделан, а изменений не было. Различать «не знаем» и «знаем, что пусто»
    /// обязательно — иначе обход повторялся бы на каждый показ пустой папки.
    ///
    /// Single-flight по проекту: открыли три папки подряд — обход один.
    pub async fn ensure_catalog(&self, project_id: &str) -> Result<(), String> {
        // Обращение к каталогу проекта — это и есть касание: дальше он живёт в
        // опросе дельт, пока с ним работают.
        self.touch_project(project_id);
        let pid = project_id.to_string();
        if self
            .with_sync(move |s| s.index.tree_at(&pid))
            .await?
            .is_some()
        {
            return Ok(());
        }

        let key = format!("boot:{project_id}");
        let lock = self.file_lock(&key);
        let guard = lock.lock().await;

        // Пока ждали лок, обход мог сделать сосед.
        let pid = project_id.to_string();
        let done = self
            .with_sync(move |s| s.index.tree_at(&pid))
            .await?
            .is_some();
        let mut sidecars_dirty = 0u8;
        if !done {
            let mut g = self.sync_mut().await;
            if let Some(s) = g.as_mut() {
                let report = s.catch_up(project_id).await.map_err(|e| e.to_string())?;
                sidecars_dirty = report.sidecars_dirty;
            }
        }
        drop(guard);
        self.drop_file_lock(&key);

        // Первый обход проекта — единственный момент, когда сайдкары надо подтянуть
        // без всякого сигнала: в `/tree` их нет, а на диске у новой машины тоже.
        for which in crate::storage::types::Sidecar::from_mask(sidecars_dirty) {
            if let Err(e) = self.pull_sidecar(project_id, which).await {
                eprintln!(
                    "[storage] сайдкар {} проекта {project_id}: {e}",
                    which.file_name()
                );
            }
        }
        Ok(())
    }

    /// Перечитать деревья заново — целиком, а не дельтами.
    ///
    /// Единственный способ увидеть **чужое переименование**: бэкенд его не журналит
    /// (`writeRename` пишет в журнал только при смене ключа, а ключ при
    /// переименовании не меняется), поэтому из `/delta` о нём не узнать никак.
    /// Дорого, поэтому редко и **только по тёплым проектам**: перечитывать то, с чем
    /// никто не работает, значит платить за чужую папку без причины.
    ///
    /// Возвращает, сколько проектов перечитали.
    pub async fn retree_warm(&self, window: std::time::Duration) -> Result<usize, String> {
        let ids = self.warm_projects(window);
        let mut done = 0;
        for id in &ids {
            let mut g = self.sync_mut().await;
            let Some(s) = g.as_mut() else { break };
            match s.bootstrap(id).await {
                Ok(_) => done += 1,
                Err(e) => eprintln!("[storage] повторный обход {id}: {e}"),
            }
            drop(g);
        }
        if done > 0 {
            // Имена могли измениться — локальные копии обязаны переехать следом.
            let moved = self.reconcile_local_paths().await?;
            if moved > 0 {
                println!("[storage] после повторного обхода переехало копий: {moved}");
            }
        }
        Ok(done)
    }

    /// Отпечаток списка проектов: имя + архив + пауза + владелец по каждому.
    ///
    /// Нужен, чтобы отличить «список изменился» от «просто перечитали»: событие
    /// интерфейсу отправляется только при настоящем изменении.
    pub async fn projects_fingerprint(&self) -> Result<String, String> {
        self.with_sync(|s| {
            let mut rows: Vec<String> = s
                .index
                .projects(None)?
                .into_iter()
                .map(|p| {
                    format!(
                        "{}|{}|{}|{}|{}",
                        p.id,
                        p.name,
                        p.is_archived as u8,
                        p.is_paused as u8,
                        p.user_id.unwrap_or_default()
                    )
                })
                .collect();
            rows.sort();
            Ok(rows.join("\n"))
        })
        .await
    }

    /// Сообщить интерфейсу, что список проектов изменился (имя, архив, пауза, состав).
    pub fn emit_projects_changed(&self) {
        let guard = self.app.lock().unwrap();
        if let Some(app) = guard.as_ref() {
            use tauri::Emitter;
            let _ = app.emit("storage-projects-changed", ());
        }
    }

    /// Догнать дельты одного проекта. Отдельно от команды — зовёт и демон.
    ///
    /// Заодно подтягиваем сайдкары, если журнал сообщил, что их тронули: иначе
    /// «выключил проект на сайте» до машины не доходит вовсе — вкл/выкл живёт в
    /// `options/folderState.json`, а его читает локальный `read_folder_states` с диска.
    pub async fn catch_up_project(&self, project_id: &str) -> Result<(), String> {
        self.catch_up_project_report(project_id).await.map(|_| ())
    }

    /// То же, но с отчётом — его показывает модалка «Информация» и кнопки обновления.
    ///
    /// Единственная точка догона для всех, кто его зовёт: демон, кнопка владельца,
    /// кнопка проекта, раннер. Раньше команды `storage_catch_up` и
    /// `storage_catch_up_path` ходили в `sync_mut()` мимо этой функции — и теряли
    /// разом и прогрев проекта, и подтягивание сайдкаров.
    pub async fn catch_up_project_report(
        &self,
        project_id: &str,
    ) -> Result<crate::storage::sync::SyncReport, String> {
        self.catch_up_inner(project_id, true).await
    }

    /// Догон БЕЗ прогрева — для обхода всего каталога («Обновить» у владельца).
    ///
    /// Прогрев значит «с проектом работают, опрашивай его дальше». Пометить так
    /// разом все проекты владельца нельзя: следующие 15 минут (`WARM_WINDOW`)
    /// демон опрашивал бы `/delta` по всем каждые 30 секунд, а на такте
    /// `retree_warm` сделал бы по каждому полный `/tree` — ровно та цена, которую
    /// «только по тёплым» и придумано не платить. Разовый обход по кнопке —
    /// разовый.
    pub async fn catch_up_project_cold(
        &self,
        project_id: &str,
    ) -> Result<crate::storage::sync::SyncReport, String> {
        self.catch_up_inner(project_id, false).await
    }

    async fn catch_up_inner(
        &self,
        project_id: &str,
        touch: bool,
    ) -> Result<crate::storage::sync::SyncReport, String> {
        if touch {
            self.touch_project(project_id);
        }
        let mut g = self.sync_mut().await;
        let s = g
            .as_mut()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        let report = s.catch_up(project_id).await.map_err(|e| e.to_string())?;
        // Ревизия словарей приезжает попутным полем `/delta` — забираем до того, как
        // отпустим лок, а сравниваем и эмитим уже без него.
        let settings_revision = s.settings_revision;
        // Лок каталога отпускаем ДО сетевых запросов за сайдкарами: держать его на
        // время трёх GET значит подвесить листинг колонок на всё это время.
        drop(g);

        if let Some(rev) = settings_revision {
            self.emit_settings_revision(rev);
        }

        for which in crate::storage::types::Sidecar::from_mask(report.sidecars_dirty) {
            // Ошибка одного сайдкара не должна ронять догон: дельты уже применены,
            // а настройки подтянутся на следующем проходе.
            if let Err(e) = self.pull_sidecar(project_id, which).await {
                eprintln!(
                    "[storage] сайдкар {} проекта {project_id}: {e}",
                    which.file_name()
                );
            }
        }

        // Папки двигаем ДО эмита: интерфейс должен перечитать уже переехавшее.
        if !report.folder_moves.is_empty() {
            self.move_folders_on_disk(project_id, &report.folder_moves)
                .await;
        }

        // Удалённое в облаке — убрать и с диска, пока заливка не вернула его обратно.
        let removed = match self.apply_remote_deletes(project_id).await {
            Ok(r) => r,
            Err(e) => {
                eprintln!("[storage] удаления из облака, проект {project_id}: {e}");
                Vec::new()
            }
        };
        let mut removed = removed;
        // Папки — ПОСЛЕ файлов: пока копии внутри не ушли в корзину, папка не пуста.
        if !report.folder_deletes.is_empty() {
            match self
                .apply_remote_folder_deletes(&report.folder_deletes)
                .await
            {
                Ok(r) => removed.extend(r),
                Err(e) => eprintln!("[storage] удаление папок из облака, проект {project_id}: {e}"),
            }
        }
        if !removed.is_empty() {
            self.emit_changed(&removed);
        }

        // Сказать интерфейсу, что изменилось. Без этого дельта применялась МОЛЧА:
        // строка появлялась в каталоге, а колонка показывала прежнее содержимое,
        // пока её не перечитают по другому поводу. Именно так выглядело «нет
        // автоматического обновления» — файл, созданный на сайте, не доезжал до
        // экрана вовсе. Эмит расставили в 16 мест (`a415ad2`), и путь дельт
        // оказался единственным, куда его не положили.
        if !report.touched.is_empty() {
            let root = self.mirror_root();
            if !root.as_os_str().is_empty() {
                let dirs = self.dirs();
                let paths: Vec<String> = report
                    .touched
                    .iter()
                    .filter_map(|(folder, name)| {
                        crate::storage::paths::mirror_path(&root, &dirs, project_id, folder, name)
                            .map(|p| p.to_string_lossy().to_string())
                    })
                    .collect();
                self.emit_changed(&paths);
            }
        }
        Ok(report)
    }

    /// Перенести на диске папки, которые переехали в каталоге по дельте.
    ///
    /// Каталог каскад уже принял (`apply_delta`), а диск — нет. Двигаем папку
    /// ЦЕЛИКОМ одним `rename`, как это делает собственное переименование
    /// (`mutate.rs`), а не пофайлово: `reconcile_local_paths` знает только файлы
    /// из `local_state`, и всё прочее — пустые подпапки, незалитые файлы — осталось
    /// бы в старой папке. Её было бы видно рядом с новой, а незалитое уехало бы на
    /// сайт под старым путём и воскресило бы переименованную папку там.
    ///
    /// Если новая папка на диске уже есть, сливать не пытаемся: переезд файлов из
    /// `local_state` сделает `reconcile_local_paths`, остальное — решение человека.
    async fn move_folders_on_disk(
        &self,
        project_id: &str,
        moves: &[((String, String), (String, String))],
    ) {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return;
        }
        let dirs = self.dirs();
        for ((of, on), (nf, nn)) in moves {
            let (Some(old), Some(new)) = (
                paths::mirror_path(&root, &dirs, project_id, of, on),
                paths::mirror_path(&root, &dirs, project_id, nf, nn),
            ) else {
                continue;
            };
            if !old.is_dir() {
                // Локально папки не было (или уже переехала) — двигать нечего.
                continue;
            }
            if new.exists() {
                eprintln!(
                    "[storage] перенос папки {} → {}: новая уже есть на диске, \
                     переедут только скачанные копии",
                    old.display(),
                    new.display()
                );
                continue;
            }
            if let Some(parent) = new.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Err(e) = crate::commands::fs_remove::rename_with_retry(&old, &new) {
                eprintln!("[storage] перенос папки {}: {e}", old.display());
                continue;
            }
            let (a, b) = (
                old.to_string_lossy().to_string(),
                new.to_string_lossy().to_string(),
            );
            if let Err(e) = self
                .with_sync(move |s| s.index.rebase_local_paths(&a, &b).map(|_| ()))
                .await
            {
                // Диск уже переехал; запись выправит `reconcile_local_paths` —
                // старого пути на диске нет, и она просто перепишет его.
                eprintln!("[storage] пути копий после переноса {}: {e}", old.display());
            }
        }
    }

    /// Привести локальные копии в соответствие с каталогом.
    ///
    /// ── Зачем ───────────────────────────────────────────────────────────────
    /// Дельта меняет логический путь записи (переименовали на сайте или на другой
    /// машине), но **файл на диске от этого не двигается**. Локальная копия остаётся
    /// по старому пути, сверка её там не находит, решает «удалили руками» и обнуляет
    /// baseline: свежий файл превращается в «только в облаке», хотя лежит на месте.
    ///
    /// Здесь мы делаем то, что дельта сделать не может: двигаем файл на диске за его
    /// логическим путём. `file_id` стабилен, поэтому перекачивать ничего не нужно —
    /// это переименование, а не передача.
    ///
    /// Возвращает, сколько копий переехало.
    pub async fn reconcile_local_paths(&self) -> Result<usize, String> {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return Ok(0);
        }
        let ids = self.with_sync(|s| s.index.local_file_ids()).await?;
        let mut moved = 0;

        for id in ids {
            let Some((state, local_path, _, _)) = self
                .with_sync({
                    let id = id.clone();
                    move |s| s.index.local_baseline(&id)
                })
                .await?
            else {
                continue;
            };
            // Идущую передачу не двигаем: она пишет или читает по старому пути, и
            // перенос посреди неё оставил бы `.part` сиротой или залил бы не тот
            // файл. Разберёмся на следующем проходе.
            if matches!(state.as_str(), "Downloading" | "Uploading") {
                continue;
            }
            let expected = match self.mirror_path_for(&id).await {
                Ok(p) => p,
                // Записи в каталоге больше нет — этим занимается удаление, не мы.
                Err(_) => continue,
            };
            if expected == local_path {
                continue;
            }

            let from = PathBuf::from(&local_path);
            let to = PathBuf::from(&expected);
            if !from.exists() {
                // Копии на старом месте нет: либо уже переехала, либо вытеснена.
                // Просто выправляем запись, чтобы сверка смотрела в правильное место.
                let (a, b) = (local_path.clone(), expected.clone());
                self.with_sync(move |s| s.index.rebase_local_paths(&a, &b).map(|_| ()))
                    .await?;
                continue;
            }
            // На новом месте уже лежит файл — не перезаписываем: на Unix `rename`
            // сделал бы это молча, и одна из двух версий пропала бы. Ждём, пока
            // человек разведёт их сам; запись не трогаем, сверка смотрит по-старому.
            if to.exists() && !same_file_ignoring_case(&from, &to) {
                eprintln!(
                    "[storage] не переехал {local_path} → {expected}: на новом месте уже есть файл, \
                     перезаписывать не будем"
                );
                continue;
            }
            if let Some(parent) = to.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Err(e) = std::fs::rename(&from, &to) {
                eprintln!("[storage] не переехал {local_path} → {expected}: {e}");
                continue;
            }
            let (a, b) = (local_path.clone(), expected.clone());
            self.with_sync(move |s| s.index.rebase_local_paths(&a, &b).map(|_| ()))
                .await?;
            self.emit_changed(&[local_path, expected]);
            moved += 1;
        }
        Ok(moved)
    }
}

impl StorageService {
    /// Сведения о проекте по его пути в зеркале. `None` — путь не проект.
    ///
    /// Нужно раннеру: он оперирует путями, а решение «обрабатывать ли» зависит от
    /// флага каталога. Ни одного запроса в сеть — только локальный индекс.
    pub async fn project_info(&self, path: &Path) -> Result<Option<ProjectInfo>, String> {
        let Some(project_id) = self.project_id_for_path(path).await else {
            return Ok(None);
        };
        let pid = project_id.clone();
        let found = self
            .with_sync(move |s| Ok(s.index.projects(None)?.into_iter().find(|p| p.id == pid)))
            .await?;
        let (owner_dir, project_dir) = self
            .dirs()
            .dirs_of(&project_id)
            .cloned()
            .unwrap_or_default();
        Ok(found.map(|p| ProjectInfo {
            project_id: p.id,
            name: p.name,
            archived: p.is_archived,
            archived_at: p.archived_at,
            paused: p.is_paused,
            owner_id: p.user_id,
            owner_dir,
            project_dir,
            creator_tag: p.creator_tag,
            is_automation: p.is_automation,
        }))
    }

    /// Какому проекту принадлежит путь. `None` — путь не в зеркале либо папка не
    /// опознана (клиента или проекта с такими именами в каталоге нет).
    ///
    /// Нужно раннеру: он знает путь проекта, а дельты запрашиваются по
    /// `project_id`. Карту раскладки при незнакомом пути пересобираем — имя папки
    /// могло измениться вместе с переименованием проекта на сайте.
    pub async fn project_id_for_path(&self, path: &Path) -> Option<String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return None;
        }
        if let Some(crate::storage::MirrorNode::Folder { project_id, .. }) =
            paths::classify(&root, &self.dirs(), path)
        {
            return Some(project_id);
        }
        self.refresh_dirs().await;
        match paths::classify(&root, &self.dirs(), path) {
            Some(crate::storage::MirrorNode::Folder { project_id, .. }) => Some(project_id),
            _ => None,
        }
    }

    pub async fn path_info(&self, path: &Path) -> Result<PathInfo, String> {
        let root = self.mirror_root();
        let on_disk = path.exists();

        if !under_mirror(&root, path) {
            let meta = std::fs::metadata(path).ok();
            return Ok(PathInfo {
                in_mirror: false,
                exists: on_disk,
                local: on_disk,
                is_folder: meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
                size: meta.as_ref().map(|m| m.len() as i64),
                mtime: file_mtime(path),
                file_id: None,
            });
        }

        let Some(loc) = parse_mirror_path(&root, &self.dirs(), path) else {
            // Сама папка проекта или корень зеркала.
            return Ok(PathInfo {
                in_mirror: true,
                exists: on_disk,
                local: on_disk,
                is_folder: true,
                size: None,
                mtime: None,
                file_id: None,
            });
        };

        let entry = self
            .with_sync(move |s| {
                s.index
                    .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
            })
            .await?;

        Ok(match entry {
            Some(e) => PathInfo {
                in_mirror: true,
                // Файл есть в каталоге → он существует, даже если ещё не скачан.
                exists: true,
                local: on_disk,
                is_folder: e.is_folder,
                // Размер берём из каталога: он известен и без локальной копии.
                size: e.size_bytes,
                mtime: e.origin_mtime,
                file_id: Some(e.id),
            },
            None => PathInfo {
                in_mirror: true,
                exists: on_disk,
                local: on_disk,
                is_folder: path.is_dir(),
                size: std::fs::metadata(path).ok().map(|m| m.len() as i64),
                mtime: file_mtime(path),
                file_id: None,
            },
        })
    }

    /// Чем объясняется расхождение по этому пути — для подсказки у стрелок.
    ///
    /// Сверку локальной правки делаем ЗДЕСЬ же: `LocalModified` появляется только от
    /// явного вызова (движок значков диска не касается), а человек открыл подсказку
    /// ровно затем, чтобы понять, что с файлом. Показать ему галочку, когда файл на
    /// диске уже другой, значит соврать в том самом месте, куда он пришёл за правдой.
    pub async fn sync_detail(&self, path: &Path) -> Result<SyncDetail, String> {
        let root = self.mirror_root();
        let md = std::fs::metadata(path).ok();
        let base = SyncDetail {
            in_mirror: under_mirror(&root, path),
            local_exists: md.is_some(),
            local_size: md.as_ref().map(|m| m.len() as i64),
            local_mtime: file_mtime(path),
            ..Default::default()
        };
        if !base.in_mirror {
            return Ok(base);
        }

        let Some(loc) = parse_mirror_path(&root, &self.dirs(), path) else {
            // Папка проекта или корень зеркала: расхождению тут неоткуда взяться.
            return Ok(base);
        };
        let Some(entry) = self
            .with_sync({
                let loc = loc.clone();
                move |s| {
                    s.index
                        .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
                }
            })
            .await?
        else {
            // Каталог про файл не знает — он только здесь, сравнивать не с чем.
            return Ok(base);
        };

        self.detect_local_change(&entry.id).await?;
        let id = entry.id.clone();
        let facts = self.with_sync(move |s| s.index.sync_facts(&id)).await?;

        Ok(match facts {
            Some(f) => SyncDetail {
                state: Some(f.state),
                base_size: f.base_size,
                base_mtime: f.base_mtime,
                synced_at: f.synced_at,
                remote_size: f.remote_size,
                remote_mtime: f.remote_mtime,
                ..base
            },
            None => base,
        })
    }
}

/// Пути, различающиеся только регистром: на macOS и Windows это один файл, и
/// «цель уже есть» там означало бы, что это мы сами.
fn same_file_ignoring_case(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}
