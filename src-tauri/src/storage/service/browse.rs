// Листинг зеркала: содержимое папки и плоский список имён.

use super::*;

impl StorageService {
    /// Содержимое папки в зеркале. `None` — путь не под зеркалом, читайте диск.
    ///
    /// Это и есть ответ на «почему онлайн-папка выглядит как обычная»: колонки зовут
    /// одну и ту же функцию, а откуда пришёл список — их не касается. Файл, которого
    /// ещё нет на диске, здесь ЕСТЬ: он существует, просто пока не здесь.
    pub async fn browse(&self, path: &str) -> Result<Option<Vec<BrowseEntry>>, String> {
        let state = self;
        let root = std::path::PathBuf::from(state.mirror_root_str());
        if root.as_os_str().is_empty() {
            return Ok(None);
        }
        let p = std::path::PathBuf::from(path);
        let dirs = state.dirs();
        let Some(node) = crate::storage::classify(&root, &dirs, &p) else {
            return Ok(None);
        };

        match node {
            crate::storage::MirrorNode::Root => Ok(Some(
                dirs.clients()
                    .iter()
                    .map(|c| BrowseEntry {
                        name: c.display_name.clone(),
                        path: root.join(&c.dir).to_string_lossy().to_string(),
                        is_dir: true,
                        size_bytes: None,
                        file_id: Some(c.id.clone()),
                        state: None,
                        aggregate: None,
                        pinned: false,
                        progress: None,
                        error: None,
                        archived: false,
                        paused: false,
                    })
                    .collect(),
            )),

            crate::storage::MirrorNode::Client { client_id } => {
                let client_dir = dirs
                    .client_dir_of(&client_id)
                    .ok_or_else(|| format!("Клиент {client_id} пропал из раскладки"))?
                    .to_string();
                let list = dirs.projects_of_client_dir(&client_dir);
                let base = root.join(&client_dir);
                state
                    .with_sync(|s| {
                        // Архивность читаем одним запросом на всю колонку, а не на строку:
                        // проектов немного, а N запросов на листинг — привычная ловушка.
                        let flags: std::collections::HashMap<String, (bool, bool)> = s
                            .index
                            .projects(None)?
                            .into_iter()
                            .map(|p| (p.id, (p.is_archived, p.is_paused)))
                            .collect();
                        let mut out = Vec::with_capacity(list.len());
                        for (project_dir, project_id) in &list {
                            let agg = s.index.folder_badge(project_id, "")?;
                            out.push(BrowseEntry {
                                name: project_dir.clone(),
                                path: base.join(project_dir).to_string_lossy().to_string(),
                                is_dir: true,
                                size_bytes: Some(agg.bytes),
                                file_id: Some(project_id.clone()),
                                state: None,
                                aggregate: Some(agg.aggregate),
                                pinned: false,
                                progress: None,
                                error: None,
                                archived: flags.get(project_id).map(|f| f.0).unwrap_or(false),
                                paused: flags.get(project_id).map(|f| f.1).unwrap_or(false),
                            });
                        }
                        Ok(Some(out))
                    })
                    .await
            }

            crate::storage::MirrorNode::Folder {
                project_id,
                folder_path,
            } => {
                // Дерево проекта тянем при первом обращении. Раньше это делала отдельная
                // онлайн-колонка; она удалена, и без этого каталог по проекту пуст —
                // папка выглядела бы пустой, хотя в хранилище файлы есть.
                //
                // Через `ensure_catalog`, а не здесь же: там single-flight по проекту
                // (открыли три папки подряд — обход один) и лок каталога не держится на
                // всё время `/tree`.
                state.ensure_catalog(&project_id).await?;

                let entries = state
                    .with_sync(|s| {
                        let list = s.index.list_dir(&project_id, &folder_path)?;
                        let mut out = Vec::with_capacity(list.len());
                        for e in list {
                            if e.is_folder {
                                let sub = if e.folder_path.is_empty() {
                                    e.name.clone()
                                } else {
                                    format!("{}/{}", e.folder_path, e.name)
                                };
                                let agg = s.index.folder_badge(&project_id, &sub)?;
                                out.push(BrowseEntry {
                                    name: e.name.clone(),
                                    path: p.join(&e.name).to_string_lossy().to_string(),
                                    is_dir: true,
                                    size_bytes: Some(agg.bytes),
                                    file_id: Some(e.id),
                                    state: None,
                                    aggregate: Some(agg.aggregate),
                                    pinned: false,
                                    progress: None,
                                    error: None,
                                    archived: false,
                                    paused: false,
                                });
                            } else {
                                let b = s.index.badge_state(&e.id)?;
                                out.push(BrowseEntry {
                                    name: e.name.clone(),
                                    path: p.join(&e.name).to_string_lossy().to_string(),
                                    is_dir: false,
                                    size_bytes: e.size_bytes,
                                    file_id: Some(e.id),
                                    state: Some(
                                        b.as_ref()
                                            .map(|b| b.state)
                                            .unwrap_or(crate::storage::FileState::Cloud),
                                    ),
                                    aggregate: None,
                                    pinned: b.as_ref().map(|b| b.pinned).unwrap_or(false),
                                    progress: b.as_ref().and_then(|b| b.progress),
                                    error: b.and_then(|b| b.error),
                                    archived: false,
                                    paused: false,
                                });
                            }
                        }
                        Ok(out)
                    })
                    .await?;

                let active: HashMap<String, (String, Option<f64>)> = state
                    .with_sync(|s| {
                        Ok(s.index
                            .active_transfers_by_path()?
                            .into_iter()
                            .map(|(path, dir, pct)| (path, (dir, pct)))
                            .collect())
                    })
                    .await?;
                Ok(Some(merge_local_only(&p, entries, &active)))
            }

            // Под зеркалом, но каталог о таком не знает. Пустой список соврал бы
            // («здесь ничего нет»), поэтому говорим правду.
            crate::storage::MirrorNode::Unknown => Err(format!(
                "Папка не найдена в каталоге: {path}. Обновите список проектов."
            )),
        }
    }

