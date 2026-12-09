// Слой синхронизации каталога: наполняет локальный индекс.
//
// Что делает:
//   refresh_projects  — /projects → кэш клиентов и проектов;
//   bootstrap         — /tree → полное дерево проекта + курсор;
//   catch_up          — цикл /delta до догона.
//
// Байты здесь не ходят — только метаданные. Скачивание и заливка живут в
// transfer-слое; этот отвечает лишь на вопрос «что вообще есть в облаке».
//
// Все три обстоятельства, из-за которых цикл дельт сложнее, чем кажется
// (R2_SYNC_PLAN.md, раздел 13):
//   • страница максимум 5000 событий → крутить до конца;
//   • `truncated` → курсор старше окна журнала, спасает только полный /tree;
//   • курсор НА ПРОЕКТ, а не глобальный.

use super::index::Index;
use super::provider::Provider;
use super::types::*;

/// Защита от бесконечного цикла, если бэкенд начнёт отдавать события, не двигая
/// курсор. 200 страниц по 5000 — миллион событий, дальше это уже не догон.
const MAX_DELTA_PAGES: usize = 200;

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SyncReport {
    pub pages: usize,
    pub upserted: usize,
    pub deleted: usize,
    pub skipped: usize,
    /// Пришлось делать полный `/tree` вместо инкремента.
    pub rebootstrapped: bool,
    pub cursor: i64,
    /// Какие сайдкары тронули на той стороне (маска, см. `Sidecar::bit`).
    ///
    /// Скачать их здесь нельзя: этот слой не пишет на диск и про зеркало не знает.
    /// Поэтому только сообщаем наверх — подтягивает `StorageService`.
    pub sidecars_dirty: u8,
    /// `(folder_path, name)` всех записей, которых коснулся догон.
    ///
    /// Этот слой не знает ни про зеркало, ни про интерфейс и превратить их в пути
    /// на диске не может — только доносит наверх, где есть корень зеркала.
    pub touched: Vec<(String, String)>,
    /// Переносы папок из дельт (см. `ApplyStats::folder_moves`) — папку на диске
    /// двигает `StorageService`, этот слой зеркала не знает.
    pub folder_moves: Vec<((String, String), (String, String))>,
    /// Погашенные папки (см. `ApplyStats::folder_deletes`) — убирает с диска
    /// `StorageService`.
    pub folder_deletes: Vec<String>,
}

pub struct Sync {
    pub provider: Provider,
    pub index: Index,
    caps: Capabilities,
    /// Ревизия общих словарей из последнего ответа `/delta`.
    ///
    /// Живёт здесь, а не в индексе: это не состояние каталога, а попутное поле
    /// ответа. Сравнивает и решает `StorageService` — он же владеет событиями в
    /// renderer, а этот слой про окна не знает.
    pub settings_revision: Option<i64>,
    /// Ревизия набора плагинов этой машины (use-plugin-catalog) — тот же приём.
    pub plugins_revision: Option<String>,
    /// Номер установленного набора: сообщается в `/delta` параметром `pluginSet`,
    /// чтобы сайт считал эффективный набор, зная, что уже стоит.
    pub plugin_set: Option<u64>,
}

impl Sync {
    /// `Capabilities` намеренно пессимистичны до первого `refresh_capabilities`:
    /// пока не спросили — не умеем ничего, и UI не покажет кнопку, которая упадёт.
    pub fn new(provider: Provider, index: Index) -> Self {
        Self {
            provider,
            index,
            caps: Capabilities::default(),
            settings_revision: None,
            plugins_revision: None,
            plugin_set: None,
        }
    }

    pub fn caps(&self) -> &Capabilities {
        &self.caps
    }

    pub async fn refresh_capabilities(&mut self) -> StorageResult<Capabilities> {
        let caps = self.provider.capabilities().await?;
        self.caps = caps.clone();
        Ok(caps)
    }

