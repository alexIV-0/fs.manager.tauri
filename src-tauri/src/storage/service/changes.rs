// Обнаружение локальных правок относительно baseline.

use super::*;

// ─── Обнаружение локальных правок ────────────────────────────────────────────

impl StorageService {
    /// Сверить локальную копию с baseline и обновить состояние.
    ///
    /// Это единственное место, где появляется `LocalModified`. Движок значков
    /// диска не касается (иначе листинг на тысячу файлов делал бы тысячу `stat`),
    /// поэтому факт правки должен кто-то обнаружить явно — вот этим вызовом.
    ///
    /// Зовём при ОБРАЩЕНИИ к файлу и по кнопке «проверить», а не на каждый рендер.
    ///
    /// **Сравнение консервативное: размер ИЛИ время отличаются → считаем правкой.**
    /// Хэшировать пятигиговый мастер ради точности дорого, а цена ошибок
    /// несимметрична: ложное срабатывание стоит одной лишней заливки, пропуск —
    /// потерянной работы.
    pub async fn detect_local_change(&self, file_id: &str) -> Result<Option<FileState>, String> {
        let id = file_id.to_string();
        let Some((state, local_path, base_size, base_mtime)) =
            self.with_sync(move |s| s.index.local_baseline(&id)).await?
        else {
            return Ok(None); // локальной копии никогда и не было
        };

        // Идущие передачи и неразрешённый конфликт не трогаем: у них своя логика,
        // и вмешиваться в середине — верный способ получить рассинхрон.
        if matches!(
            state.as_str(),
            "Downloading" | "Uploading" | "Conflict" | "Error"
        ) {
            return Ok(None);
        }

        let path = std::path::PathBuf::from(&local_path);
        let meta = std::fs::metadata(&path).ok();

        let Some(meta) = meta else {
            // Файл удалили мимо программы. Baseline обнуляем — иначе после
            // повторного скачивания сравнение решит, что файл «локально изменён».
            let id = file_id.to_string();
            self.with_sync(move |s| s.index.mark_evicted(&id)).await?;
            return Ok(Some(FileState::Cloud));
        };

        let size = meta.len() as i64;
        let mtime = file_mtime(&path).unwrap_or(0);
        let changed = Some(size) != base_size || Some(mtime) != base_mtime;

        let next = if changed {
            "LocalModified"
        } else if state == "LocalModified" {
            // Вернули как было — снимаем метку.
            "Fresh"
        } else {
            return Ok(None);
        };

        let id = file_id.to_string();
        let n = next.to_string();
        self.with_sync(move |s| s.index.set_state(&id, &n, None))
            .await?;
        Ok(Some(if changed {
            FileState::LocalModified
        } else {
            FileState::Fresh
        }))
    }

