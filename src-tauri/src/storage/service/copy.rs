// Копирование из зеркала в рабочую папку.

use super::*;

impl StorageService {
    /// Скопировать файл из зеркала в рабочую папку с режимом «переписать устаревший».
    ///
    /// Порядок критичен и потому зашит здесь, а не оставлен на вызывающего:
    ///
    /// ```text
    /// 1. проверить, актуальна ли копия   ← локальный индекс: 0 запросов, 0 байт
    /// 2. актуальна → выходим
    /// 3. устарела → ensureLocal(src)     ← только теперь качаем
    /// 4. копируем
    /// 5. запоминаем версию
    /// ```
    ///
    /// Если разбить это на отдельные команды, рано или поздно кто-то позовёт их в
    /// обратном порядке и скачает три гигабайта, чтобы выяснить, что качать было не
    /// нужно. А про шаг 5 просто забудет — и экономия исчезнет совсем.
    ///
    /// **Сравнение по версии источника, а не по mtime.** Часы на машинах
    /// расходятся, копирование не всегда сохраняет mtime, а правка локальной копии
    /// меняет её mtime, не меняя источник. Плюс главное: у облачного файла, который
    /// не скачан, mtime вообще нет — `stat` бросит исключение.
    pub async fn copy_from_mirror(
        &self,
        src: &Path,
        dest: &Path,
        overwrite_oldest: bool,
    ) -> Result<CopyReport, String> {
        let dest_s = dest.to_string_lossy().to_string();
        let root = self.mirror_root();
        let src_in_mirror = under_mirror(&root, src);

        if dest.exists() {
            if !overwrite_oldest {
                return Ok(CopyReport {
                    action: CopyAction::SkippedExists,
                    bytes: None,
                    hydrated: false,
                });
            }
            if self
                .dest_is_up_to_date(src, dest, src_in_mirror, &dest_s)
                .await?
            {
                return Ok(CopyReport {
                    action: CopyAction::SkippedUpToDate,
                    bytes: None,
                    hydrated: false,
                });
            }
        }

        // Только теперь качаем.
        let ensured = self.ensure_local(src).await?;
        let hydrated = ensured.outcome == EnsureOutcome::Downloaded;

        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("create_dir_all {}: {e}", parent.display()))?;
        }
        let bytes = std::fs::copy(src, dest)
            .map_err(|e| format!("copy {} → {}: {e}", src.display(), dest.display()))?
            as i64;

        if src_in_mirror {
            if let Some(loc) = parse_mirror_path(&root, &self.dirs(), src) {
                let d = dest_s.clone();
                self.with_sync(move |s| {
                    let Some(e) =
                        s.index
                            .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)?
                    else {
                        return Ok(());
                    };
                    s.index.record_copy(
                        &d,
                        &e.id,
                        e.etag.as_deref(),
                        e.content_hash.as_deref(),
                        e.size_bytes,
                    )
                })
                .await?;
            }
        }

        Ok(CopyReport {
            action: CopyAction::Copied,
            bytes: Some(bytes),
            hydrated,
        })
    }

    /// Актуальна ли копия по адресу `dest`.
    ///
    /// Для источника из зеркала — сравнение версий по записи `copied_files`. Работает
    /// и когда зеркальная копия УЖЕ ВЫТЕСНЕНА: запись помнит версию, из которой
    /// копировали, а актуальная версия лежит в каталоге. Ни байта по сети.
    ///
    /// Для обычного локального источника — сравнение mtime, то есть поведение как
    /// было до появления облака.
    async fn dest_is_up_to_date(
        &self,
        src: &Path,
        dest: &Path,
        src_in_mirror: bool,
        dest_s: &str,
    ) -> Result<bool, String> {
        if !src_in_mirror {
            let (Ok(s), Ok(d)) = (std::fs::metadata(src), std::fs::metadata(dest)) else {
                // Что-то не прочиталось — считаем, что копировать надо.
                return Ok(false);
            };
            let (Ok(sm), Ok(dm)) = (s.modified(), d.modified()) else {
                return Ok(false);
            };
            return Ok(sm <= dm);
        }

        let root = self.mirror_root();
        let Some(loc) = parse_mirror_path(&root, &self.dirs(), src) else {
            return Ok(false);
        };
        let dest_key = dest_s.to_string();

        self.with_sync(move |s| {
            let Some(rec) = s.index.copy_record(&dest_key)? else {
                // Копия есть, а откуда — неизвестно (скопировали руками или до
                // внедрения). Считаем устаревшей: безопасно и случай редкий.
                return Ok(false);
            };
            let Some(e) = s
                .index
                .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)?
            else {
                return Ok(false);
            };
            let (rec_file_id, rec_etag, rec_hash, _rec_size) = rec;
            if rec_file_id != e.id {
                // По этому пути теперь копия другого файла.
                return Ok(false);
            }
            // Сравниваем по content_hash, если он есть, иначе по etag: у
            // multipart-объектов etag перестаёт быть хэшем содержимого.
            let now_v = e.content_hash.clone().or(e.etag.clone());
            let was_v = rec_hash.or(rec_etag);
            Ok(match (was_v, now_v) {
                (Some(a), Some(b)) => a == b,
                _ => false,
            })
        })
        .await
    }
}