    /// Без этого вызова остальное бесполезно: `/tree` и `/delta` требуют
    /// `projectId`, а взять его больше неоткуда.
    pub async fn refresh_projects(&mut self) -> StorageResult<ProjectsResponse> {
        let resp = self.provider.projects().await?;
        self.index
            .replace_projects(&resp)
            .map_err(StorageError::Other)?;
        Ok(resp)
    }

    /// Полное дерево проекта. Зовём при первом обращении и как спасение при
    /// `truncated` или неприменимой дельте.
    pub async fn bootstrap(&mut self, project_id: &str) -> StorageResult<SyncReport> {
        let tree = self.provider.tree(project_id, None).await?;
        let st = self
            .index
            .apply_tree(project_id, &tree.entries, tree.cursor)
            .map_err(StorageError::Other)?;
        Ok(SyncReport {
            pages: 1,
            upserted: st.upserted,
            rebootstrapped: true,
            cursor: tree.cursor,
            // Полный обход = знание о проекте собирается заново, а сайдкаров в `/tree`
            // нет вовсе (строк в каталоге у них не бывает). Значит после обхода про них
            // не известно ничего — помечаем все три как требующие подтягивания. Иначе
            // свежая машина не узнала бы, что проект выключен на сайте, до первого
            // изменения тумблера кем-то ещё.
            sidecars_dirty: 0b111,
            ..Default::default()
        })
    }

    /// Догнать проект до актуального состояния.
    ///
    /// Если полного `/tree` по проекту ещё не делали — делаем: инкремент от нулевого
    /// курсора дал бы только те события, что попали в журнал, а всё, что появилось
    /// раньше журнала, осталось бы невидимым.
    pub async fn catch_up(&mut self, project_id: &str) -> StorageResult<SyncReport> {
        if self
            .index
            .tree_at(project_id)
            .map_err(StorageError::Other)?
            .is_none()
        {
            return self.bootstrap(project_id).await;
        }

        let mut report = SyncReport::default();
        let mut cursor = self.index.cursor(project_id).map_err(StorageError::Other)?;

        for _ in 0..MAX_DELTA_PAGES {
            let machine = super::client::DeltaMachineParams {
                app_version: env!("CARGO_PKG_VERSION").to_string(),
                api_versions: super::client::PLUGIN_API_VERSIONS.to_vec(),
                plugin_set: self.plugin_set,
            };
            let page = self
                .provider
                .delta(project_id, cursor, Some(&machine))
                .await?;
            report.pages += 1;
            if page.settings_revision.is_some() {
                self.settings_revision = page.settings_revision;
            }
            if page.plugins_revision.is_some() {
                self.plugins_revision = page.plugins_revision;
            }

            if page.truncated {
                // Курсор старше окна хранения журнала: инкрементом уже не догнать.
                let mut boot = self.bootstrap(project_id).await?;
                boot.pages += report.pages;
                // Как и в ветке `needs_resync` ниже: применённое до обрыва интерфейсу
                // показать обязаны — полный обход о том, что изменилось, молчит.
                boot.touched.extend(std::mem::take(&mut report.touched));
                boot.folder_moves
                    .extend(std::mem::take(&mut report.folder_moves));
                boot.folder_deletes
                    .extend(std::mem::take(&mut report.folder_deletes));
                return Ok(boot);
            }

            if page.changes.is_empty() {
                // Догнали. Курсор всё равно принимаем: бэкенд двигает его и на
                // пустом ответе.
                if page.cursor > cursor {
                    cursor = page.cursor;
                }
                break;
            }

            // Страница есть, а курсор не вырос — так бывает только при баге на той
            // стороне. Крутить это вечно нельзя.
            if page.cursor <= cursor {
                return Err(StorageError::Other(format!(
                    "курсор не продвинулся: был {cursor}, пришёл {} при {} событиях",
                    page.cursor,
                    page.changes.len()
                )));
            }

            let st = self
                .index
                .apply_delta(project_id, &page.changes, page.cursor)
                .map_err(StorageError::Other)?;
            report.upserted += st.upserted;
            report.deleted += st.deleted;
            report.skipped += st.skipped;
            report.sidecars_dirty |= st.sidecars_dirty;
            report.touched.extend(st.touched);
            report.folder_moves.extend(st.folder_moves);
            report.folder_deletes.extend(st.folder_deletes);
            cursor = page.cursor;

            if st.needs_resync {
                // Событие не применилось — в индексе дыра. Молча продолжать нельзя.
                let mut boot = self.bootstrap(project_id).await?;
                boot.pages += report.pages;
                boot.skipped += report.skipped;
                // Пересбор дерева не рассказывает, что именно изменилось, но всё,
                // что мы успели применить до дыры, интерфейсу показать обязаны.
                boot.touched.extend(std::mem::take(&mut report.touched));
                // Переносы папок тоже: полный обход выправит каталог, но папку на
                // диске он не сдвинет.
                boot.folder_moves
                    .extend(std::mem::take(&mut report.folder_moves));
                boot.folder_deletes
                    .extend(std::mem::take(&mut report.folder_deletes));
                // Сайдкары к дереву отношения не имеют, полный обход о них ничего не
                // скажет — сигнал обязан выжить и после пересбора.
                boot.sidecars_dirty |= report.sidecars_dirty;
                return Ok(boot);
            }
        }

        report.cursor = cursor;
        Ok(report)
    }

