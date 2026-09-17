// Прогон вытеснения кэша (политику считает storage::evict).

use super::*;

// ─── Вытеснение ──────────────────────────────────────────────────────────────

impl StorageService {
    /// Прогон чистки кэша.
    ///
    /// Кандидаты идут от самых давно нетронутых: давление по размеру должно
    /// снимать сначала холодное. Бюджет пересчитывается по ходу — освободили место,
    /// давление кончилось, остальное живёт дальше по TTL.
    pub async fn run_eviction(
        &self,
        policy: crate::storage::evict::EvictionPolicy,
    ) -> Result<crate::storage::evict::EvictionReport, String> {
        use crate::storage::evict::{decide, EvictDecision};

        let (mut current, candidates) = self
            .with_sync(|s| Ok((s.index.mirror_bytes()?, s.index.eviction_candidates()?)))
            .await?;

        let now = now_sec();
        let mut report = crate::storage::evict::EvictionReport::default();
        let mut freed_paths: Vec<String> = Vec::new();

        for c in candidates {
            report.scanned += 1;
            let over_budget = policy.max_bytes.is_some_and(|b| current > b);

            match decide(&c, now, &policy, over_budget) {
                EvictDecision::KeepFresh => {}
                EvictDecision::KeepHot => report.kept_hot += 1,
                EvictDecision::KeepPinned => report.kept_pinned += 1,
                EvictDecision::KeepUnsafe => report.kept_unsafe += 1,
                EvictDecision::Expired | EvictDecision::Pressure => {
                    // Файла может не быть — удалили руками или прошлый прогон
                    // оборвался. Это не ошибка: состояние всё равно приводим в
                    // порядок, иначе запись останется вечным призраком.
                    let _ = std::fs::remove_file(&c.local_path);
                    let id = c.file_id.clone();
                    self.with_sync(move |s| s.index.mark_evicted(&id)).await?;
                    current -= c.local_size;
                    report.evicted += 1;
                    report.freed_bytes += c.local_size;
                    freed_paths.push(c.local_path.clone());
                }
            }
        }

        // Вытеснение идёт по таймеру, без участия человека: без события файл
        // остался бы на экране «синхронизированным», хотя копии уже нет.
        self.emit_changed(&freed_paths);
        Ok(report)
    }
}
