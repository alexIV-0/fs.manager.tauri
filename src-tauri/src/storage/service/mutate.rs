// Изменения в облаке: создание, удаление, перенос, переименование.

use super::*;

impl StorageService {
    /// Создать папку **в каталоге**, а потом на диске.
    ///
    /// Папка, созданная только на диске, для облака не существует: её нет в
    /// каталоге, значит нет `file_id`, значит её нельзя ни переименовать, ни
    /// удалить через API, и значка синхронизации у неё быть не может. Ровно на это и
    /// натыкался человек: «создать могу, переименовать — нет».
    ///
    /// Объекта в R2 не появляется — логическая папка это строка в Postgres.
    ///
    /// `Ok(None)` — путь не в зеркале, зовущий создаёт папку как обычно.
    pub async fn mkdir_in_cloud(&self, path: &Path) -> Result<Option<String>, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Ok(None);
        }
        let loc = parse_mirror_path(&root, &self.dirs(), path).ok_or_else(|| {
            format!(
                "Папку можно создать только внутри проекта: {}",
                path.display()
            )
        })?;

        // Уже есть в каталоге — создавать нечего, это нормальный повторный вызов
        // (шов зовут перед каждой вставкой файла).
        if let Some(e) = self
            .with_sync({
                let loc = loc.clone();
                move |s| s.index.entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
            })
            .await?
        {
            std::fs::create_dir_all(path).ok();
            return Ok(Some(e.id));
        }

        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        let file = provider
            .mkdir(&loc.project_id, &loc.folder_path, &loc.name, None)
            .await
            .map_err(|e| e.to_string())?;

        let id = file.id.clone();
        self.with_sync(move |s| s.index.upsert_from_file(&file)).await?;
        std::fs::create_dir_all(path)
            .map_err(|e| format!("create_dir_all {}: {e}", path.display()))?;
        self.emit_changed(&[path.to_string_lossy().to_string()]);
        Ok(Some(id))
    }

    /// Освободить диск от локальных копий одного владельца.
    ///
    /// Убрать владельца из первой колонки — это «мне он больше не нужен на этой
    /// машине», а не «удалить в облаке». Поэтому онлайн не трогаем вообще: записи
    /// каталога остаются, повторно добавить владельца можно всегда, файлы скачаются
    /// заново.
    ///
    /// **Незалитое не трогаем** — это инвариант кэша, а не пожелание: в
    /// `LocalOnly`/`LocalModified`/`Uploading`/`Conflict` лежит работа, которой в
    /// облаке ещё нет, и стереть её значило бы потерять результат рендера. Такие
    /// файлы остаются на диске, и сколько их — возвращаем, чтобы интерфейс сказал
    /// человеку правду.
    pub async fn drop_owner_local(&self, owner_path: &Path) -> Result<DropOwnerReport, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, owner_path) {
            return Err("Это не папка владельца в зеркале".into());
        }
        let dirs = self.dirs();
        let client_id = match paths::classify(&root, &dirs, owner_path) {
            Some(crate::storage::MirrorNode::Client { client_id }) => client_id,
            _ => return Err("Ожидалась папка владельца (первый уровень зеркала)".into()),
        };
        let client_dir = dirs
            .client_dir_of(&client_id)
            .ok_or_else(|| "Владелец пропал из раскладки".to_string())?
            .to_string();
        let project_ids: Vec<String> = dirs
            .projects_of_client_dir(&client_dir)
            .into_iter()
            .map(|(_, id)| id)
            .collect();

        let mut report = DropOwnerReport::default();
        for pid in project_ids {
            let rows = self
                .with_sync({
                    let pid = pid.clone();
                    move |s| s.index.subtree_ids(&pid, "")
                })
                .await?;
            // Корень проекта `subtree_ids(pid, "")` не покрывает файлы в корне
            // (их `folder_path` пуст и под `LIKE ''||'/%'` не попадает), поэтому
            // берём весь проект списком локальных копий.
            let ids: Vec<String> = rows.into_iter().map(|(id, _)| id).collect();
            let all_local = self.with_sync(|s| s.index.local_file_ids()).await?;

            for id in all_local.into_iter().chain(ids) {
                let Some((state, local_path, _, _)) = self
                    .with_sync({
                        let id = id.clone();
                        move |s| s.index.local_baseline(&id)
                    })
                    .await?
                else {
                    continue;
                };
                // Только копии ЭТОГО владельца: остальные не наше дело.
                if !under_mirror(owner_path, Path::new(&local_path)) {
                    continue;
                }
                if state != "Fresh" {
                    report.kept_unsafe += 1;
                    continue;
                }
                let size = std::fs::metadata(&local_path)
                    .map(|m| m.len() as i64)
                    .unwrap_or(0);
                let _ = std::fs::remove_file(&local_path);
                let id2 = id.clone();
                self.with_sync(move |s| s.index.mark_evicted(&id2)).await?;
                report.removed += 1;
                report.freed_bytes += size;
            }
        }

        // Пустые папки уносим, только если незалитого не осталось: иначе снесли бы
        // вместе с ними то, что решили сохранить.
        if report.kept_unsafe == 0 {
            let _ = std::fs::remove_dir_all(owner_path);
        }
        self.emit_changed(&[owner_path.to_string_lossy().to_string()]);
        Ok(report)
    }

    /// Разрешить конфликт: чью версию оставляем.
    ///
    /// Конфликт — единственное состояние, которое программа НЕ решает сама: файл
    /// изменился и локально, и в облаке, и любой автоматический выбор теряет данные
    /// (взяли облако — стёрли свой перерендер; взяли локальное — стёрли чужую
    /// правку). Поэтому выбор делает человек, а здесь только исполнение.
    ///
    /// `take_cloud = true` — выбросить локальную копию и скачать облачную заново.
    /// `false` — залить свою; явная заливка всегда права, поэтому просто снимаем
    /// метку конфликта и отправляем файл наверх.
    pub async fn resolve_conflict(
        &self,
        path: &Path,
        take_cloud: bool,
    ) -> Result<Option<FileState>, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Ok(None);
        }
        let loc = parse_mirror_path(&root, &self.dirs(), path)
            .ok_or_else(|| format!("Не разобран зеркальный путь: {}", path.display()))?;
        let entry = self
            .with_sync({
                let loc = loc.clone();
                move |s| s.index.entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
            })
            .await?
            .ok_or_else(|| format!("Записи нет в каталоге: {}", path.display()))?;

        if take_cloud {
            // Сначала снимаем метку и обнуляем baseline, потом убираем файл: иначе
            // сверка между шагами увидит «файл пропал» и решит за нас.
            let id = entry.id.clone();
            self.with_sync(move |s| s.index.mark_evicted(&id)).await?;
            let _ = std::fs::remove_file(path);
            self.emit_changed(&[path.to_string_lossy().to_string()]);
            // Качаем заново — теперь это обычная гидрация, конфликта больше нет.
            self.ensure_local(path).await?;
            Ok(Some(FileState::Fresh))
        } else {
            // Метку снимаем ДО заливки: `upload_local` не трогает файлы в состоянии
            // `Conflict`, и без этого заливка молча ничего бы не сделала.
            let id = entry.id.clone();
            self.with_sync(move |s| s.index.set_state(&id, "LocalModified", None))
                .await?;
            self.upload_local(path).await?;
            Ok(Some(FileState::Fresh))
        }
    }

    /// Что сделает следующее нажатие «Удалить» — и что оно сделало.
    ///
    /// Удаление **двухступенчатое** осознанно: первое нажатие убирает локальную
    /// копию, файл остаётся в облаке; второе — отправляет его в облаке. Так
    /// случайное нажатие стоит повторного скачивания, а не мастера, который считали
    /// часами.
    ///
    /// `NeedsConfirm` — вторая ступень, и её надо подтвердить: пока у бэкенда нет
    /// корзины (просьба 6), удаление в облаке необратимо.
    pub async fn delete_in_cloud(
        &self,
        path: &Path,
        allow_online: bool,
    ) -> Result<Option<DeleteStage>, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Ok(None);
        }

        match paths::classify(&root, &self.dirs(), path) {
            Some(crate::storage::MirrorNode::Folder { folder_path, .. }) if folder_path.is_empty() => {
                return Err("Проект удаляется отдельной командой, а не как папка".into())
            }
            Some(crate::storage::MirrorNode::Folder { .. }) => {}
            _ => return Err("Удалять можно только внутри проекта".into()),
        }

        let loc = parse_mirror_path(&root, &self.dirs(), path)
            .ok_or_else(|| format!("Не разобран зеркальный путь: {}", path.display()))?;
        let entry = self
            .with_sync({
                let loc = loc.clone();
                move |s| s.index.entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
            })
            .await?;

        let Some(entry) = entry else {
            // В каталоге записи нет: файл/папка существуют только на диске. В облаке
            // удалять нечего, поэтому ступень одна.
            remove_path(path)?;
            self.emit_changed(&[path.to_string_lossy().to_string()]);
            return Ok(Some(DeleteStage::LocalOnly));
        };

        // ── Ступень 1: есть локальная копия — убираем только её ─────────────
        // Для папки «локальная копия» означает, что внутри есть хоть один
        // скачанный файл: удалить папку целиком по первому нажатию значило бы
        // потерять всё поддерево в облаке.
        let local_paths: Vec<String> = if entry.is_folder {
            let prefix = if loc.folder_path.is_empty() {
                loc.name.clone()
            } else {
                format!("{}/{}", loc.folder_path, loc.name)
            };
            self.with_sync({
                let pid = loc.project_id.clone();
                move |s| s.index.subtree_ids(&pid, &prefix)
            })
            .await?
            .into_iter()
            .filter_map(|(_, p)| p)
            .collect()
        } else {
            self.with_sync({
                let id = entry.id.clone();
                move |s| Ok(s.index.local_baseline(&id)?.map(|(_, p, _, _)| p))
            })
            .await?
            .into_iter()
            .collect()
        };

        let has_local = local_paths.iter().any(|p| Path::new(p).exists());
        if has_local {
            let ids: Vec<String> = if entry.is_folder {
                let prefix = if loc.folder_path.is_empty() {
                    loc.name.clone()
                } else {
                    format!("{}/{}", loc.folder_path, loc.name)
                };
                self.with_sync({
                    let pid = loc.project_id.clone();
                    move |s| s.index.subtree_ids(&pid, &prefix)
                })
                .await?
                .into_iter()
                .map(|(id, _)| id)
                .collect()
            } else {
                vec![entry.id.clone()]
            };

            for p in &local_paths {
                let _ = std::fs::remove_file(p);
            }
            // Папка на диске могла остаться пустой — уносим и её, в каталоге она
            // при этом остаётся.
            if entry.is_folder {
                let _ = std::fs::remove_dir_all(path);
            }
            self.with_sync(move |s| {
                for id in &ids {
                    // Именно `mark_evicted`, а не `forget_files`: файл в облаке
                    // остался, ушла только копия. Baseline обнуляется, иначе
                    // повторное скачивание сочтёт файл «локально изменённым».
                    s.index.mark_evicted(id)?;
                }
                Ok(())
            })
            .await?;
            self.emit_changed(&[path.to_string_lossy().to_string()]);
            return Ok(Some(DeleteStage::LocalCopy));
        }

        // ── Ступень 2: копии нет, удаляем в облаке ──────────────────────────
        if !allow_online {
            return Ok(Some(DeleteStage::NeedsConfirm));
        }
        self.delete_online(&loc, &entry, path).await?;
        Ok(Some(DeleteStage::Online))
    }

    /// Ступень 2: убрать запись из каталога (папку — каскадом) и с диска.
    ///
    /// Папка удаляется каскадом: бэкенд убирает потомков и журналит каждого, мы
    /// вычищаем у себя ровно то же. Порядок «сначала каталог» тот же, что у
    /// переименования: иначе при отказе сервера файл исчез бы с диска, оставшись в
    /// облаке.
    async fn delete_online(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
        entry: &TreeEntry,
        path: &Path,
    ) -> Result<(), String> {
        // Поддерево собираем ДО удаления: после ответа сервера искать уже нечего.
        let subtree = if entry.is_folder {
            let prefix = if loc.folder_path.is_empty() {
                loc.name.clone()
            } else {
                format!("{}/{}", loc.folder_path, loc.name)
            };
            self.with_sync({
                let pid = loc.project_id.clone();
                move |s| s.index.subtree_ids(&pid, &prefix)
            })
            .await?
        } else {
            Vec::new()
        };

        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        provider
            .delete(&loc.project_id, &entry.id, None)
            .await
            .map_err(|e| e.to_string())?;

        let mut ids: Vec<String> = subtree.iter().map(|(id, _)| id.clone()).collect();
        ids.push(entry.id.clone());
        self.with_sync(move |s| s.index.forget_files(&ids).map(|_| ()))
            .await?;

        remove_path(path)?;
        self.emit_changed(&[path.to_string_lossy().to_string()]);
        Ok(())
    }

    /// Выжечь проект: удалить в облаке всё его содержимое и убрать локальную папку.
    ///
    /// **Почему это отдельная команда, а не «удалить папку проекта».** Папка проекта —
    /// не запись в каталоге файлов, а строка в `projects`: у неё нет `file_id`, и
    /// `DELETE /object` её не принимает. Удалять проект под machine token бэкенд пока
    /// не умеет вообще (просьба 3.7), поэтому программа делает всё, что API позволяет:
    /// сносит содержимое и локальную копию. **Запись проекта остаётся**, и интерфейс
    /// обязан сказать это прямо, а не изобразить полное удаление.
    ///
    /// Порядок «сначала облако, потом диск» тот же, что у переименования: при отказе
    /// сервера файлы остаются на диске. Обратный порядок оставил бы человека без
    /// локальных копий и с теми же файлами в облаке.
    ///
    /// `options` бэкенд защищает 403 (контракт, п. 7). Отказ на папке не считаем
    /// провалом всей операции: спускаемся внутрь и пробуем файлы по одному — тогда
    /// проект хотя бы перестанет занимать место. Внутрь идём только на `forbidden`:
    /// на отвалившейся сети это превратило бы один отказ в сотню запросов.
    ///
    /// `None` — путь не в зеркале, зовущий удаляет папку как обычную.
    pub async fn purge_project(&self, path: &Path) -> Result<Option<PurgeReport>, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Ok(None);
        }
        let dirs = self.dirs();
        let project_id = match paths::classify(&root, &dirs, path) {
            Some(crate::storage::MirrorNode::Folder {
                project_id,
                folder_path,
            }) if folder_path.is_empty() => project_id,
            _ => return Err("Ожидалась папка проекта (второй уровень зеркала)".into()),
        };

        // Каталог мог отстать. Без свежих дельт мы не тронем файл, залитый другой
        // машиной, — и «удалённый» проект вернётся им при первом же обходе.
        self.catch_up_project(&project_id).await?;

        let before = self
            .with_sync({
                let pid = project_id.clone();
                move |s| s.index.subtree_stats(&pid, "")
            })
            .await?;

        let mut skipped: Vec<PurgeSkipped> = Vec::new();
        let mut refused: std::collections::HashSet<String> = std::collections::HashSet::new();

        // Проход 1 — верхний уровень: папку бэкенд удаляет каскадом, то есть проект в
        // три-четыре запроса вместо запроса на файл.
        let top: Vec<TreeEntry> = self
            .with_sync({
                let pid = project_id.clone();
                move |s| s.index.list_dir(&pid, "")
            })
            .await?;

        // Проход 2 — всё, что осталось в каталоге, по одной записи. Нужен не только
        // из-за `options`: запись файла может существовать без записи его папки
        // (заливка создаёт первую, дерево — вторую), и обход сверху её не нашёл бы.
        // Порядок внутри задаёт `project_entries`: файлы раньше папок.
        for pass in 0..2 {
            let entries: Vec<TreeEntry> = if pass == 0 {
                top.clone()
            } else {
                self.with_sync({
                    let pid = project_id.clone();
                    move |s| s.index.project_entries(&pid)
                })
                .await?
            };

            for entry in entries {
                let logical = if entry.folder_path.is_empty() {
                    entry.name.clone()
                } else {
                    format!("{}/{}", entry.folder_path, entry.name)
                };
                // Второй раз в тот же отказ не идём: `options` ответит тем же 403, а в
                // отчёте появится дубль.
                if refused.contains(&logical) {
                    continue;
                }
                let loc = crate::storage::MirrorLocation {
                    project_id: project_id.clone(),
                    folder_path: entry.folder_path.clone(),
                    name: entry.name.clone(),
                };
                // Путь на диске нужен `delete_online`: он уносит и локальную копию.
                let local = paths::mirror_path(&root, &dirs, &project_id, &entry.folder_path, &entry.name)
                    .unwrap_or_else(|| path.join(&entry.name));

                if let Err(e) = self.delete_online(&loc, &entry, &local).await {
                    // Записываем всё, включая папку `options`: «что именно осталось» —
                    // это ответ на вопрос «почему проект ещё виден на сайте».
                    refused.insert(logical.clone());
                    skipped.push(PurgeSkipped { path: logical, error: e });
                }
            }
        }

        let after = self
            .with_sync({
                let pid = project_id.clone();
                move |s| s.index.subtree_stats(&pid, "")
            })
            .await?;

        // Локальную папку — в самом конце и только целиком: то, что удалилось в
        // облаке, `delete_online` с диска уже унёс, а остаток (незалитое, мусор шагов)
        // человек удалять и просил.
        //
        // Но только если в облаке всё прошло. `forbidden` — постоянный отказ по
        // контракту (`options`), с ним удалять локальное можно. Сеть, 5xx, отсутствие
        // эндпоинта — «попробуй позже», и снести здесь диск значило бы уничтожить
        // единственную копию незалитого, оставив проект в облаке целым.
        let mut local_removed = false;
        let mut local_kept: Option<String> = None;
        let blocked = skipped.iter().any(|s| !s.error.starts_with("forbidden"));
        if blocked {
            local_kept = Some("в облаке удалилось не всё — папку оставили, попробуйте ещё раз".into());
        } else if path.exists() {
            match remove_path(path) {
                Ok(_) => local_removed = true,
                Err(e) => local_kept = Some(e),
            }
        }

        self.emit_changed(&[path.to_string_lossy().to_string()]);

        Ok(Some(PurgeReport {
            files_deleted: (before.files - after.files).max(0),
            freed_bytes: (before.bytes - after.bytes).max(0),
            files_left: after.files,
            local_removed,
            local_kept,
            skipped,
        }))
    }

    /// Включить/выключить проект в каталоге. `None` — путь не проект зеркала.
    ///
    /// Направление «программа → сайт». Обратное («сайт → программа») идёт само:
    /// `is_paused` приезжает в каждом `/projects` и снимает галочку.
    pub async fn set_project_paused(
        &self,
        project_path: &Path,
        paused: bool,
    ) -> Result<Option<()>, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, project_path) {
            return Ok(None);
        }
        let project_id = match paths::classify(&root, &self.dirs(), project_path) {
            Some(crate::storage::MirrorNode::Folder {
                project_id,
                folder_path,
            }) if folder_path.is_empty() => project_id,
            _ => return Ok(None),
        };

        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        provider
            .set_project_paused(&project_id, paused)
            .await
            .map_err(|e| e.to_string())?;

        // Индекс правим сразу: иначе следующий `reloadFolders` вернёт галочку обратно
        // из ещё не обновлённого каталога, и выключение «отскочит».
        let pid = project_id.clone();
        self.with_sync(move |s| s.index.set_project_paused(&pid, paused))
            .await?;
        self.emit_projects_changed();
        Ok(Some(()))
    }

    /// Переименовать ПРОЕКТ: имя в каталоге, затем папка на диске.
    ///
    /// Для человека это такая же папка, как локальная, и «сходи на сайт» ломает
    /// работу. Поэтому пункт меню обычный, а не серый: имя меняется в каталоге, папка
    /// зеркала переезжает следом, локальные копии — за ней.
    ///
    /// Эндпоинта под machine token пока нет — тогда вернётся ошибка бэкенда, и
    /// интерфейс покажет её как есть. Ничего при этом не сломается: диск трогаем
    /// только после успешного ответа.
    pub async fn rename_project(
        &self,
        project_path: &Path,
        new_name: &str,
    ) -> Result<Option<RenameReport>, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, project_path) {
            return Ok(None);
        }
        if new_name.trim().is_empty() || new_name.contains('/') || new_name.contains('\\') {
            return Err("Недопустимое имя".into());
        }
        let dirs = self.dirs();
        let project_id = match paths::classify(&root, &dirs, project_path) {
            Some(crate::storage::MirrorNode::Folder {
                project_id,
                folder_path,
            }) if folder_path.is_empty() => project_id,
            _ => return Err("Это не папка проекта".into()),
        };

        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        provider
            .rename_project(&project_id, new_name)
            .await
            .map_err(|e| e.to_string())?;

        // Список проектов — источник имён папок, поэтому перечитываем его и
        // пересобираем карту: без этого путь остался бы прежним, а каталог новым.
        {
            let mut g = self.sync_mut().await;
            if let Some(s) = g.as_mut() {
                let _ = s.refresh_projects().await;
            }
        }
        self.refresh_dirs().await;

        let new_path = self
            .dirs()
            .dirs_of(&project_id)
            .map(|(c, p)| root.join(c).join(p))
            .unwrap_or_else(|| project_path.with_file_name(new_name));

        let old_str = project_path.to_string_lossy().to_string();
        let new_str = new_path.to_string_lossy().to_string();
        if project_path.exists() && old_str != new_str {
            std::fs::rename(project_path, &new_path)
                .map_err(|e| format!("переименование папки проекта: {e}"))?;
        }
        let (a, b) = (old_str.clone(), new_str.clone());
        self.with_sync(move |s| s.index.rebase_local_paths(&a, &b).map(|_| ()))
            .await?;

        self.emit_changed(&[old_str.clone(), new_str.clone()]);
        self.emit_projects_changed();
        Ok(Some(RenameReport {
            file_id: project_id,
            old_path: old_str,
            new_path: new_str,
            is_folder: true,
        }))
    }

    /// Перенести файл или папку **в облаке**, а потом на диске.
    ///
    /// Это тот же `/rename`, только меняется `folderPath`: для бэкенда перенос — это
    /// `UPDATE` логического пути, **байты не двигаются вообще** (`s3Key` непрозрачный
    /// и не зависит от папки). Перенос папки с сотнями гигабайт внутри стоит один
    /// SQL-запрос.
    ///
    /// `dest_dir` — папка-приёмник (не итоговый путь файла).
    ///
    /// `Ok(None)` — источник вне зеркала, зовущий переносит как обычно.
    pub async fn move_in_cloud(
        &self,
        path: &Path,
        dest_dir: &Path,
    ) -> Result<Option<RenameReport>, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Ok(None);
        }
        // Приёмник вне зеркала — это не перенос внутри облака, а выгрузка наружу:
        // сначала гидрация, потом обычное копирование. Здесь мы этим не занимаемся.
        if !under_mirror(&root, dest_dir) {
            return Ok(None);
        }

        let dirs = self.dirs();
        let loc = parse_mirror_path(&root, &dirs, path)
            .ok_or_else(|| format!("Не разобран зеркальный путь: {}", path.display()))?;

        // Приёмник обязан быть папкой внутри ТОГО ЖЕ проекта: `/rename` работает в
        // границах `project_id`, а переноса между проектами у бэкенда нет вовсе.
        let (dest_project, dest_folder) = match paths::classify(&root, &dirs, dest_dir) {
            Some(crate::storage::MirrorNode::Folder {
                project_id,
                folder_path,
            }) => (project_id, folder_path),
            _ => return Err("Переносить можно только в папку проекта".into()),
        };
        if dest_project != loc.project_id {
            return Err(
                "Перенос между проектами бэкенд пока не умеет — скопируйте файл \
                 и удалите исходный"
                    .into(),
            );
        }
        if dest_folder == loc.folder_path {
            // Уже там: не гоняем запрос ради ничего.
            return Ok(None);
        }

        let entry = self
            .with_sync({
                let loc = loc.clone();
                move |s| s.index.entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
            })
            .await?
            .ok_or_else(|| format!("Записи нет в каталоге: {}", path.display()))?;

        // Папку нельзя переносить внутрь самой себя: в каталоге это дало бы цикл, из
        // которого логический путь не восстанавливается.
        if entry.is_folder {
            let own_prefix = if loc.folder_path.is_empty() {
                loc.name.clone()
            } else {
                format!("{}/{}", loc.folder_path, loc.name)
            };
            if dest_folder == own_prefix || dest_folder.starts_with(&format!("{own_prefix}/")) {
                return Err("Нельзя перенести папку внутрь себя".into());
            }
        }

        // Гейт по возможностям — ПОСЛЕ структурных проверок: бессмыслицу («перенести
        // папку внутрь себя») надо отклонять как бессмыслицу, а не как «бэкенд не
        // умеет». Иначе сообщение уводит от настоящей причины.
        let caps = self.with_sync(|s| Ok(s.caps().clone())).await?;
        if !caps.rename {
            return Err("Бэкенд не поддерживает перенос".into());
        }

        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        let file = provider
            .rename(&loc.project_id, &entry.id, None, Some(&dest_folder), None)
            .await
            .map_err(|e| e.to_string())?;

        let new_path = dest_dir.join(&loc.name);
        let old_str = path.to_string_lossy().to_string();
        let new_str = new_path.to_string_lossy().to_string();

        if path.exists() {
            if let Some(parent) = new_path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            std::fs::rename(path, &new_path)
                .map_err(|e| format!("перенос на диске {old_str}: {e}"))?;
        }

        let f = file.clone();
        let (old_prefix, new_prefix) = if entry.is_folder {
            let old = if loc.folder_path.is_empty() {
                loc.name.clone()
            } else {
                format!("{}/{}", loc.folder_path, loc.name)
            };
            let new = if dest_folder.is_empty() {
                loc.name.clone()
            } else {
                format!("{}/{}", dest_folder, loc.name)
            };
            (Some(old), Some(new))
        } else {
            (None, None)
        };

        let project_id = loc.project_id.clone();
        let old_local = old_str.clone();
        let new_local = new_str.clone();
        self.with_sync(move |s| {
            s.index.upsert_from_file(&f)?;
            // Потомков бэкенд правит у себя, но событий на них не журналит — каскад
            // применяем сами, иначе дети останутся по старому логическому пути.
            if let (Some(op), Some(np)) = (&old_prefix, &new_prefix) {
                s.index.reprefix_children(&project_id, op, np)?;
            }
            s.index.rebase_local_paths(&old_local, &new_local)?;
            Ok(())
        })
        .await?;

        self.emit_changed(&[old_str.clone(), new_str.clone()]);
        Ok(Some(RenameReport {
            file_id: file.id,
            old_path: old_str,
            new_path: new_str,
            is_folder: entry.is_folder,
        }))
    }

    /// Переименовать файл или папку **в облаке**, а потом на диске.
    ///
    /// ── Почему через API, а не `fs::rename` ─────────────────────────────────
    /// Логическое имя живёт в каталоге бэкенда. Переименуй только на диске — и путь
    /// перестанет разбираться: `classify` не найдёт такую папку, `browse` ответит
    /// «не найдено в каталоге», колонка молча прочитает диск, и **все значки
    /// синхронизации исчезнут**. Файл при этом остаётся в облаке под прежним именем,
    /// то есть локальное и облачное состояние тихо разъезжаются.
    ///
    /// `Ok(None)` — путь не в зеркале, зовущий переименовывает как обычно.
    ///
    /// Байты не двигаются: `s3Key` бэкенд не трогает, это `UPDATE` одной строки (у
    /// папки — плюс `UPDATE` по потомкам).
    pub async fn rename_in_cloud(
        &self,
        path: &Path,
        new_name: &str,
    ) -> Result<Option<RenameReport>, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Ok(None);
        }
        if new_name.trim().is_empty() || new_name.contains('/') || new_name.contains('\\') {
            return Err("Недопустимое имя".into());
        }

        // Уровни выше проекта переименовать нельзя: имя владельца — это email из БД
        // сайта, имя проекта — `projects.name`, и оба меняются там, а не здесь.
        match paths::classify(&root, &self.dirs(), path) {
            None | Some(crate::storage::MirrorNode::Unknown) => {
                return Err(format!(
                    "Папка не найдена в каталоге: {}. Обновите список проектов.",
                    path.display()
                ))
            }
            Some(crate::storage::MirrorNode::Root) => {
                return Err("Это корень зеркала, его переименовывать нечего".into())
            }
            Some(crate::storage::MirrorNode::Client { .. }) => {
                return Err("Папка пользователя переименовывается на сайте".into())
            }
            Some(crate::storage::MirrorNode::Folder { folder_path, .. }) if folder_path.is_empty() => {
                return Err(
                    "Проект переименовывается на сайте: его имя хранится в каталоге, \
                     а не в имени папки"
                        .into(),
                )
            }
            Some(crate::storage::MirrorNode::Folder { .. }) => {}
        }

        let caps = self.with_sync(|s| Ok(s.caps().clone())).await?;
        if !caps.rename {
            return Err("Бэкенд не поддерживает переименование".into());
        }

        let loc = parse_mirror_path(&root, &self.dirs(), path)
            .ok_or_else(|| format!("Не разобран зеркальный путь: {}", path.display()))?;
        // Одна и та же выборка отвечает и про файл, и про папку: в каталоге они
        // строки одной таблицы, отличаются флагом.
        let entry = self
            .with_sync({
                let loc = loc.clone();
                move |s| s.index.entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)
            })
            .await?
            .ok_or_else(|| format!("Записи нет в каталоге: {}", path.display()))?;

        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        let file = provider
            .rename(&loc.project_id, &entry.id, Some(new_name), None, None)
            .await
            .map_err(|e| e.to_string())?;

        let new_path = path
            .parent()
            .map(|p| p.join(new_name))
            .ok_or_else(|| "Нет родительской папки".to_string())?;
        let old_str = path.to_string_lossy().to_string();
        let new_str = new_path.to_string_lossy().to_string();
        let is_folder = entry.is_folder;

        // Диск двигаем ПОСЛЕ успешного ответа каталога: обратный порядок оставил бы
        // переименованную локальную копию при неудаче на сервере.
        if path.exists() {
            std::fs::rename(path, &new_path)
                .map_err(|e| format!("переименование на диске {old_str}: {e}"))?;
        }

        let f = file.clone();
        let (old_prefix, new_prefix) = if is_folder {
            let base = if loc.folder_path.is_empty() {
                String::new()
            } else {
                format!("{}/", loc.folder_path)
            };
            (
                Some(format!("{base}{}", loc.name)),
                Some(format!("{base}{new_name}")),
            )
        } else {
            (None, None)
        };

        let project_id = loc.project_id.clone();
        let old_local = old_str.clone();
        let new_local = new_str.clone();
        self.with_sync(move |s| {
            s.index.upsert_from_file(&f)?;
            // Каскад по потомкам: бэкенд его делает у себя, но событий на детей не
            // журналит — значит из дельт мы бы о них не узнали никогда.
            if let (Some(op), Some(np)) = (&old_prefix, &new_prefix) {
                s.index.reprefix_children(&project_id, op, np)?;
            }
            s.index.rebase_local_paths(&old_local, &new_local)?;
            Ok(())
        })
        .await?;

        // Обе папки перечитать: строка ушла из одной и появилась в другой.
        self.emit_changed(&[old_str.clone(), new_str.clone()]);

        Ok(Some(RenameReport {
            file_id: file.id,
            old_path: old_str,
            new_path: new_str,
            is_folder,
        }))
    }
}