    /// Надо ли этот путь заливать вообще.
    ///
    /// ── Зачем проверка ──────────────────────────────────────────────────────
    /// Кандидаты приходят от вотчера, а вотчер видит и НАШИ собственные записи:
    /// только что скачанный файл — это событие «создан файл». Без проверки
    /// свежескачанный файл уехал бы обратно в облако, и каждое скачивание
    /// оплачивалось бы заливкой того же самого. Раньше этой ловушки не было
    /// только потому, что кандидатов давал полный обход, а он брал лишь файлы,
    /// которых нет в каталоге.
    ///
    /// Три ветки, и третья неочевидна:
    ///   • в каталоге записи нет            → `LocalOnly`, заливаем;
    ///   • запись есть, локальной копии не было → это НАША новая версия
    ///     (пайплайн перезаписал облачный файл, не скачивая его), заливаем;
    ///   • запись есть и копия была         → заливаем, только если содержимое
    ///     разошлось с baseline. Идущие передачи и конфликт `detect_local_change`
    ///     не трогает — значит и мы их не трогаем.
    pub async fn needs_upload(&self, path: &Path) -> Result<bool, String> {
        let root = self.mirror_root();
        let Some(loc) = parse_mirror_path(&root, &self.dirs(), path) else {
            // Путь в зеркале, но вне логической структуры (брошен в корень или в
            // папку клиента) — заливать некуда.
            return Ok(false);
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
        let Some(entry) = known else {
            // Живой записи нет, но, может быть, есть погашенная — с нашей копией.
            // Тогда это не новый файл, а то, что удалили в облаке (на сайте, другой
            // машиной, переносом в другой проект). Вотчер видит файл раньше, чем
            // проход `apply_remote_deletes` уберёт его, — без этой проверки копия
            // уезжала обратно новым объектом, и на сайте множились `name (2)`.
            let tomb = self
                .with_sync({
                    let loc = loc.clone();
                    move |s| {
                        s.index
                            .deleted_copy_by_path(&loc.project_id, &loc.folder_path, &loc.name)
                    }
                })
                .await?;
            return match tomb {
                Some(id) => Ok(self.copy_changed_since_sync(&id).await?),
                None => Ok(true),
            };
        };

        let file_id = entry.id.clone();
        let baseline = self
            .with_sync({
                let id = file_id.clone();
                move |s| s.index.local_baseline(&id)
            })
            .await?;
        if baseline.is_none() {
            return Ok(true);
        }

        Ok(matches!(
            self.detect_local_change(&file_id).await?,
            Some(FileState::LocalModified)
        ))
    }

    /// Разошлась ли копия с baseline. Без побочных эффектов — в отличие от
    /// `detect_local_change`, которая ставит метки и для tombstone не годится.
    async fn copy_changed_since_sync(&self, file_id: &str) -> Result<bool, String> {
        let id = file_id.to_string();
        let Some((_, local_path, base_size, base_mtime)) =
            self.with_sync(move |s| s.index.local_baseline(&id)).await?
        else {
            return Ok(true);
        };
        let path = PathBuf::from(&local_path);
        let Ok(meta) = std::fs::metadata(&path) else {
            return Ok(false);
        };
        let mtime = file_mtime(&path).unwrap_or(0);
        Ok(Some(meta.len() as i64) != base_size || Some(mtime) != base_mtime)
    }

    /// Убрать с диска копии файлов, удалённых в облаке. Вызывать ПОСЛЕ догона.
    ///
    /// Сайт главный: удалённое там — кем угодно — уходит и из зеркала каждой
    /// машины. Иначе копия выглядит новым файлом и заливается обратно.
    ///
    /// Удаляем **в корзину ОС**, не насовсем: удаление пришло не от человека за
    /// этим компьютером, и вернуть ошибочное должно быть можно.
    ///
    /// Копию, изменённую после синхронизации, не трогаем — это чья-то работа. Связь
    /// с tombstone рвём, и дальше это обычный новый файл: заливка отправит его как
    /// новый. Конфликт тут не годится: погашенной записи нет в колонке, и метку
    /// `Conflict` человек бы не увидел и не разрешил.
    ///
    /// Возвращает пути, убранные с диска.
    pub async fn apply_remote_deletes(&self, project_id: &str) -> Result<Vec<String>, String> {
        let pid = project_id.to_string();
        let ids = self
            .with_sync(move |s| s.index.remote_deleted_copies(&pid))
            .await?;
        let mut removed = Vec::new();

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
            // Идущую передачу не прерываем — разберёмся на следующем проходе.
            if matches!(state.as_str(), "Downloading" | "Uploading") {
                continue;
            }
            let path = PathBuf::from(&local_path);

            if path.exists() && self.copy_changed_since_sync(&id).await? {
                eprintln!(
                    "[storage] {} удалён в облаке, но изменён локально — оставляем как новый",
                    path.display()
                );
            } else if path.exists() {
                let p = path.clone();
                let res = tauri::async_runtime::spawn_blocking(move || to_trash(&p))
                    .await
                    .map_err(|e| e.to_string())?;
                if let Err(e) = res {
                    // Копия осталась, tombstone тоже — `needs_upload` её не зальёт,
                    // а следующий проход попробует снова.
                    eprintln!("[storage] в корзину {}: {e}", path.display());
                    continue;
                }
                removed.push(local_path.clone());
            }

            let id2 = id.clone();
            self.with_sync(move |s| s.index.forget_local(&id2)).await?;
        }

        if !removed.is_empty() {
            println!(
                "[storage] удалено в облаке → в корзину: {} шт. (проект {project_id})",
                removed.len()
            );
        }
        Ok(removed)
    }

