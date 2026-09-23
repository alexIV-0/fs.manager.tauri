//! Удаление с диска — **единственное место** в программе, где что-либо реально
//! стирается файловой системой.
//!
//! ## Зачем отдельный модуль
//!
//! Раньше удаление было размазано по четырём местам (`delete_item`,
//! `processing_delete_item`, `remove_path` в сервисе хранилища и цикл внутри
//! `delete_in_cloud`), и все четыре звали `std::fs::remove_file` напрямую. На macOS
//! это работало всегда, на Windows — как повезёт, и расхождение платформ вылезало
//! не ошибкой, а «галочка удалить после обработки не сработала».
//!
//! ## Почему на Windows иначе
//!
//! POSIX разрешает удалить файл, на который есть открытый хэндл: имя уходит из
//! каталога сразу, байты живут до закрытия последнего дескриптора. Windows так не
//! умеет — пока кто-то держит файл без `FILE_SHARE_DELETE`, удаление падает с
//! `ERROR_SHARING_VIOLATION` (os error 32). Держат его, как правило, недолго и
//! всегда по делу: догорающий процесс ffmpeg, стрим заливки, `asset://` в окне
//! превью, антивирус, читающий только что созданный файл. Секунды ожидания хватает,
//! поэтому вся разница между платформами сводится к короткому ретраю здесь.
//!
//! Второе расхождение — атрибут `FILE_ATTRIBUTE_READONLY`: на Windows он запрещает
//! удаление самого файла, на macOS судьбу файла решают права КАТАЛОГА. Снимаем
//! атрибут лениво, только получив `PermissionDenied`, и ровно один раз: если и
//! после этого отказ, дело в ACL, и крутить цикл бессмысленно.

use std::io::ErrorKind;
use std::path::Path;
use std::time::Duration;

/// Паузы между попытками, мс. Суммарно ~2.3 с — столько живёт типичная блокировка
/// (догорающий процесс, проход антивируса). Дольше ждать нельзя: раннер удаляет
/// исходники пачками, и секунды множатся на количество файлов.
const RETRY_DELAYS_MS: [u64; 9] = [50, 80, 130, 200, 320, 500, 500, 500, 500];

/// «Файл занят» — состояние временное, повтор осмыслен.
///
/// Сравниваем ТОЛЬКО по `raw_os_error`: std не маппит 32/33 ни в какой осмысленный
/// `ErrorKind` (они приезжают как `Uncategorized`), поэтому по `kind()` их не
/// отличить от чего угодно другого.
fn is_busy(e: &std::io::Error) -> bool {
    matches!(
        e.raw_os_error(),
        Some(32)  // ERROR_SHARING_VIOLATION — файл открыт другим процессом
            | Some(33)  // ERROR_LOCK_VIOLATION — залочен диапазон байт
            | Some(145) // ERROR_DIR_NOT_EMPTY — обычно следствие занятого файла внутри
    )
}

/// Снять флаг «только для чтения».
///
/// На Windows `Permissions::readonly()` отражает ровно `FILE_ATTRIBUTE_READONLY`,
/// так что кроссплатформенного кода хватает и `windows`-крейт не нужен. На unix
/// этот же вызов правил бы права файла, поэтому зовём его исключительно из ветки
/// `PermissionDenied`, которой в этом сценарии на macOS не случается.
fn clear_readonly(path: &Path) -> std::io::Result<()> {
    let meta = std::fs::metadata(path)?;
    let mut perm = meta.permissions();
    if perm.readonly() {
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        std::fs::set_permissions(path, perm)?;
    }
    Ok(())
}

