// Перенос каталога проекта ЦЕЛИКОМ, когда сменился его путь в зеркале.
//
// ── Зачем ───────────────────────────────────────────────────────────────────
// Путь проекта `<владелец>/<проект>` меняется: проект переименовали на сайте,
// сменился владелец (папка перешла к команде), сайт прислал другой `mirrorName`.
// Раньше за путём шёл только `reconcile_local_paths`, по одному файлу из
// `local_state`, а незалитое, пустые папки и `.part` молча оставались в старом
// каталоге: разбор пути считал его `Unknown`, и заливка его не видела
// (`TEAM_FOLDERS_DESKTOP.md`, §2). Здесь каталог переезжает одним `rename`, со
// всем, что в нём лежит.
//
// ── Где каталог лежит СЕЙЧАС ────────────────────────────────────────────────
// Карта (`MirrorDirs`) знает, где каталог ДОЛЖЕН лежать. Где он лежит, помнит
// `project_dirs` в индексе; пара обновляется только после того, как диск
// действительно переехал. Падение между `rename` и записью пары лечится на
// следующем тике: старого каталога нет, новый есть — значит переезд был, пару
// просто дописываем.
//
// ── Пауза заливки ───────────────────────────────────────────────────────────
// Переезд идёт под локом индекса. Пока он держится, `needs_upload` не ответит, и
// вотчер, увидевший файлы по новому пути, не примет их за новые: к моменту ответа
// `local_path` уже переписан. Проект с живой передачей не трогаем вовсе и
// переносим на следующем тике: передача пишет по старому пути.
//
// ── Занято ──────────────────────────────────────────────────────────────────
// На новом месте уже что-то лежит — НЕ сливаем: два каталога одного проекта
// человек должен развести сам. Пишем в журнал, отдаём в панель ошибок
// (`dir_conflicts`) и пробуем каждый тик; убрал помеху — перенос прошёл, и
// предупреждение снялось само.

use super::*;

/// Передача, не обновлявшаяся дольше этого, считается брошенной (падение программы).
const STALE_TRANSFER_SECS: i64 = 600;

/// Каталог проекта не может переехать: на новом месте уже что-то лежит.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DirConflict {
    pub project_id: String,
    /// Где каталог лежит сейчас (там и остаётся).
    pub old_path: String,
    /// Куда должен был переехать.
    pub new_path: String,
}

/// Где каталог проекта лежит на диске (по сохранённой паре, не по карте): за ним
/// едет рабочая папка обработки на фронте (`workFolderMoves.ts`).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDirRow {
    pub project_id: String,
    pub owner_dir: String,
    pub project_dir: String,
}

/// Чем закончилась попытка переноса одного проекта.
#[derive(Debug, PartialEq)]
enum Outcome {
    /// Переехал (или уже лежал на новом месте) — пара записана.
    Moved,
    /// Идёт передача — попробуем на следующем тике.
    Busy,
    /// Новое место занято — не сливаем.
    Conflict,
    /// Не вышло по другой причине (права, диск) — попробуем на следующем тике.
    Failed,
}