    /// Убрать с диска папки, удалённые в облаке. Вызывать ПОСЛЕ `apply_remote_deletes`.
    ///
    /// Папку убираем, только если в ней не осталось ни одного настоящего файла
    /// (служебный мусор ОС — `.DS_Store` и т.п. — не в счёт). Файл, оставшийся
    /// внутри, — это изменённая локально копия или незалитая работа: такую папку
    /// не трогаем, заливка вернёт её на сайт вместе с содержимым.
    ///
    /// Как и файлы — в корзину ОС. Возвращает убранные пути.
    pub async fn apply_remote_folder_deletes(
        &self,
        folder_ids: &[String],
    ) -> Result<Vec<String>, String> {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return Ok(Vec::new());
        }
        let dirs = self.dirs();
        let mut paths = Vec::new();
        for id in folder_ids {
            let id2 = id.clone();
            let Some((pid, folder, name)) = self
                .with_sync(move |s| s.index.deleted_folder_coords(&id2))
                .await?
            else {
                continue;
            };
            if let Some(p) = crate::storage::paths::mirror_path(&root, &dirs, &pid, &folder, &name)
            {
                paths.push(p);
            }
        }
        // Вложенные раньше внешних: внешняя, ушедшая в корзину, унесла бы и их, и
        // повторная попытка над исчезнувшим путём только засорила бы лог.
        paths.sort_by_key(|p| std::cmp::Reverse(p.components().count()));

        let mut removed = Vec::new();
        for path in paths {
            if !path.is_dir() {
                continue;
            }
            if has_real_files(&path) {
                eprintln!(
                    "[storage] папка {} удалена в облаке, но внутри остались файлы — оставляем",
                    path.display()
                );
                continue;
            }
            let p = path.clone();
            let res = tauri::async_runtime::spawn_blocking(move || to_trash_dir(&p))
                .await
                .map_err(|e| e.to_string())?;
            match res {
                Ok(()) => removed.push(path.to_string_lossy().to_string()),
                Err(e) => eprintln!("[storage] в корзину {}: {e}", path.display()),
            }
        }
        Ok(removed)
    }

    /// Пути локально изменённых копий — то, что демон ставит в очередь заливки.
    ///
    /// Отдельно от `detect_local_changes` намеренно: та ставит метки и считает, а
    /// заливать надо по путям. Одной функцией это было бы удобнее ровно до первого
    /// раза, когда сверку понадобится позвать, ничего не заливая.
    pub async fn local_modified_paths(&self) -> Result<Vec<PathBuf>, String> {
        let rows = self
            .with_sync(|s| s.index.paths_in_state("LocalModified"))
            .await?;
        Ok(rows.into_iter().map(PathBuf::from).collect())
    }

    /// Сверить все локальные копии разом. Для кнопки «проверить локальные
    /// изменения» и для прогона перед витком обработки.
    pub async fn detect_local_changes(&self) -> Result<i64, String> {
        let ids = self.with_sync(|s| s.index.local_file_ids()).await?;
        let mut changed = 0;
        for id in ids {
            if matches!(
                self.detect_local_change(&id).await?,
                Some(FileState::LocalModified)
            ) {
                changed += 1;
            }
        }
        Ok(changed)
    }
}

/// Корзина ОС. В тестах — обычное удаление: прогон тестов не должен засорять
/// настоящую корзину машины.
#[cfg(not(test))]
fn to_trash(p: &std::path::Path) -> Result<(), String> {
    trash::delete(p).map_err(|e| e.to_string())
}

#[cfg(test)]
fn to_trash(p: &std::path::Path) -> Result<(), String> {
    std::fs::remove_file(p).map_err(|e| e.to_string())
}

/// Служебный мусор ОС, который не делает папку «непустой».
fn is_os_junk(name: &std::ffi::OsStr) -> bool {
    matches!(
        name.to_str(),
        Some(".DS_Store" | "Thumbs.db" | "desktop.ini" | ".localized")
    ) || name.to_str().is_some_and(|n| n.starts_with("._"))
}

/// Есть ли в дереве хоть один файл, кроме мусора ОС. Нечитаемое — считаем «есть»:
/// лучше оставить пустую папку, чем отправить в корзину непроверенное.
fn has_real_files(dir: &std::path::Path) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return true;
    };
    for e in rd {
        let Ok(e) = e else { return true };
        let Ok(ft) = e.file_type() else { return true };
        if ft.is_dir() {
            if has_real_files(&e.path()) {
                return true;
            }
        } else if !is_os_junk(&e.file_name()) {
            return true;
        }
    }
    false
}

#[cfg(not(test))]
fn to_trash_dir(p: &std::path::Path) -> Result<(), String> {
    trash::delete(p).map_err(|e| e.to_string())
}

#[cfg(test)]
fn to_trash_dir(p: &std::path::Path) -> Result<(), String> {
    std::fs::remove_dir_all(p).map_err(|e| e.to_string())
}