/// Рекурсивно снять readonly со всего поддерева.
///
/// Нужно только папкам: `remove_dir_all` спотыкается о первый же readonly-файл
/// внутри, а атрибут самой папки к её содержимому отношения не имеет. Ошибки
/// обхода игнорируем осознанно — это подготовка к повторной попытке удаления, и
/// судить об успехе будет она, а не мы.
fn clear_readonly_tree(path: &Path) {
    let _ = clear_readonly(path);
    let Ok(entries) = std::fs::read_dir(path) else {
        return;
    };
    for entry in entries.flatten() {
        let child = entry.path();
        match entry.file_type() {
            Ok(t) if t.is_dir() => clear_readonly_tree(&child),
            _ => {
                let _ = clear_readonly(&child);
            }
        }
    }
}

/// Удалить файл или папку, пересиживая временные блокировки.
///
/// `Ok(true)` — удалили. `Ok(false)` — удалять было нечего (путь не существует;
/// для раннера это штатно: облачный файл мог быть не скачан). `Err` — **байты на
/// диске остались**, и вызывающий обязан это учесть: пометить файл удалённым в
/// каталоге после такого отказа значит потерять его из виду, оставив на диске.
///
/// Вызов блокирующий (спит до ~2.3 с) — из async-контекста звать через
/// `spawn_blocking`.
pub fn remove_with_retry(path: &Path) -> Result<bool, String> {
    let mut readonly_tried = false;

    for attempt in 0..=RETRY_DELAYS_MS.len() {
        // `symlink_metadata`, а не `metadata`: символическую ссылку надо снести саму,
        // а не уйти по ней в чужое дерево.
        let is_dir = match std::fs::symlink_metadata(path) {
            Ok(m) => m.is_dir(),
            // Файла нет. Если мы уже делали попытки — значит его унесла одна из них
            // (и это успех), если нет — удалять было нечего.
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(attempt > 0),
            Err(e) => return Err(format!("{}: {e}", path.display())),
        };

        let res = if is_dir {
            std::fs::remove_dir_all(path)
        } else {
            std::fs::remove_file(path)
        };

        match res {
            Ok(()) => return Ok(true),
            // Кто-то удалил параллельно — цель достигнута, спорить не о чем.
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(true),

            // Отказано в доступе: один раз пробуем снять readonly и повторяем без
            // паузы (ждать нечего — состояние мы уже изменили). Второй такой же
            // отказ означает ACL или чужого владельца, и это честная ошибка.
            Err(e) if e.kind() == ErrorKind::PermissionDenied && !readonly_tried => {
                readonly_tried = true;
                if is_dir {
                    clear_readonly_tree(path);
                } else {
                    let _ = clear_readonly(path);
                }
                continue;
            }

            Err(e) if is_busy(&e) => {
                let Some(&ms) = RETRY_DELAYS_MS.get(attempt) else {
                    return Err(format!(
                        "{}: файл занят другим процессом (os error {}). \
                         Проверь, не открыт ли он в окне превью и не идёт ли заливка.",
                        path.display(),
                        e.raw_os_error().unwrap_or(0)
                    ));
                };
                std::thread::sleep(Duration::from_millis(ms));
            }

            Err(e) => return Err(format!("{}: {e}", path.display())),
        }
    }

    Err(format!(
        "{}: не удалось удалить за отведённые попытки",
        path.display()
    ))
}