    /// Состав папки зеркала — только имена. `None` — путь не под зеркалом,
    /// читайте диск как обычно.
    ///
    /// **Четвёртый вид шва**, после «нужны байты», «нужны метаданные» и «нужно
    /// знать, есть ли»: коду нужно знать, ЧТО в папке лежит. Без него онлайн-папка
    /// выглядит пустой, а если её ещё и нет на диске — обход падает с
    /// «Invalid directory», хотя в каталоге файлы есть. Структура зеркала на диске
    /// не материализуется намеренно (см. `ensure_dir`), так что отсутствие папки —
    /// обычное состояние, а не поломка.
    ///
    /// `recursive` повторяет семантику `recursive_find_files`: имена становятся
    /// путями относительно запрошенной папки.
    pub async fn list_names(
        &self,
        path: &Path,
        recursive: bool,
    ) -> Result<Option<Vec<MirrorName>>, String> {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return Ok(None);
        }
        let Some(node) = crate::storage::classify(&root, &self.dirs(), path) else {
            return Ok(None);
        };

        // Клиента или проекта с такими именами в раскладке нет. Их могли
        // переименовать — обновляем карту и пробуем ещё раз, как `resolve_file`.
        // Если и после этого путь не опознан, отвечаем `None`, а не ошибкой:
        // листинг зовут из горячих мест (колонки, выпадашки, каждый шаг обработки),
        // и упасть там хуже, чем показать то, что реально лежит на диске.
        let node = match node {
            crate::storage::MirrorNode::Unknown => {
                self.refresh_dirs().await;
                match crate::storage::classify(&root, &self.dirs(), path) {
                    Some(crate::storage::MirrorNode::Unknown) | None => return Ok(None),
                    Some(n) => n,
                }
            }
            n => n,
        };

        match node {
            // Имя папки, а не `display_name`: имя из листинга приклеивают к пути,
            // и оно обязано быть реальным сегментом на диске.
            crate::storage::MirrorNode::Root => Ok(Some(
                self.dirs()
                    .clients()
                    .iter()
                    .map(|c| MirrorName {
                        name: c.dir.clone(),
                        is_folder: true,
                    })
                    .collect(),
            )),

            crate::storage::MirrorNode::Client { client_id } => {
                let dirs = self.dirs();
                let Some(client_dir) = dirs.client_dir_of(&client_id).map(str::to_string) else {
                    return Ok(None);
                };
                Ok(Some(
                    dirs.projects_of_client_dir(&client_dir)
                        .into_iter()
                        .map(|(project_dir, _)| MirrorName {
                            name: project_dir,
                            is_folder: true,
                        })
                        .collect(),
                ))
            }

            crate::storage::MirrorNode::Folder {
                project_id,
                folder_path,
            } => {
                // Первое обращение к проекту тянет дерево: без этого каталог честно
                // пуст, и «в облаке ничего нет» не отличить от «мы не спрашивали».
                self.ensure_catalog(&project_id).await?;
                let from_catalog = self
                    .with_sync(move |s| catalog_names(s, &project_id, &folder_path, recursive))
                    .await?;
                Ok(Some(merge_disk_names(path, from_catalog, recursive)))
            }

            // Разобрано выше.
            crate::storage::MirrorNode::Unknown => Ok(None),
        }
    }
}