    /// Один проход по всем известным проектам. Пригодится для «обновить всё»;
    /// ошибка одного проекта не должна ронять остальные.
    #[cfg(test)]
    pub async fn catch_up_all(&mut self) -> Vec<(String, StorageResult<SyncReport>)> {
        let ids: Vec<String> = match self.index.projects(None) {
            Ok(ps) => ps.into_iter().map(|p| p.id).collect(),
            Err(e) => return vec![(String::new(), Err(StorageError::Other(e)))],
        };
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            let r = self.catch_up(&id).await;
            out.push((id, r));
        }
        out
    }
}

// ─── Тесты ───────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::mock::{MockApi, MockState};
    use std::collections::HashMap;

    fn entry(id: &str, folder: &str, name: &str) -> TreeEntry {
        TreeEntry {
            id: id.into(),
            project_id: "p1".into(),
            folder_path: folder.into(),
            name: name.into(),
            is_folder: false,
            s3_key: Some(format!("innohub/projects/p1/{folder}/uuid-{name}")),
            size_bytes: Some(10),
            content_type: None,
            etag: Some("e".into()),
            content_hash: None,
            origin_mtime: None,
            created_at: None,
            updated_at: None,
            last_seq: None,
        }
    }

    fn put(seq: i64, id: &str, folder: &str, name: &str) -> Change {
        Change {
            seq,
            op: ChangeOp::Put,
            key: format!("innohub/projects/p1/{folder}/{name}"),
            project_id: "p1".into(),
            file_id: Some(id.into()),
            name: Some(name.into()),
            folder_path: Some(folder.into()),
            is_folder: Some(false),
            from: None,
            to: None,
            size: Some(10),
            etag: Some("e".into()),
            content_hash: None,
            content_type: None,
            event_time: None,
        }
    }

    fn settings_entry(
        name: &str,
        path: &[&str],
        color: Option<&str>,
        is_default: bool,
    ) -> SettingsEntry {
        SettingsEntry {
            name: name.into(),
            path: path.iter().map(|s| s.to_string()).collect(),
            color: color.map(|c| c.to_string()),
            is_default,
        }
    }

    /// Ревизия словарей приезжает попутным полем `/delta` — без этого renderer не
    /// узнал бы об изменении словаря вообще (отдельного поллинга нет намеренно).
    #[tokio::test]
    async fn дельта_приносит_ревизию_словарей() {
        let mut settings = HashMap::new();
        settings.insert(
            "fileType".to_string(),
            vec![settings_entry("video", &["mp4"], Some("#0a84fe"), true)],
        );
        let (mut sync, _mock) = sync_with(MockState {
            trees: HashMap::from([("p1".to_string(), vec![entry("f1", "IN", "a.mp4")])]),
            settings,
            settings_revision: 7,
            ..Default::default()
        });

        sync.bootstrap("p1").await.unwrap();
        sync.catch_up("p1").await.unwrap();

        assert_eq!(sync.settings_revision, Some(7));
    }

    /// Запись словарей проверяется по ревизии: не совпала — 409 приходит РЕЗУЛЬТАТОМ
    /// с текущим документом, а не ошибкой. Иначе клиент не отличил бы «слей и
    /// повтори» от «сеть отвалилась», и слияние не запустилось бы никогда.
    #[tokio::test]
    async fn запись_словарей_конфликтует_по_ревизии() {
        let (sync, _mock) = sync_with(MockState {
            settings_revision: 3,
            ..Default::default()
        });

        let body = serde_json::json!({
            "fileType": [{ "name": "video", "path": ["mp4"], "color": "#0a84fe", "isDefault": true }]
        });

        // Устаревшая ревизия — конфликт, документ сервера в ответе.
        let stale = sync.provider.settings_put(2, body.clone()).await.unwrap();
        assert!(stale.conflict);
        assert_eq!(stale.document.revision, 3);

        // Актуальная — запись и рост ревизии.
        let saved = sync.provider.settings_put(3, body).await.unwrap();
        assert!(!saved.conflict);
        assert_eq!(saved.document.revision, 4);
        assert_eq!(saved.document.domains["fileType"].len(), 1);

        // Чтение отдаёт то же, что записали.
        let read = sync
            .provider
            .settings_get(&["fileType".to_string()])
            .await
            .unwrap();
        assert_eq!(read.revision, 4);
        assert_eq!(read.domains["fileType"][0].name, "video");
    }

    #[tokio::test]
    async fn дельта_приносит_ревизию_и_параметры_набора() {
        let (s, mock) = sync_with(MockState {
            plugins_revision: Some("rev-sha1-1".into()),
            plugins_set: Some(crate::commands::plugin_catalog::PluginSet {
                number: 12,
                status: Some("current".into()),
                revision: None,
                builds: vec![],
            }),
            ..Default::default()
        });
        let machine = super::super::client::DeltaMachineParams {
            app_version: "0.4.0".into(),
            api_versions: vec![1, 2],
            plugin_set: Some(11),
        };
        let page = s.provider.delta("p1", 0, Some(&machine)).await.unwrap();
        assert_eq!(page.plugins_revision.as_deref(), Some("rev-sha1-1"));
        // Сообщённый установленный набор сайт видит в каждом /delta.
        assert_eq!(mock.with(|s| s.last_reported_plugin_set), Some(11));
        // Набор машина берёт отдельным запросом, только когда ревизия сменилась.
        let set = s
            .provider
            .plugins_set("0.4.0", &[1, 2], None)
            .await
            .unwrap();
        assert_eq!(set.number, 12);
        assert_eq!(mock.with(|s| s.plugins_set_calls), 1);
    }

    #[tokio::test]
    async fn без_ревизии_набор_не_спрашивается() {
        let (s, mock) = sync_with(MockState::default());
        let page = s.provider.delta("p1", 0, None).await.unwrap();
        assert!(page.plugins_revision.is_none(), "сайт без каталога молчит");
        assert!(s
            .provider
            .plugins_set("0.4.0", &[1, 2], None)
            .await
            .is_err());
        assert_eq!(mock.with(|s| s.plugins_set_calls), 1);
    }

    fn sync_with(state: MockState) -> (Sync, MockApi) {
        let mock = MockApi::new(state);
        let idx = Index::open_in_memory().unwrap();
        (Sync::new(Provider::Mock(mock.clone()), idx), mock)
    }

    fn one_project() -> ProjectsResponse {
        ProjectsResponse {
            clients: vec![RemoteClient {
                id: "c1".into(),
                display_name: "Мегафон".into(),
            }],
            users: vec![],
            projects: vec![RemoteProject {
                id: "p1".into(),
                name: "Реклама Q3".into(),
                client_id: Some("c1".into()),
                user_id: None,
                group_name: "personal".into(),
                is_active: true,
                is_paused: false,
                is_archived: false,
                archived_at: None,
                mirror_name: None,
                created_by: None,
                creator_tag: None,
                is_automation: false,
                updated_at: "2026-08-07T00:00:00.000Z".into(),
            }],
        }
    }

    #[tokio::test]
    async fn первый_catch_up_делает_полный_tree() {
        let mut trees = HashMap::new();
        trees.insert("p1".to_string(), vec![entry("f1", "IN", "a.mov")]);
        let (mut s, mock) = sync_with(MockState {
            trees,
            page_size: 2,
            ..Default::default()
        });

        let r = s.catch_up("p1").await.unwrap();
        assert!(r.rebootstrapped, "без tree_at инкремент дал бы дыру");
        assert_eq!(mock.with(|m| m.tree_calls), 1);
        assert_eq!(mock.with(|m| m.delta_calls), 0, "дельту звать было незачем");
        assert_eq!(s.index.list_dir("p1", "IN").unwrap().len(), 1);
    }

    #[tokio::test]
    async fn дельты_листаются_страницами_до_конца() {
        let mut trees = HashMap::new();
        trees.insert("p1".to_string(), vec![]);
        let mut journal = HashMap::new();
        journal.insert(
            "p1".to_string(),
            vec![
                put(1, "f1", "IN", "a.mov"),
                put(2, "f2", "IN", "b.mov"),
                put(3, "f3", "IN", "c.mov"),
                put(4, "f4", "IN", "d.mov"),
                put(5, "f5", "IN", "e.mov"),
            ],
        );
        // Bootstrap отдаст курсор = 5 (последний seq), поэтому сначала обнулим
        // журнал, сделаем bootstrap, и только потом положим события.
        let (mut s, mock) = sync_with(MockState {
            trees,
            page_size: 2,
            ..Default::default()
        });
        s.bootstrap("p1").await.unwrap();
        mock.with(|m| m.journal = journal);

        let r = s.catch_up("p1").await.unwrap();

        // 5 событий по 2 на страницу: 3 страницы с данными + 1 пустая на добивку.
        assert_eq!(r.pages, 4, "цикл обязан крутиться до пустой страницы");
        assert_eq!(r.upserted, 5);
        assert_eq!(r.cursor, 5);
        assert_eq!(s.index.list_dir("p1", "IN").unwrap().len(), 5);
    }

    /// Догон обязан рассказать, ЧТО изменилось: без этого списка дельта применялась
    /// молча и колонка продолжала показывать прежнее содержимое папки.
    ///
    /// Отдельно проверяется удаление: событие `Delete` в журнале не несёт ни имени,
    /// ни папки — координаты можно взять только из своей же строки, пока она не
    /// погашена. Возьми мы их после — сказать интерфейсу было бы нечего.
    #[tokio::test]
    async fn догон_сообщает_какие_пути_тронуты() {
        let mut trees = HashMap::new();
        trees.insert("p1".to_string(), vec![entry("f1", "IN", "a.mov")]);
        let (mut s, mock) = sync_with(MockState {
            trees,
            page_size: 10,
            ..Default::default()
        });
        s.bootstrap("p1").await.unwrap();

        let mut journal = HashMap::new();
        journal.insert(
            "p1".to_string(),
            vec![
                put(1, "f2", "Errors", "b.mov"),
                Change {
                    seq: 2,
                    op: ChangeOp::Delete,
                    key: "innohub/projects/p1/IN/a.mov".into(),
                    project_id: "p1".into(),
                    file_id: Some("f1".into()),
                    // Именно так удаление и приезжает — без логического пути.
                    name: None,
                    folder_path: None,
                    is_folder: None,
                    from: None,
                    to: None,
                    size: None,
                    etag: None,
                    content_hash: None,
                    content_type: None,
                    event_time: None,
                },
            ],
        );
        mock.with(|m| m.journal = journal);

        let r = s.catch_up("p1").await.unwrap();

        assert!(
            r.touched
                .contains(&("Errors".to_string(), "b.mov".to_string())),
            "добавленный файл обязан попасть в список: {:?}",
            r.touched
        );
        assert!(
            r.touched.contains(&("IN".to_string(), "a.mov".to_string())),
            "удалённый тоже — иначе папка IN не перечитается: {:?}",
            r.touched
        );
    }

    #[tokio::test]
    async fn truncated_переводит_на_полный_tree() {
        let mut trees = HashMap::new();
        trees.insert("p1".to_string(), vec![entry("f1", "IN", "a.mov")]);
        let (mut s, mock) = sync_with(MockState {
            trees,
            ..Default::default()
        });
        s.bootstrap("p1").await.unwrap();

        // Курсор станет «слишком старым»: журнал уехал вперёд.
        mock.with(|m| {
            m.truncate_before = 1_000;
            m.tree_calls = 0;
        });
        s.index.apply_delta("p1", &[], 1).unwrap(); // курсор = 1

        let r = s.catch_up("p1").await.unwrap();
        assert!(r.rebootstrapped);
        assert_eq!(mock.with(|m| m.tree_calls), 1, "спасает только /tree");
    }

    #[tokio::test]
    async fn неприменимая_дельта_тоже_ведёт_к_tree() {
        let mut trees = HashMap::new();
        trees.insert("p1".to_string(), vec![]);
        let (mut s, mock) = sync_with(MockState {
            trees,
            ..Default::default()
        });
        s.bootstrap("p1").await.unwrap();

        // Put без folder_path применить нельзя — локальный путь строится из него.
        let mut bad = put(1, "f1", "IN", "a.mov");
        bad.folder_path = None;
        mock.with(|m| {
            m.journal.insert("p1".to_string(), vec![bad]);
            m.tree_calls = 0;
        });

        let r = s.catch_up("p1").await.unwrap();
        assert!(r.rebootstrapped, "дыру в индексе оставлять нельзя");
        assert_eq!(mock.with(|m| m.tree_calls), 1);
    }

    #[tokio::test]
    async fn застрявший_курсор_не_вешает_цикл() {
        let mut trees = HashMap::new();
        trees.insert("p1".to_string(), vec![]);
        let (mut s, mock) = sync_with(MockState {
            trees,
            ..Default::default()
        });
        s.bootstrap("p1").await.unwrap();

        // Изображаем баг на той стороне: события есть, а курсор стоит на месте.
        mock.with(|m| {
            m.journal
                .insert("p1".to_string(), vec![put(1, "f1", "IN", "a.mov")]);
            m.freeze_cursor = true;
        });

        let err = s.catch_up("p1").await.unwrap_err();
        assert!(
            matches!(&err, StorageError::Other(m) if m.contains("курсор не продвинулся")),
            "получили: {err}"
        );
    }

    #[tokio::test]
    async fn проекты_кэшируются_локально() {
        let (mut s, _mock) = sync_with(MockState {
            projects: one_project(),
            ..Default::default()
        });

        s.refresh_projects().await.unwrap();
        assert_eq!(s.index.clients().unwrap().len(), 1);
        assert_eq!(s.index.projects(Some("c1")).unwrap().len(), 1);
    }

    #[tokio::test]
    async fn capabilities_пессимистичны_до_первого_запроса() {
        let (mut s, _mock) = sync_with(MockState {
            caps: Capabilities {
                rename: true,
                ..Default::default()
            },
            ..Default::default()
        });

        assert!(!s.caps().rename, "до запроса не умеем ничего");
        s.refresh_capabilities().await.unwrap();
        assert!(s.caps().rename);
    }

    #[tokio::test]
    async fn ошибка_одного_проекта_не_роняет_остальные() {
        let mut trees = HashMap::new();
        trees.insert("p1".to_string(), vec![entry("f1", "IN", "a.mov")]);
        let (mut s, mock) = sync_with(MockState {
            projects: one_project(),
            trees,
            ..Default::default()
        });
        s.refresh_projects().await.unwrap();

        mock.with(|m| m.fail_next = Some(StorageError::Network("обрыв".into())));
        let results = s.catch_up_all().await;
        assert_eq!(results.len(), 1);
        assert!(results[0].1.is_err());

        // Следующий проход должен пройти нормально — отказ был одноразовым.
        let results = s.catch_up_all().await;
        assert!(results[0].1.is_ok());
    }
}