/// Одинаковые пути с точностью до регистра. На macOS и Windows это один каталог,
/// и «новое место занято» там означало бы, что занято нами же.
fn same_ignoring_case(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

impl StorageService {
    /// Сверить каталоги проектов с картой и перенести те, чей путь сменился.
    ///
    /// Первый запуск (таблица пуста) только запоминает текущие пути: на этом шаге
    /// ничего переезжать не должно. Возвращает, сколько каталогов переехало.
    pub async fn relocate_projects(&self) -> Result<usize, String> {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return Ok(0);
        }
        let dirs = self.dirs();
        let stored = self.with_sync(|s| s.index.project_dirs()).await?;

        if stored.is_empty() {
            self.with_sync(move |s| {
                for (pid, (o, p)) in dirs.all() {
                    s.index.set_project_dir(pid, o, p)?;
                }
                Ok(())
            })
            .await?;
            return Ok(0);
        }

        let mut moved = 0;
        let mut conflicts: HashMap<String, DirConflict> = HashMap::new();
        for (pid, (owner, project)) in dirs.all() {
            let Some((old_owner, old_project)) = stored.get(pid) else {
                // Новый проект: каталог ещё никуда не ехал, запоминаем как есть.
                let (pid, o, p) = (pid.clone(), owner.clone(), project.clone());
                self.with_sync(move |s| s.index.set_project_dir(&pid, &o, &p))
                    .await?;
                continue;
            };
            if old_owner == owner && old_project == project {
                continue;
            }
            let from = root.join(old_owner).join(old_project);
            let to = root.join(owner).join(project);
            // Папки, которых нет в программе, не трогаем: зеркало может делить другая
            // программа, и двигать её каталоги — не наше дело. Пару не обновляем —
            // добавят папку «+ из облака», и перенос (или запись уже сделанного
            // кем-то переезда) пройдёт тогда. Смотрим ОБА конца: после смены
            // владельца окно может прислать новый путь папки раньше, чем каталог
            // переехал, и по одному старому концу перенос бы застрял.
            if !self.in_scope(&from) && !self.in_scope(&to) {
                continue;
            }
            match self.relocate_one(pid, &from, &to, owner, project).await {
                Outcome::Moved => moved += 1,
                Outcome::Conflict => {
                    conflicts.insert(
                        pid.clone(),
                        DirConflict {
                            project_id: pid.clone(),
                            old_path: from.to_string_lossy().to_string(),
                            new_path: to.to_string_lossy().to_string(),
                        },
                    );
                }
                Outcome::Busy | Outcome::Failed => {
                    // Висевшее предупреждение не снимаем: место всё ещё может быть
                    // занято, а повод перепроверить будет на следующем тике.
                    if let Some(c) = self.dir_conflicts.lock().unwrap().get(pid) {
                        conflicts.insert(pid.clone(), c.clone());
                    }
                }
            }
        }

        let changed = {
            let mut g = self.dir_conflicts.lock().unwrap();
            let changed = *g != conflicts;
            *g = conflicts;
            changed
        };
        if changed || moved > 0 {
            self.emit_projects_changed();
        }
        Ok(moved)
    }

    /// Каталоги проектов там, где они реально лежат.
    pub async fn project_dir_rows(&self) -> Result<Vec<ProjectDirRow>, String> {
        let mut rows: Vec<ProjectDirRow> = self
            .with_sync(|s| s.index.project_dirs())
            .await?
            .into_iter()
            .map(|(project_id, (owner_dir, project_dir))| ProjectDirRow {
                project_id,
                owner_dir,
                project_dir,
            })
            .collect();
        rows.sort_by(|a, b| a.project_id.cmp(&b.project_id));
        Ok(rows)
    }

    /// Каталоги, которые не смогли переехать из-за занятого места.
    pub fn dir_conflicts(&self) -> Vec<DirConflict> {
        let mut out: Vec<DirConflict> = self
            .dir_conflicts
            .lock()
            .unwrap()
            .values()
            .cloned()
            .collect();
        out.sort_by(|a, b| a.old_path.cmp(&b.old_path));
        out
    }

    async fn relocate_one(
        &self,
        project_id: &str,
        from: &Path,
        to: &Path,
        owner: &str,
        project: &str,
    ) -> Outcome {
        // Лок индекса — на всё время переезда: это и есть пауза заливки (см. шапку).
        let g = self.sync.lock().await;
        let Some(s) = g.as_ref() else {
            return Outcome::Failed;
        };

        match s
            .index
            .project_has_live_transfers(project_id, STALE_TRANSFER_SECS)
        {
            Ok(false) => {}
            Ok(true) => return Outcome::Busy,
            Err(e) => {
                eprintln!("[storage] перенос проекта {project_id}: {e}");
                return Outcome::Failed;
            }
        }

        let case_only = same_ignoring_case(from, to);
        if from.exists() {
            if to.exists() && !case_only {
                eprintln!(
                    "[storage] каталог проекта не переехал: {} → {} — новое место занято, \
                     сливать не будем",
                    from.display(),
                    to.display()
                );
                return Outcome::Conflict;
            }
            if let Some(parent) = to.parent() {
                if let Err(e) = std::fs::create_dir_all(parent) {
                    eprintln!("[storage] каталог владельца {}: {e}", parent.display());
                    return Outcome::Failed;
                }
            }
            // `rename_with_retry` отказывает, если цель есть, а при смене одного
            // регистра она «есть» — это мы сами.
            let res = if case_only {
                std::fs::rename(from, to).map_err(|e| e.to_string())
            } else {
                crate::commands::fs_remove::rename_with_retry(from, to)
            };
            if let Err(e) = res {
                eprintln!(
                    "[storage] перенос каталога {} → {}: {e}",
                    from.display(),
                    to.display()
                );
                return Outcome::Failed;
            }
            println!(
                "[storage] каталог проекта переехал: {} → {}",
                from.display(),
                to.display()
            );
        }
        // Старого нет: либо переехали раньше и упали до записи пары, либо каталога
        // на диске не было вовсе. В обоих случаях достаточно выправить записи.

        let (a, b) = (
            from.to_string_lossy().to_string(),
            to.to_string_lossy().to_string(),
        );
        if let Err(e) = s.index.rebase_local_paths(&a, &b) {
            // Диск переехал, пару не пишем: следующий тик увидит «старого нет» и
            // выправит записи заново.
            eprintln!("[storage] пути копий после переноса {a}: {e}");
            return Outcome::Failed;
        }
        if let Err(e) = s.index.set_project_dir(project_id, owner, project) {
            eprintln!("[storage] пара каталогов {project_id}: {e}");
            return Outcome::Failed;
        }
        drop(g);

        // Опустевший каталог прежнего владельца — мусор в корне зеркала. `remove_dir`
        // удаляет только пустой, так что чужое не заденет.
        if let Some(old_owner_dir) = from.parent() {
            if to.parent() != Some(old_owner_dir) {
                let _ = std::fs::remove_dir(old_owner_dir);
            }
        }
        self.emit_changed(&[a, b]);
        Outcome::Moved
    }
}