/// Состав папки по каталогу. Рекурсия идёт ПО КАТАЛОГУ, а не по диску: папки,
/// которой на диске нет, `read_dir` не увидит вовсе — а именно это и есть штатное
/// состояние онлайн-папки.
fn catalog_names(
    s: &mut Sync,
    project_id: &str,
    folder_path: &str,
    recursive: bool,
) -> Result<Vec<MirrorName>, String> {
    let mut out: Vec<MirrorName> = Vec::new();
    // (логическая папка каталога, префикс в ответе). Стек, а не рекурсия функции:
    // глубина дерева проекта нам неподконтрольна.
    let mut queue: Vec<(String, String)> = vec![(folder_path.to_string(), String::new())];
    while let Some((dir, prefix)) = queue.pop() {
        for e in s.index.list_dir(project_id, &dir)? {
            let rel = if prefix.is_empty() {
                e.name.clone()
            } else {
                format!("{prefix}/{}", e.name)
            };
            if e.is_folder && recursive {
                let sub = if dir.is_empty() {
                    e.name.clone()
                } else {
                    format!("{dir}/{}", e.name)
                };
                queue.push((sub, rel.clone()));
            }
            out.push(MirrorName {
                name: rel,
                is_folder: e.is_folder,
            });
        }
    }
    Ok(out)
}

/// Доклеить к списку из каталога то, что лежит на диске, но каталогу неизвестно.
///
/// Тот же смысл, что у `merge_local_only` для колонок: результат шага появляется в
/// OUT задолго до заливки, и следующая нода обязана его видеть.
fn merge_disk_names(dir: &Path, mut entries: Vec<MirrorName>, recursive: bool) -> Vec<MirrorName> {
    let mut known: std::collections::HashSet<String> =
        entries.iter().map(|e| e.name.to_lowercase()).collect();
    walk_disk(dir, "", recursive, &mut known, &mut entries);
    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    entries
}

fn walk_disk(
    dir: &Path,
    prefix: &str,
    recursive: bool,
    known: &mut std::collections::HashSet<String>,
    out: &mut Vec<MirrorName>,
) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for de in rd.flatten() {
        let name = de.file_name().to_string_lossy().to_string();
        // `.part` — недокачанный огрызок. Скрытые файлы НЕ отсеиваем: локальный
        // листинг их отдаёт, и шов не должен менять состав папки вне зеркала.
        if name.ends_with(".part") {
            continue;
        }
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        let is_dir = de.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if known.insert(rel.to_lowercase()) {
            out.push(MirrorName {
                name: rel.clone(),
                is_folder: is_dir,
            });
        }
        // Заходим внутрь независимо от того, знал ли каталог про саму папку:
        // папка из каталога вполне может держать ещё не залитый файл.
        if recursive && is_dir {
            walk_disk(&de.path(), &rel, recursive, known, out);
        }
    }
}

/// Добавить к списку из каталога то, что лежит на диске, но каталогу неизвестно.
///
/// Без этого результаты обработки (папка OUT) были бы не видны до заливки — то
/// есть человек не увидел бы собственный только что созданный файл.
fn merge_local_only(
    dir: &std::path::Path,
    mut entries: Vec<BrowseEntry>,
    active: &HashMap<String, (String, Option<f64>)>,
) -> Vec<BrowseEntry> {
    let known: std::collections::HashSet<String> =
        entries.iter().map(|e| e.name.to_lowercase()).collect();

    if let Ok(rd) = std::fs::read_dir(dir) {
        for de in rd.flatten() {
            let name = de.file_name().to_string_lossy().to_string();
            // `.part` — недокачанный огрызок, показывать его нельзя.
            if name.starts_with('.')
                || name.ends_with(".part")
                || known.contains(&name.to_lowercase())
            {
                continue;
            }
            let is_dir = de.file_type().map(|t| t.is_dir()).unwrap_or(false);
            let path_s = de.path().to_string_lossy().to_string();
            // Идёт ли по этому пути передача. Связываем по пути, а не по `file_id`:
            // у файла, которого нет в каталоге, идентификатора ещё не существует.
            let live = active.get(&path_s);
            entries.push(BrowseEntry {
                name,
                path: path_s.clone(),
                is_dir,
                size_bytes: de.metadata().ok().map(|m| m.len() as i64),
                file_id: None,
                // Файла нет в каталоге — значит он только здесь и его надо залить.
                // Но если прямо сейчас идёт заливка, показываем именно её: иначе
                // большой файл выглядит как «ничего не происходит».
                state: if is_dir {
                    None
                } else if let Some((dir, _)) = live {
                    Some(if dir == "down" {
                        crate::storage::FileState::Downloading
                    } else {
                        crate::storage::FileState::Uploading
                    })
                } else {
                    Some(crate::storage::FileState::LocalOnly)
                },
                aggregate: None,
                pinned: false,
                progress: live.and_then(|(_, p)| *p),
                error: None,
                archived: false,
                paused: false,
            });
        }
    }

    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    entries
}