/// Переименовать, пересиживая те же временные блокировки, что и удаление.
///
/// Живёт рядом с удалением не случайно: на Windows переименование требует ровно
/// того же DELETE-доступа к исходному имени, что и `DeleteFileW`, — то есть
/// спотыкается о тех же держателей и лечится тем же ретраем. Разницы ровно две, и
/// обе в пользу переименования: имя освобождается немедленно, даже когда удаление
/// ушло бы в «отложенное» (файл открыт с `FILE_SHARE_DELETE` — так делают WebView2
/// в окне превью и наш собственный стрим заливки), и атрибут readonly ему не
/// помеха. Поэтому переименование — осмысленный запасной ход после неудачного
/// удаления, но не замена ему: занятый догорающим ffmpeg файл не поддастся ни тому,
/// ни другому.
///
/// Приёмник не перезаписывается: `std::fs::rename` на Windows — это `MoveFileEx` с
/// `REPLACE_EXISTING`, и молча затереть чужой файл здесь недопустимо.
pub fn rename_with_retry(from: &Path, to: &Path) -> Result<(), String> {
    if to.exists() {
        return Err(format!("{} уже существует", to.display()));
    }

    let mut readonly_tried = false;

    for attempt in 0..=RETRY_DELAYS_MS.len() {
        match std::fs::rename(from, to) {
            Ok(()) => return Ok(()),

            Err(e) if e.kind() == ErrorKind::PermissionDenied && !readonly_tried => {
                readonly_tried = true;
                let _ = clear_readonly(from);
                continue;
            }

            Err(e) if is_busy(&e) => {
                let Some(&ms) = RETRY_DELAYS_MS.get(attempt) else {
                    return Err(format!(
                        "{}: занят другим процессом (os error {})",
                        from.display(),
                        e.raw_os_error().unwrap_or(0)
                    ));
                };
                std::thread::sleep(Duration::from_millis(ms));
            }

            Err(e) => return Err(format!("{} → {}: {e}", from.display(), to.display())),
        }
    }

    Err(format!(
        "{}: не удалось переименовать за отведённые попытки",
        from.display()
    ))
}

/// Удалить пачку путей, не прерываясь на первом отказе.
///
/// Возвращает список НЕудалённых парами (путь, причина). Пустой список = на диске
/// не осталось ничего из перечисленного.
///
/// Не прерываемся осознанно: поддерево удаляется целиком или не удаляется вовсе,
/// и вызывающему нужен полный перечень выживших, а не первый попавшийся, — иначе
/// он пометит «удалёнными» те файлы, до которых цикл просто не дошёл.
pub fn remove_paths_with_retry(paths: &[String]) -> Vec<(String, String)> {
    let mut failed = Vec::new();
    for p in paths {
        if let Err(e) = remove_with_retry(Path::new(p)) {
            failed.push((p.clone(), e));
        }
    }
    failed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("fsm_rm_{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn нет_файла_не_ошибка() {
        let dir = tmpdir("missing");
        let res = remove_with_retry(&dir.join("нет.txt"));
        assert_eq!(res, Ok(false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn файл_удаляется() {
        let dir = tmpdir("file");
        let f = dir.join("a.mov");
        std::fs::write(&f, b"x").unwrap();
        assert_eq!(remove_with_retry(&f), Ok(true));
        assert!(!f.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn папка_удаляется_с_содержимым() {
        let dir = tmpdir("tree");
        let sub = dir.join("IN/вложенная");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("a.mov"), b"x").unwrap();
        assert_eq!(remove_with_retry(&dir.join("IN")), Ok(true));
        assert!(!dir.join("IN").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Читать нельзя, но удалить — можно: на Windows снимаем атрибут, на unix
    /// решают права каталога. Обе платформы обязаны дать один результат.
    #[test]
    fn readonly_файл_всё_равно_удаляется() {
        let dir = tmpdir("readonly");
        let f = dir.join("защищённый.mov");
        std::fs::write(&f, b"x").unwrap();
        let mut perm = std::fs::metadata(&f).unwrap().permissions();
        perm.set_readonly(true);
        std::fs::set_permissions(&f, perm).unwrap();

        assert_eq!(remove_with_retry(&f), Ok(true));
        assert!(!f.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn пачка_возвращает_только_неудачи() {
        let dir = tmpdir("batch");
        let a = dir.join("a.mov");
        std::fs::write(&a, b"x").unwrap();
        let failed = remove_paths_with_retry(&[
            a.to_string_lossy().to_string(),
            dir.join("нет.mov").to_string_lossy().to_string(),
        ]);
        assert!(failed.is_empty(), "отсутствие файла — не отказ: {failed:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
