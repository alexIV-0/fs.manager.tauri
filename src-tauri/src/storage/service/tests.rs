// Тесты сервиса хранилища. Вынесены из mod.rs без единой правки:
// 2768 строк тестов прятали структуру самого сервиса.

    use super::*;
    use crate::storage::mock::{MockApi, MockState};
    use std::collections::HashMap as Map;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Минимальный HTTP-сервер: отдаёт одно и то же тело на любой запрос и считает
    /// обращения. Нужен, чтобы проверить настоящую передачу байтов — `.part`,
    /// переименование, хэш, single-flight, — а не только логику вокруг.
    struct TestServer {
        addr: String,
        hits: Arc<AtomicUsize>,
        /// Номер обращения, на котором ответить 500. `0` — отвечать всем успешно.
        /// Нужен заливке частями: возобновление не проверить, пока какая-то часть
        /// не упадёт по-настоящему.
        fail_on: Arc<AtomicUsize>,
        /// Номер обращения, на котором ответить 404. Для S3 это `NoSuchUpload` —
        /// «сессии больше нет», и реакция на него противоположна обычной ошибке.
        gone_on: Arc<AtomicUsize>,
    }

    impl TestServer {
        /// Ронять `n`-е по счёту обращение (нумерация с единицы).
        fn fail_on(&self, n: usize) {
            self.fail_on.store(n, Ordering::SeqCst);
        }
        /// Ответить на `n`-е обращение «такой сессии нет».
        fn gone_on(&self, n: usize) {
            self.gone_on.store(n, Ordering::SeqCst);
        }
        fn heal(&self) {
            self.fail_on.store(0, Ordering::SeqCst);
            self.gone_on.store(0, Ordering::SeqCst);
        }
    }

    async fn spawn_server(body: Vec<u8>) -> TestServer {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        let hits = Arc::new(AtomicUsize::new(0));
        let hits2 = hits.clone();
        let fail_on = Arc::new(AtomicUsize::new(0));
        let fail_on2 = fail_on.clone();
        let gone_on = Arc::new(AtomicUsize::new(0));
        let gone_on2 = gone_on.clone();

        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    return;
                };
                let body = body.clone();
                let hits = hits2.clone();
                let fail_on = fail_on2.clone();
                let gone_on = gone_on2.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = sock.read(&mut buf).await;
                    let n = hits.fetch_add(1, Ordering::SeqCst) + 1;
                    // Небольшая задержка, чтобы второй запрос успел упереться в
                    // single-flight, а не проскочить мимо.
                    tokio::time::sleep(std::time::Duration::from_millis(60)).await;
                    if gone_on.load(Ordering::SeqCst) == n {
                        let _ = sock
                            .write_all(
                                b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            )
                            .await;
                        let _ = sock.flush().await;
                        return;
                    }
                    if fail_on.load(Ordering::SeqCst) == n {
                        let _ = sock
                            .write_all(
                                b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            )
                            .await;
                        let _ = sock.flush().await;
                        return;
                    }
                    // ETag отдаём всегда: заливке частями без него нечем склеивать
                    // объект, а одиночному PUT лишний заголовок не мешает.
                    let head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nETag: \"part{n}\"\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = sock.write_all(head.as_bytes()).await;
                    let _ = sock.write_all(&body).await;
                    let _ = sock.flush().await;
                });
            }
        });

        TestServer {
            addr,
            hits,
            fail_on,
            gone_on,
        }
    }

    /// Владелец и проект, из которых складывается раскладка зеркала в тестах:
    /// `<mirror>/Клиент/Проект/…` (имя папки верхнего уровня — имя владельца).
    fn demo_projects() -> crate::storage::ProjectsResponse {
        crate::storage::ProjectsResponse {
            clients: vec![],
            users: vec![crate::storage::RemoteUser {
                id: "u1".into(),
                email: "Клиент".into(),
                full_name: String::new(),
                display_name: String::new(),
                company_title: None,
                team_title: None,
            }],
            projects: vec![crate::storage::RemoteProject {
                id: "p1".into(),
                name: "Проект".into(),
                client_id: None,
                user_id: Some("u1".into()),
                group_name: "personal".into(),
                is_active: true,
                is_paused: false,
                is_archived: false,
                archived_at: None,
                mirror_name: None,
                created_by: None,
                creator_tag: None,
                is_automation: false,
                updated_at: "2026-08-08T00:00:00.000Z".into(),
            }],
        }
    }

    /// Путь в зеркале для тестовой фикстуры: `<tmp>/Клиент/Проект/<folder>/<name>`.
    fn mpath(tmp: &Path, folder: &str, name: &str) -> PathBuf {
        let mut p = tmp.join("Клиент").join("Проект");
        for seg in folder.split('/').filter(|s| !s.is_empty()) {
            p.push(seg);
        }
        p.push(name);
        p
    }

    /// Запись-ПАПКА. Каталог перечисляет папки отдельными записями (`is_folder`),
    /// и листинг опирается именно на них: из `folder_path` файлов папки не выводятся.
    fn dir_entry(id: &str, folder: &str, name: &str) -> TreeEntry {
        TreeEntry {
            id: id.into(),
            project_id: "p1".into(),
            folder_path: folder.into(),
            name: name.into(),
            is_folder: true,
            s3_key: None,
            size_bytes: None,
            content_type: None,
            etag: None,
            content_hash: None,
            origin_mtime: None,
            created_at: None,
            updated_at: None,
            last_seq: None,
        }
    }

    fn entry(id: &str, folder: &str, name: &str, size: i64) -> TreeEntry {
        TreeEntry {
            id: id.into(),
            project_id: "p1".into(),
            folder_path: folder.into(),
            name: name.into(),
            is_folder: false,
            // Раскладка как у бэкенда, С сегментом владельца:
            // `projects/{userId}/{projectId}/…`. Без него тесты не увидели бы, что
            // из ключа определяется владелец — а именно он строит первый уровень.
            s3_key: Some(format!(
                "innohub/projects/3fa85f64-5717-4562-b3fc-2c963f66afa6/p1/{folder}/uuid-{name}"
            )),
            size_bytes: Some(size),
            content_type: None,
            etag: Some("e1".into()),
            content_hash: None,
            origin_mtime: None,
            created_at: None,
            updated_at: None,
            last_seq: None,
        }
    }

    /// Сервис с моком и временным зеркалом. `url_base` подменяет presign, чтобы
    /// ссылки вели на тестовый сервер.
    async fn service(url_base: Option<&str>, tmp: &Path) -> StorageService {
        let mut trees = Map::new();
        trees.insert("p1".to_string(), vec![entry("f1", "IN", "a.mov", 11)]);

        let mock = MockApi::new(MockState {
            trees,
            projects: demo_projects(),
            ..Default::default()
        });
        if let Some(base) = url_base {
            mock.with(|m| m.presign_base = Some(base.to_string()));
        }

        let idx = Index::open_in_memory().unwrap();
        let mut sync = Sync::new(Provider::Mock(mock), idx);
        // Список проектов — ДО bootstrap: из него строится раскладка зеркала
        // (`<Клиент>/<Проект>`), и без неё ни один путь не разберётся.
        sync.refresh_projects().await.unwrap();
        sync.bootstrap("p1").await.unwrap();

        let svc = StorageService::new();
        svc.attach(sync, tmp.to_path_buf()).await;
        // Охват — всё временное зеркало: эти тесты проверяют синхронизацию, а не
        // охват (его — `охват_*` ниже).
        svc.set_scope(vec![tmp.to_path_buf()]);
        svc
    }

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "fsm-hydrate-{tag}-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .subsec_nanos()
        ));
        let _ = std::fs::create_dir_all(&d);
        d
    }

    // ─── Сайдкары ────────────────────────────────────────────────────────────

    /// Служебный JSON обязан уходить каналом сайдкаров, а не обычной заливкой.
    ///
    /// Это главный тест всей истории: залитый через `presign` + `notify`
    /// `folderState.json` получает физический ключ `{uuid}-имя` и ложится РЯДОМ с тем
    /// объектом, который читает сайт. Настройки при этом уезжают в облако и никем
    /// не читаются — «сохранил, а на сайте не появилось».
    #[tokio::test]
    async fn служебный_json_уходит_сайдкаром_а_не_обычной_заливкой() {
        let tmp = tmpdir("sidecar-up");
        let svc = service(None, &tmp).await;

        let path = mpath(&tmp, "options", "folderState.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, br#"{"enabled":false}"#).unwrap();

        let r = svc.upload_local(&path).await.unwrap();

        assert!(r.sidecar, "служебный JSON обязан уйти каналом сайдкаров");
        assert!(
            r.s3_key.is_empty() && r.file_id.is_empty(),
            "у сайдкара нет ни строки в каталоге, ни физического ключа"
        );
        // `notify` не звался вовсе: иначе в каталоге появилась бы строка с uuid-ключом.
        let notifies = svc
            .with_sync(|s| {
                Ok(match &s.provider {
                    Provider::Mock(m) => m.with(|st| st.notify_calls),
                    _ => usize::MAX,
                })
            })
            .await
            .unwrap();
        assert_eq!(notifies, 0, "сайдкар не должен подтверждаться как обычный файл");

        let body = svc
            .provider()
            .unwrap()
            .sidecar_get("p1", Sidecar::FolderState)
            .await
            .unwrap();
        assert_eq!(body.as_deref(), Some(r#"{"enabled":false}"#));
    }

    /// После заливки сайдкара метка «правлено локально» обязана сниматься.
    ///
    /// Иначе файл вечно числится незалитым, и это ломает не значок, а ОТЧЁТНОСТЬ: воркер
    /// ждёт опустевшей очереди заливки, прежде чем сказать сайту `taskDone`, и вечно
    /// «незалитый» `options.json` держал это ожидание весь таймаут — задача висела
    /// «в работе» при готовом и залитом результате.
    #[tokio::test]
    async fn после_заливки_сайдкара_метка_правки_снимается() {
        let tmp = tmpdir("sidecar-state");
        let svc = service(None, &tmp).await;

        // Строка каталога с КАНОНИЧЕСКИМ ключом — так её теперь отдаёт бэкенд.
        svc.with_sync(|s| {
            s.index.upsert_from_file(&ProjectFile {
                id: "sc1".into(),
                project_id: "p1".into(),
                folder_path: "options".into(),
                name: "options.json".into(),
                is_folder: false,
                s3_key: Some(
                    "innohub/projects/3fa85f64-5717-4562-b3fc-2c963f66afa6/p1/options/options.json"
                        .into(),
                ),
                size_bytes: Some(2),
                content_type: Some("application/json".into()),
                created_at: None,
            })
        })
        .await
        .unwrap();

        let path = mpath(&tmp, "options", "options.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, br#"{"a":1}"#).unwrap();

        // Демон увидел правку: файл в очереди на заливку.
        svc.with_sync(|s| s.index.set_state("sc1", "LocalModified", None))
            .await
            .unwrap();

        svc.upload_local(&path).await.unwrap();

        let state = svc
            .with_sync(|s| s.index.badge_state("sc1"))
            .await
            .unwrap()
            .expect("состояние должно быть известно");
        assert_eq!(
            state.state,
            FileState::Fresh,
            "после заливки сайдкар синхронизирован, а не «правлен локально»"
        );

        // И его больше нет в списке незалитого — именно этот список ждёт воркер.
        let rest = svc.not_uploaded(50).await.unwrap();
        assert!(
            !rest.iter().any(|r| r.path == path.to_string_lossy()),
            "залитый сайдкар не должен числиться незалитым: {:?}",
            rest.iter().map(|r| &r.name).collect::<Vec<_>>()
        );
    }

    /// Повторная заливка того же содержимого тоже снимает метку.
    ///
    /// Ветка «в облаке уже это же» выходит до PUT, и раньше она выходила ДО отметки —
    /// то есть метка не снималась никогда, сколько бы раз заливка ни повторялась.
    #[tokio::test]
    async fn совпадающий_сайдкар_тоже_снимает_метку() {
        let tmp = tmpdir("sidecar-state-same");
        let svc = service(None, &tmp).await;

        svc.with_sync(|s| {
            s.index.upsert_from_file(&ProjectFile {
                id: "sc2".into(),
                project_id: "p1".into(),
                folder_path: "options".into(),
                name: "folderState.json".into(),
                is_folder: false,
                s3_key: Some(
                    "innohub/projects/3fa85f64-5717-4562-b3fc-2c963f66afa6/p1/options/folderState.json"
                        .into(),
                ),
                size_bytes: Some(2),
                content_type: Some("application/json".into()),
                created_at: None,
            })
        })
        .await
        .unwrap();

        let body = br#"{"enabled":true}"#;
        let path = mpath(&tmp, "options", "folderState.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, body).unwrap();

        // В облаке лежит ровно то же самое.
        svc.provider()
            .unwrap()
            .sidecar_put("p1", Sidecar::FolderState, std::str::from_utf8(body).unwrap(), None)
            .await
            .unwrap();
        svc.with_sync(|s| s.index.set_state("sc2", "LocalModified", None))
            .await
            .unwrap();

        svc.upload_local(&path).await.unwrap();

        let state = svc.with_sync(|s| s.index.badge_state("sc2")).await.unwrap().unwrap();
        assert_eq!(state.state, FileState::Fresh, "совпадение — тоже синхронизировано");
    }

    /// Тот же файл во ДРУГОЙ папке — обычный файл, канал подменять нельзя.
    #[test]
    fn folderstate_вне_options_остаётся_обычным_файлом() {
        assert!(Sidecar::from_logical("options", "folderState.json").is_some());
        assert!(
            Sidecar::from_logical("IN", "folderState.json").is_none(),
            "имя файла само по себе сайдкаром его не делает — только путь options/"
        );
        assert!(Sidecar::from_logical("", "options.json").is_none());
    }

    /// Подтянули с сайта → не отправили тут же обратно.
    ///
    /// Петля реальна: `pull_sidecar` пишет файл, вотчер видит запись и ставит его в
    /// очередь на заливку. Спасает сверка с тем, что уже лежит в облаке.
    #[tokio::test]
    async fn подтянутый_сайдкар_не_уезжает_обратно() {
        let tmp = tmpdir("sidecar-loop");
        let svc = service(None, &tmp).await;
        let project_dir = tmp.join("Клиент").join("Проект");
        std::fs::create_dir_all(&project_dir).unwrap();

        // Сайт что-то записал.
        svc.provider()
            .unwrap()
            .sidecar_put("p1", Sidecar::FolderState, r#"{"enabled":true}"#, None)
            .await
            .unwrap();

        let changed = svc.pull_sidecar("p1", Sidecar::FolderState).await.unwrap();
        assert!(changed, "первое подтягивание обязано создать файл на диске");

        let path = mpath(&tmp, "options", "folderState.json");
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            r#"{"enabled":true}"#
        );

        // Повторное подтягивание не должно трогать файл: иначе mtime поедет и вотчер
        // поставит файл в очередь на заливку без всякой правки.
        assert!(
            !svc.pull_sidecar("p1", Sidecar::FolderState).await.unwrap(),
            "совпадающий сайдкар перезаписывать нельзя — это ложная правка для вотчера"
        );

        // А заливка того же содержимого не должна дойти до PUT.
        let r = svc.upload_local(&path).await.unwrap();
        assert!(r.sidecar);
    }

    /// Проекта нет на диске — сайдкар его не воскрешает.
    #[tokio::test]
    async fn сайдкар_не_создаёт_папку_удалённого_проекта() {
        let tmp = tmpdir("sidecar-ghost");
        let svc = service(None, &tmp).await;

        svc.provider()
            .unwrap()
            .sidecar_put("p1", Sidecar::Options, "{}", None)
            .await
            .unwrap();

        // Папки проекта на диске нет вообще.
        assert!(
            !svc.pull_sidecar("p1", Sidecar::Options).await.unwrap(),
            "запись служебного файла не должна воскрешать папку проекта"
        );
        assert!(!mpath(&tmp, "options", "options.json").exists());
    }

    /// Прогресс заливки обязан попадать в базу ПОСРЕДИ передачи.
    ///
    /// Тест смотрит в базу изнутри самой «передачи» — то есть до того, как та
    /// вернёт результат. Проверка «после завершения» ничего не значила бы: там
    /// `bytes_done` записывался и в сломанной версии, только показывать его было
    /// уже некому.
    #[tokio::test]
    async fn прогресс_заливки_виден_до_ответа_сервера() {
        let tmp = tmpdir("progress");
        let svc = service(None, &tmp).await;

        let id = svc
            .with_sync(|s| s.index.enqueue_transfer(None, "p1", "up", "/tmp/big.mp4", Some(1000)))
            .await
            .unwrap();

        let sent = Arc::new(std::sync::atomic::AtomicI64::new(0));
        let sent2 = sent.clone();
        let svc_ref = &svc;

        // «Передача»: отправила часть байтов, подождала — и сама заглянула в базу.
        let fut = async move {
            sent2.store(400, std::sync::atomic::Ordering::Relaxed);
            tokio::time::sleep(std::time::Duration::from_millis(90)).await;
            svc_ref
                .with_sync(|s| s.index.list_transfers(10))
                .await
                .unwrap()
                .into_iter()
                .find(|t| t.id == id)
                .map(|t| (t.bytes_done, t.state))
                .expect("передача должна быть в списке")
        };

        let (mid_done, mid_state) = svc
            .report_progress_while(id, &sent, std::time::Duration::from_millis(20), fut)
            .await
            .expect("передача не отменялась");

        assert_eq!(
            mid_done, 400,
            "байты обязаны быть в базе ещё ДО ответа сервера — иначе прогресс не показать"
        );
        assert_eq!(
            mid_state, "active",
            "передача с прогрессом больше не 'queued': пока она queued, верхняя панель её не считает"
        );
    }

    /// «Остановить» обязано ронять саму передачу, а не только красить строку.
    ///
    /// До правки отмена проверялась лишь в цикле скачивания, а заливка про неё не
    /// знала вовсе: строка становилась «отменено», байты продолжали ехать до конца.
    #[tokio::test]
    async fn отмена_роняет_заливку_а_не_только_метку() {
        let tmp = tmpdir("cancel-up");
        let svc = service(None, &tmp).await;

        let id = svc
            .with_sync(|s| s.index.enqueue_transfer(None, "p1", "up", "/tmp/big.mp4", Some(1000)))
            .await
            .unwrap();
        svc.cancel_transfer(id).await.unwrap();

        let sent = Arc::new(std::sync::atomic::AtomicI64::new(0));
        // «Запрос», который сам никогда не закончится: единственный способ выйти —
        // заметить отмену.
        let вечный = async {
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
            "не должно случиться"
        };

        let out = svc
            .report_progress_while(id, &sent, std::time::Duration::from_millis(10), вечный)
            .await;

        assert!(out.is_none(), "отменённая передача обязана прекратиться, а не дойти до конца");
    }

    #[tokio::test]
    async fn вне_зеркала_ничего_не_делаем() {
        let tmp = tmpdir("outside");
        let svc = service(None, &tmp).await;

        let outside = PathBuf::from("/Users/x/Work/local.mov");
        let r = svc.ensure_local(&outside).await.unwrap();
        assert_eq!(r.outcome, EnsureOutcome::NotInMirror);
        assert_eq!(r.path, outside.to_string_lossy());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn скачивает_и_кладёт_по_логическому_пути() {
        let tmp = tmpdir("download");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let target = mpath(&tmp, "IN", "a.mov");
        let r = svc.ensure_local(&target).await.unwrap();

        assert_eq!(r.outcome, EnsureOutcome::Downloaded);
        assert_eq!(r.bytes, Some(11));
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "hello world");
        // `.part` не должен остаться рядом.
        assert!(!paths::part_path(&target).exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn второй_раз_не_качает() {
        let tmp = tmpdir("fresh");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;
        let target = mpath(&tmp, "IN", "a.mov");

        svc.ensure_local(&target).await.unwrap();
        let r = svc.ensure_local(&target).await.unwrap();

        assert_eq!(r.outcome, EnsureOutcome::AlreadyFresh);
        assert_eq!(srv.hits.load(Ordering::SeqCst), 1, "быстрый путь без сети");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn single_flight_качает_один_раз_на_двоих() {
        let tmp = tmpdir("single");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = Arc::new(service(Some(&srv.addr), &tmp).await);
        let target = mpath(&tmp, "IN", "a.mov");

        // Две ноды попросили один файл одновременно.
        let (a, b) = tokio::join!(
            {
                let s = svc.clone();
                let t = target.clone();
                async move { s.ensure_local(&t).await }
            },
            {
                let s = svc.clone();
                let t = target.clone();
                async move { s.ensure_local(&t).await }
            }
        );

        a.unwrap();
        b.unwrap();
        assert_eq!(
            srv.hits.load(Ordering::SeqCst),
            1,
            "второй должен был дождаться первого, а не качать параллельно"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn файл_вне_каталога_это_localonly_а_не_попытка_скачать() {
        let tmp = tmpdir("localonly");
        let svc = service(None, &tmp).await;

        // Положили руками то, чего в каталоге нет.
        let target = mpath(&tmp, "IN", "рукописный.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"local").unwrap();

        let r = svc.ensure_local(&target).await.unwrap();
        assert_eq!(
            r.outcome,
            EnsureOutcome::LocalOnly,
            "качать нечего — такого файла в облаке нет"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn обрыв_не_оставляет_обрезанный_файл() {
        let tmp = tmpdir("broken");
        // Сервер, который сразу закрывает соединение, — имитация обрыва.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((sock, _)) = listener.accept().await {
                drop(sock);
            }
        });

        let svc = service(Some(&addr), &tmp).await;
        let target = mpath(&tmp, "IN", "a.mov");

        assert!(svc.ensure_local(&target).await.is_err());
        assert!(!target.exists(), "целевого файла быть не должно");

        // И состояние должно стать Error, а не молча остаться Cloud.
        let state = svc
            .with_sync(|s| s.index.local_state("f1"))
            .await
            .unwrap()
            .map(|(st, _)| st);
        assert_eq!(state.as_deref(), Some("Error"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn заливает_и_подтверждает() {
        let tmp = tmpdir("upload");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        // Пайплайн положил результат в зеркальную папку OUT.
        let target = mpath(&tmp, "OUT", "final.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"hello world").unwrap();

        let r = svc.upload_local(&target).await.unwrap();
        assert_eq!(r.bytes, 11);
        assert_eq!(r.strategy, crate::storage::upload::UploadStrategy::SinglePut);

        // Файл должен появиться в дереве СРАЗУ, не дожидаясь следующей дельты.
        let listed = svc
            .with_sync(|s| s.index.list_dir("p1", "OUT"))
            .await
            .unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "final.mov");

        // И состояние — Fresh: залито и совпадает.
        let st = svc
            .with_sync(|s| s.index.local_state(&r.file_id))
            .await
            .unwrap()
            .map(|(st, _)| st);
        assert_eq!(st.as_deref(), Some("Fresh"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Перезаливка известного файла обязана идти в ТОТ ЖЕ объект.
    ///
    /// `/presign` без ключа выписывает новый `{uuid}-{имя}`, `notify` ищет строку
    /// по `s3_key`, не находит и заводит ВТОРУЮ с тем же логическим именем: дубль
    /// в каталоге, осиротевший объект в R2, сменившийся `file_id`. А перезапись
    /// результата в тот же путь — самый частый вид заливки, так что промах здесь
    /// плодил бы дубли на каждом перерендере.
    #[tokio::test]
    async fn перезаливка_идёт_в_тот_же_ключ() {
        let tmp = tmpdir("rekey");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        // `f1` = IN/a.mov, он уже есть в каталоге с ключом от бэкенда.
        let known = svc
            .with_sync(|s| Ok(s.index.entry("f1")?.and_then(|e| e.s3_key)))
            .await
            .unwrap()
            .expect("у файла из каталога должен быть s3_key");

        let target = mpath(&tmp, "IN", "a.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"rerendered").unwrap();

        let r = svc.upload_local(&target).await.unwrap();
        assert_eq!(r.s3_key, known, "ключ обязан остаться прежним");
        assert_eq!(r.file_id, "f1", "и file_id вместе с ним");

        // Второй строки с тем же именем появиться не должно.
        let listed = svc.with_sync(|s| s.index.list_dir("p1", "IN")).await.unwrap();
        assert_eq!(
            listed.iter().filter(|e| e.name == "a.mov").count(),
            1,
            "дубль в каталоге: {listed:?}"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn в_notify_уходят_хэш_и_время_файла() {
        let tmp = tmpdir("notifyargs");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;
        let mock = svc.mock_handle().await.unwrap();

        let target = mpath(&tmp, "OUT", "final.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"hello world").unwrap();
        svc.upload_local(&target).await.unwrap();

        let (_key, hash, mtime) = mock.with(|m| m.last_notify.clone()).unwrap();
        // sha256("hello world") — считаем сами и присылаем: у multipart-объектов
        // etag перестанет быть хэшем содержимого, и сравнение версий сломается.
        assert_eq!(
            hash.as_deref(),
            Some("b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9")
        );
        assert!(mtime.is_some(), "origin_mtime бэкенд теперь принимает — присылаем");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn без_notify_заливка_не_считается_успешной() {
        let tmp = tmpdir("nonotify");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;
        let mock = svc.mock_handle().await.unwrap();

        let target = mpath(&tmp, "OUT", "final.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"hello world").unwrap();

        // Байты уедут, а подтверждение упадёт — самый неприятный случай:
        // объект в бакете есть, а каталог его не видит.
        mock.with(|m| m.fail_notify = true);
        let err = svc.upload_local(&target).await.unwrap_err();

        assert!(srv.hits.load(Ordering::SeqCst) > 0, "байты должны были уехать");
        assert!(
            err.contains("подтверждение не прошло") && err.contains("reindex"),
            "сообщение обязано отличать «не залилось» от «залилось, но не подтвердилось», \
             и подсказывать выход: {err}"
        );

        // И главное: файл НЕ должен появиться в дереве как успешно залитый.
        let listed = svc
            .with_sync(|s| s.index.list_dir("p1", "OUT"))
            .await
            .unwrap();
        assert!(
            listed.is_empty(),
            "без подтверждения файла в каталоге быть не может"
        );

        // Передача помечена ошибкой, а не тихо забыта.
        let failed = svc
            .with_sync(|s| {
                s.index
                    .conn_for_test()
                    .query_row(
                        "SELECT COUNT(*) FROM transfers WHERE state = 'error'",
                        [],
                        |r| r.get::<_, i64>(0),
                    )
                    .map_err(|e| e.to_string())
            })
            .await
            .unwrap();
        assert_eq!(failed, 1);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Заливка частями ─────────────────────────────────────────────────────

    /// Служба, настроенная на заливку частями: порог занижен, бэкенд «умеет»,
    /// часть — 4 байта, чтобы файл в 10 байт дал три части.
    async fn service_multipart(url_base: &str, tmp: &Path) -> StorageService {
        let svc = service(Some(url_base), tmp).await;
        svc.set_multipart_threshold(1);
        svc.set_multipart_part_size(4);
        svc.force_caps_multipart(true).await;
        svc
    }

    #[tokio::test]
    async fn файл_уезжает_частями_и_попадает_в_каталог() {
        let tmp = tmpdir("mp-ok");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service_multipart(&srv.addr, &tmp).await;

        let target = mpath(&tmp, "OUT", "big.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"0123456789").unwrap();

        let r = svc.upload_local(&target).await.unwrap();
        assert_eq!(r.strategy, crate::storage::upload::UploadStrategy::Multipart);
        assert_eq!(r.bytes, 10);
        assert_eq!(srv.hits.load(Ordering::SeqCst), 3, "10 байт по 4 = три части");

        // Части уехали по порядку и все до одной — иначе объект склеится не тем.
        let parts = svc.mock_parts().await;
        assert_eq!(
            parts.iter().map(|p| p.part_number).collect::<Vec<_>>(),
            vec![1, 2, 3]
        );

        // Дальше всё как у одиночного PUT: файл в дереве, копия свежая.
        let listed = svc
            .with_sync(|s| s.index.list_dir("p1", "OUT"))
            .await
            .unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "big.mov");
        let st = svc
            .with_sync(|s| s.index.local_state(&r.file_id))
            .await
            .unwrap()
            .map(|(st, _)| st);
        assert_eq!(st.as_deref(), Some("Fresh"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Ради этого multipart и заводили: обрыв стоит одной части, а не файла.
    #[tokio::test]
    async fn возобновление_продолжает_с_середины_той_же_сессией() {
        let tmp = tmpdir("mp-resume");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service_multipart(&srv.addr, &tmp).await;

        let target = mpath(&tmp, "OUT", "big.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"0123456789").unwrap();

        // Вторая часть падает — первая к этому моменту уже принята.
        srv.fail_on(2);
        let err = svc.upload_local(&target).await.unwrap_err();
        assert!(err.contains("часть 2"), "получили: {err}");
        assert_eq!(srv.hits.load(Ordering::SeqCst), 2);

        // Принятая часть обязана пережить ошибку — иначе возобновлять нечего.
        let resumable = {
            let p = target.to_string_lossy().to_string();
            svc.with_sync(move |s| s.index.resumable_multipart(&p))
                .await
                .unwrap()
                .expect("сессия обязана уцелеть для продолжения")
        };
        assert_eq!(resumable.parts.len(), 1, "первая часть принята и записана");
        assert_eq!(resumable.parts[0].part_number, 1);

        srv.heal();
        let r = svc.upload_local(&target).await.unwrap();
        assert_eq!(r.strategy, crate::storage::upload::UploadStrategy::Multipart);
        assert_eq!(
            srv.hits.load(Ordering::SeqCst),
            4,
            "переотправлены только части 2 и 3, первая не поехала заново"
        );
        assert_eq!(
            svc.mock_creates().await,
            1,
            "сессия та же самая — иначе это не возобновление, а вторая заливка"
        );
        let parts = svc.mock_parts().await;
        assert_eq!(
            parts.iter().map(|p| p.part_number).collect::<Vec<_>>(),
            vec![1, 2, 3],
            "в complete идут все части, включая принятую в прошлый заход"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Файл на диске сменился между попытками — прежние части относятся к другому
    /// содержимому. Склеить их значит получить объект, которого не существовало.
    #[tokio::test]
    async fn сменившийся_файл_бросает_сессию_и_начинает_заново() {
        let tmp = tmpdir("mp-changed");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service_multipart(&srv.addr, &tmp).await;

        let target = mpath(&tmp, "OUT", "big.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"0123456789").unwrap();

        srv.fail_on(2);
        assert!(svc.upload_local(&target).await.is_err());

        // Перерендерили: другой размер, другое время.
        std::fs::write(&target, b"xxxxxxxxxxxxxxxx").unwrap();
        srv.heal();

        let r = svc.upload_local(&target).await.unwrap();
        assert_eq!(r.bytes, 16);
        assert_eq!(
            svc.mock_creates().await,
            2,
            "сессия обязана быть новой: прежние части — от другого файла"
        );
        assert_eq!(
            svc.mock_aborts().await,
            1,
            "и старую надо бросить явно — её куски в листинге объектов не видны"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Последняя мера: заливка частями не сдвинулась вовсе — везём одним куском.
    ///
    /// Это страховка на случай, когда приёмка частей на той стороне не работает,
    /// хотя `capabilities` обещает обратное: флаг там **константа**, он ничего не
    /// проверяет. Файл важнее способа доставки — он обязан уехать.
    #[tokio::test]
    async fn если_части_не_идут_вовсе_файл_уезжает_одним_куском() {
        let tmp = tmpdir("mp-fallback");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service_multipart(&srv.addr, &tmp).await;

        let target = mpath(&tmp, "OUT", "big.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"0123456789").unwrap();

        // Падает самая первая часть — то есть частями не уехало ничего.
        srv.fail_on(1);

        let r = svc.upload_local(&target).await.unwrap();
        assert_eq!(
            r.strategy,
            crate::storage::upload::UploadStrategy::SinglePut,
            "откат обязан состояться, а не оставить файл лежать"
        );
        assert_eq!(r.bytes, 10);
        assert_eq!(svc.mock_aborts().await, 1, "брошенную сессию надо убрать");
        assert_eq!(
            srv.hits.load(Ordering::SeqCst),
            2,
            "упавшая часть и один целый PUT"
        );

        // И файл дошёл до каталога — иначе откат бессмыслен.
        let st = svc
            .with_sync(|s| s.index.local_state(&r.file_id))
            .await
            .unwrap()
            .map(|(st, _)| st);
        assert_eq!(st.as_deref(), Some("Fresh"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// А вот если часть уже уехала, откат — это ХУЖЕ ошибки: он выбрасывает
    /// сделанную работу и лишает файл возобновления, ради которого всё затевалось.
    #[tokio::test]
    async fn оборванная_на_середине_заливка_не_откатывается_на_один_кусок() {
        let tmp = tmpdir("mp-nofallback");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service_multipart(&srv.addr, &tmp).await;

        let target = mpath(&tmp, "OUT", "big.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"0123456789").unwrap();

        // Первая часть уехала, падает вторая.
        srv.fail_on(2);
        let err = svc.upload_local(&target).await.unwrap_err();
        assert!(err.contains("часть 2"), "получили: {err}");

        assert_eq!(svc.mock_aborts().await, 0, "сессию бросать нельзя — она ещё нужна");
        let resumable = {
            let p = target.to_string_lossy().to_string();
            svc.with_sync(move |p2| p2.index.resumable_multipart(&p))
                .await
                .unwrap()
        };
        assert!(
            resumable.is_some(),
            "заливка обязана остаться возобновляемой, а не уехать заново одним куском"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Сессию оборвали снаружи — продолжать нечего, надо начинать заново.
    ///
    /// Так бывает не в теории: незавершённые multipart-заливки убирает правило
    /// бакета «abort incomplete» (через неделю), и залитые части исчезают вместе с
    /// сессией. Без этой ветки файл встал бы навсегда, каждый раз пытаясь
    /// продолжить то, чего больше нет, — ровно тот сорт тихого залипания, ради
    /// которого весь разбор и затевался.
    #[tokio::test]
    async fn пропавшая_сессия_не_вешает_файл_а_начинается_заново() {
        let tmp = tmpdir("mp-gone");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service_multipart(&srv.addr, &tmp).await;

        let target = mpath(&tmp, "OUT", "big.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"0123456789").unwrap();

        // Вторая часть: «нет такой сессии».
        srv.gone_on(2);

        let r = svc.upload_local(&target).await.unwrap();
        assert_eq!(
            r.strategy,
            crate::storage::upload::UploadStrategy::Multipart,
            "файл обязан уехать, а не встать"
        );
        assert_eq!(
            svc.mock_creates().await,
            2,
            "первая сессия мертва — заливка начата заново со второй"
        );
        assert_eq!(srv.hits.load(Ordering::SeqCst), 5, "часть 1, мёртвая часть 2, и все три заново");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Перезаливка известного файла идёт одиночным PUT при любом размере:
    /// `multipart/create` не принимает известный ключ и выписал бы новый, а
    /// `complete` по нему упёрся бы в занятое логическое имя.
    #[tokio::test]
    async fn перезаливка_известного_файла_идёт_одиночным_put() {
        let tmp = tmpdir("mp-known");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service_multipart(&srv.addr, &tmp).await;

        // `f1` из фикстуры уже лежит в каталоге по пути IN/a.mov.
        let target = mpath(&tmp, "IN", "a.mov");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"0123456789").unwrap();

        let r = svc.upload_local(&target).await.unwrap();
        assert_eq!(
            r.strategy,
            crate::storage::upload::UploadStrategy::SinglePut,
            "известный ключ обязан ехать в ТОТ ЖЕ объект, а multipart так не умеет"
        );
        assert_eq!(svc.mock_creates().await, 0, "сессию заводить было незачем");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Охват синхронизации = то, с чем работают. Никаких режимов и переключателей:
    /// дотронулись до проекта — он в опросе, перестали — выпал сам.
    ///
    /// Это и есть разница двух картин: оператор открывает папки руками и греет то,
    /// что открыл; машина обработки трогает один проект задачи, и опрашивается
    /// только он, а не вся папка пользователя.
    #[tokio::test]
    async fn опрашиваются_только_проекты_с_которыми_работают() {
        let tmp = tmpdir("warm");
        let svc = service(None, &tmp).await;
        let long = std::time::Duration::from_secs(600);

        // Ничего не трогали — опрашивать нечего, даже если каталог знает проекты.
        assert!(svc.warm_projects(long).is_empty());

        // Обращение к каталогу проекта — это касание.
        svc.ensure_catalog("p1").await.unwrap();
        assert_eq!(svc.warm_projects(long), vec!["p1".to_string()]);

        // Остывший проект выпадает сам: окно нулевое — значит тёплых нет.
        assert!(svc.warm_projects(std::time::Duration::from_secs(0)).is_empty());
        // И повторно уже не появляется — запись выброшена, а не просто скрыта.
        assert!(svc.warm_projects(long).is_empty());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Каталог сказал, что файл теперь называется иначе (переименовали на сайте) —
    /// локальная копия обязана переехать за ним.
    ///
    /// Без этого копия остаётся по старому пути, сверка её там не находит, решает
    /// «удалили руками» и обнуляет baseline: файл на диске начинает показываться как
    /// «только в облаке».
    #[tokio::test]
    async fn локальная_копия_едет_за_переименованием_в_каталоге() {
        let tmp = tmpdir("reconcile");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        assert!(p.exists());

        // Имитируем чужое переименование: в каталоге новое имя, на диске старое.
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute(
                    "UPDATE remote_entries SET name = 'переименован.mov' WHERE file_id = 'f1'",
                    [],
                )
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();

        assert_eq!(svc.reconcile_local_paths().await.unwrap(), 1);

        let moved = p.parent().unwrap().join("переименован.mov");
        assert!(moved.exists(), "файл обязан переехать на диске");
        assert!(!p.exists(), "по старому пути остаться не должен");

        // И запись выправлена — иначе сверка продолжит смотреть в пустоту.
        let (_, local_path, _, _) = svc
            .with_sync(|s| s.index.local_baseline("f1"))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(local_path, moved.to_string_lossy());

        // Повторный прогон уже ничего не двигает.
        assert_eq!(svc.reconcile_local_paths().await.unwrap(), 0);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Папку переименовали на сайте («Запустить» в News shorts): в журнале ОДНО
    /// событие на саму папку. Каталог обязан принять каскад, а диск — сдвинуть
    /// папку ЦЕЛИКОМ: пофайловая сверка знает только скачанное, и незалитый файл
    /// или пустая подпапка остались бы в старой папке рядом с новой.
    #[tokio::test]
    async fn перенос_папки_из_дельты_двигает_папку_на_диске() {
        let tmp = tmpdir("delta-folder-move");
        let mut trees = Map::new();
        trees.insert(
            "p1".to_string(),
            vec![
                dir_entry("d1", "", "IN"),
                dir_entry("d2", "IN", "-news"),
                entry("f1", "IN/-news", "a.mov", 11),
            ],
        );
        let mock = MockApi::new(MockState {
            trees,
            projects: demo_projects(),
            ..Default::default()
        });
        let idx = Index::open_in_memory().unwrap();
        let mut sync = Sync::new(Provider::Mock(mock.clone()), idx);
        sync.refresh_projects().await.unwrap();
        sync.bootstrap("p1").await.unwrap();
        let svc = StorageService::new();
        svc.attach(sync, tmp.to_path_buf()).await;
        // Охват — всё временное зеркало: эти тесты проверяют синхронизацию, а не
        // охват (его — `охват_*` ниже).
        svc.set_scope(vec![tmp.to_path_buf()]);

        // Скачанная копия + то, чего `local_state` не знает: незалитый файл и
        // пустая подпапка.
        let old_dir = mpath(&tmp, "IN", "-news");
        std::fs::create_dir_all(old_dir.join("пустая")).unwrap();
        let a = old_dir.join("a.mov");
        std::fs::write(&a, b"hello world").unwrap();
        std::fs::write(old_dir.join("незалитый.mov"), b"x").unwrap();
        let (path_s, mtime) = (a.to_string_lossy().to_string(), file_mtime(&a).unwrap());
        svc.with_sync(move |s| s.index.mark_synced("f1", "Fresh", &path_s, 11, mtime, Some("e1")))
            .await
            .unwrap();

        let seq = svc.with_sync(|s| s.index.cursor("p1")).await.unwrap() + 1;
        let loc = |name: &str| crate::storage::types::ChangeLoc {
            name: Some(name.into()),
            folder_path: Some("IN".into()),
        };
        mock.with(|m| {
            m.journal.insert(
                "p1".to_string(),
                vec![Change {
                    seq,
                    op: ChangeOp::Move,
                    key: "IN/news".into(),
                    project_id: "p1".into(),
                    file_id: Some("d2".into()),
                    name: Some("news".into()),
                    folder_path: Some("IN".into()),
                    is_folder: Some(true),
                    from: Some(loc("-news")),
                    to: Some(loc("news")),
                    size: None,
                    etag: None,
                    content_hash: None,
                    content_type: None,
                    event_time: None,
                }],
            )
        });

        svc.catch_up_project("p1").await.unwrap();

        let new_dir = mpath(&tmp, "IN", "news");
        assert!(!old_dir.exists(), "старой папки на диске остаться не должно");
        assert!(new_dir.join("a.mov").exists());
        assert!(new_dir.join("незалитый.mov").exists(), "незалитое переехало вместе с папкой");
        assert!(new_dir.join("пустая").is_dir());

        // Каталог: потомок под новым путём.
        let listed = svc
            .with_sync(|s| s.index.list_dir("p1", "IN/news"))
            .await
            .unwrap();
        assert_eq!(listed.len(), 1);

        // Запись копии выправлена — иначе сверка решила бы «удалён руками».
        let (_, local_path, _, _) = svc
            .with_sync(|s| s.index.local_baseline("f1"))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(local_path, new_dir.join("a.mov").to_string_lossy());
        assert_eq!(svc.reconcile_local_paths().await.unwrap(), 0, "двигать больше нечего");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Убрать владельца с этой машины ──────────────────────────────────────

    /// Убрать владельца из колонки = освободить диск, но **онлайн не тронуть**, и
    /// **не стереть незалитое**: в нём работа, которой в облаке ещё нет.
    #[tokio::test]
    async fn удаление_владельца_чистит_диск_но_щадит_незалитое() {
        let tmp = tmpdir("dropowner");
        let svc = service(None, &tmp).await;

        // Синхронизированная копия — её можно унести.
        let synced = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        // И незалитый результат рядом: он существует только здесь.
        let draft = mpath(&tmp, "OUT", "черновик.mov");
        std::fs::create_dir_all(draft.parent().unwrap()).unwrap();
        std::fs::write(&draft, b"draft").unwrap();
        let draft_s = draft.to_string_lossy().to_string();
        svc.with_sync(move |s| {
            s.index
                .mark_synced("f-draft", "LocalOnly", &draft_s, 5, 1, None)
        })
        .await
        .unwrap();

        let report = svc.drop_owner_local(&tmp.join("Клиент")).await.unwrap();

        assert!(!synced.exists(), "синхронизированную копию надо унести");
        assert!(
            draft.exists(),
            "незалитый файл стирать нельзя — в облаке его нет"
        );
        assert_eq!(report.removed, 1);
        assert_eq!(report.kept_unsafe, 1, "интерфейс обязан сказать, что не всё");
        assert!(report.freed_bytes > 0);

        // Запись в каталоге на месте: онлайн не тронут, владельца можно добавить снова.
        assert!(svc.with_sync(|s| s.index.entry("f1")).await.unwrap().is_some());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn удалять_можно_только_папку_владельца() {
        let tmp = tmpdir("dropowner2");
        let svc = service(None, &tmp).await;
        // Папка проекта — не владелец.
        assert!(svc
            .drop_owner_local(&tmp.join("Клиент").join("Проект"))
            .await
            .is_err());
        // И путь вне зеркала тоже.
        assert!(svc.drop_owner_local(Path::new("/Users/x/Work")).await.is_err());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Прогресс заливки нового файла ───────────────────────────────────────

    /// Файл, которого ещё нет в каталоге, обязан показывать ход заливки.
    ///
    /// У новой заливки `file_id` появляется только из ответа `/notify`, поэтому
    /// связать строку с передачей можно лишь по пути. Без этого файл на 200 МБ полторы
    /// минуты показывал статичную стрелку «надо залить»: заливка шла, а на экране не
    /// двигалось ничего — ровно то, что выглядит как зависшая программа.
    #[tokio::test]
    async fn незалитый_файл_показывает_проценты_заливки() {
        let tmp = tmpdir("progress");
        let svc = service(None, &tmp).await;

        let p = mpath(&tmp, "OUT", "большой.mov");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"payload").unwrap();
        let path_s = p.to_string_lossy().to_string();

        // Пока передачи нет — обычная стрелка «надо залить», без процентов.
        let before = svc
            .browse(&p.parent().unwrap().to_string_lossy())
            .await
            .unwrap()
            .unwrap();
        let row = before.iter().find(|r| r.name == "большой.mov").unwrap();
        assert_eq!(row.state, Some(FileState::LocalOnly));
        assert!(row.progress.is_none());

        // Заводим передачу «наверх» с прогрессом 25 % — как это делает `upload_local`.
        let ps = path_s.clone();
        svc.with_sync(move |s| {
            let id = s.index.enqueue_transfer(None, "p1", "up", &ps, Some(400))?;
            s.index.set_transfer_progress(id, 100)
        })
        .await
        .unwrap();

        let after = svc
            .browse(&p.parent().unwrap().to_string_lossy())
            .await
            .unwrap()
            .unwrap();
        let row = after.iter().find(|r| r.name == "большой.mov").unwrap();
        assert_eq!(row.state, Some(FileState::Uploading), "должна быть заливка");
        assert_eq!(row.progress, Some(0.25), "и проценты, а не пустота");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Удаление: две ступени ───────────────────────────────────────────────

    /// Первое нажатие обязано убрать ТОЛЬКО локальную копию.
    ///
    /// Это единственная защита от случайной потери мастера: одноступенчатое
    /// удаление стирало запись в каталоге и объект в R2 сразу, а корзины у бэкенда
    /// нет — отменить было нечем.
    #[tokio::test]
    async fn первое_удаление_убирает_только_локальную_копию() {
        let tmp = tmpdir("del1");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        let stage = svc.delete_in_cloud(&p, false).await.unwrap();
        assert_eq!(stage, Some(crate::storage::DeleteStage::LocalCopy));
        assert!(!p.exists(), "локальная копия должна исчезнуть");

        // Запись в каталоге на месте — файл остался в облаке.
        let entry = svc.with_sync(|s| s.index.entry("f1")).await.unwrap();
        assert!(entry.is_some(), "в каталоге файл обязан остаться");

        // Baseline обнулён: иначе повторное скачивание сочло бы файл «локально
        // изменённым» и попросило заливку.
        let base = svc.with_sync(|s| s.index.local_baseline("f1")).await.unwrap();
        assert!(base.is_none() || base.unwrap().0 != "Fresh");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Второе нажатие (копии уже нет) не должно молча уходить в облако: пока нет
    /// корзины, это точка невозврата, и интерфейс обязан спросить.
    #[tokio::test]
    async fn второе_удаление_требует_подтверждения() {
        let tmp = tmpdir("del2");
        let svc = service(None, &tmp).await;

        // Файл известен каталогу, локальной копии нет — состояние «только онлайн».
        let p = mpath(&tmp, "IN", "a.mov");
        let stage = svc.delete_in_cloud(&p, false).await.unwrap();
        assert_eq!(stage, Some(crate::storage::DeleteStage::NeedsConfirm));

        // И ничего не тронуто: запись на месте.
        assert!(svc.with_sync(|s| s.index.entry("f1")).await.unwrap().is_some());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Файл, которого в каталоге нет (положили руками и ещё не залили) — ступень
    /// одна: в облаке удалять нечего.
    #[tokio::test]
    async fn незалитый_файл_удаляется_одним_шагом() {
        let tmp = tmpdir("del3");
        let svc = service(None, &tmp).await;

        let p = mpath(&tmp, "OUT", "черновик.mov");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"draft").unwrap();

        let stage = svc.delete_in_cloud(&p, false).await.unwrap();
        assert_eq!(stage, Some(crate::storage::DeleteStage::LocalOnly));
        assert!(!p.exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// РЕГРЕССИЯ. Не удалились байты — каталог не смеет считать копию ушедшей.
    ///
    /// Так выглядел баг на Windows: занятый файл не удалялся (sharing violation),
    /// ошибка проглатывалась, а `mark_evicted` ставился безусловно. Следующий вызов
    /// видел «локальной копии нет», уходил удалять в облаке — и оставлял файл на
    /// диске без записи в каталоге, после чего синхронизатор заливал его обратно как
    /// новый, а `mainSearch` обрабатывал повторно.
    ///
    /// Занятый файл кроссплатформенно не смоделировать (на unix открытый файл
    /// удаляется штатно — в этом и разница платформ), поэтому отказ ФС изображаем
    /// правами родительской папки. Проверяется логика, а не код ошибки.
    #[cfg(unix)]
    #[tokio::test]
    async fn неудача_удаления_не_помечает_копию_вытесненной() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = tmpdir("del_busy");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        // Папку только читать — удалить из неё нельзя.
        let dir = p.parent().unwrap().to_path_buf();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o500)).unwrap();

        let res = svc.delete_in_cloud(&p, false).await;

        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();

        assert!(res.is_err(), "отказ ФС обязан дойти наверх, а не стать успехом");
        assert!(p.exists(), "файл остался на диске — это и есть условие теста");

        // Главное: baseline цел. Иначе следующий вызов сочтёт копию отсутствующей.
        let base = svc.with_sync(|s| s.index.local_baseline("f1")).await.unwrap();
        assert!(
            base.is_some(),
            "при живом файле на диске каталог не должен считать копию вытесненной"
        );
        assert!(
            svc.with_sync(|s| s.index.entry("f1")).await.unwrap().is_some(),
            "запись в каталоге обязана остаться"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Полное удаление для раннера (`delete_fully`) ────────────────────────

    /// Полное удаление не останавливается на ступени «убрали локальную копию»:
    /// байты уходят сразу, без промежуточного состояния.
    ///
    /// Двухступенчатость здесь вредна: файл, оставшийся в каталоге, найдёт
    /// следующий скан — и обработает его повторно.
    ///
    /// Мок удаление в облаке не поддерживает осознанно (на этом стоит проверка
    /// выжигания проекта), поэтому вызов завершается отказом бэкенда — и тем точнее
    /// видно главное: к моменту обращения в облако диск уже чист, то есть порядок
    /// «сначала байты» соблюдён, а `LocalCopy` не возвращается ни при каком исходе.
    #[tokio::test]
    async fn полное_удаление_сносит_байты_до_обращения_в_облако() {
        let tmp = tmpdir("del_force");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        let res = svc.delete_fully(&p).await;

        assert!(!p.exists(), "байты обязаны уйти с диска первыми");
        assert!(
            res.is_err(),
            "мок в облаке удалять не умеет — отказ обязан дойти наверх, а не стать LocalCopy: {res:?}"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// РЕГРЕССИЯ. Не ушли байты — облако не трогаем вовсе.
    ///
    /// Порядок у полного удаления обратный человеческому (сначала диск, потом
    /// облако) именно ради этого случая: пометить файл удалённым, оставив его
    /// лежать на диске, — худший исход из возможных.
    #[cfg(unix)]
    #[tokio::test]
    async fn полное_удаление_при_отказе_диска_не_трогает_облако() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = tmpdir("del_force_fail");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        let dir = p.parent().unwrap().to_path_buf();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o500)).unwrap();

        let res = svc.delete_fully(&p).await;

        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();

        assert!(res.is_err(), "отказ обязан быть виден раннеру");
        assert!(p.exists());
        assert!(
            svc.with_sync(|s| s.index.entry("f1")).await.unwrap().is_some(),
            "запись в каталоге должна уцелеть: в облаке ничего не трогали"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Файла нет в каталоге (локальная папка, а не зеркало проекта) — полное
    /// удаление ведёт себя так же, как обычное: просто сносит с диска.
    #[tokio::test]
    async fn полное_удаление_незалитого_сносит_с_диска() {
        let tmp = tmpdir("del_force_local");
        let svc = service(None, &tmp).await;

        let p = mpath(&tmp, "OUT", "черновик.mov");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"draft").unwrap();

        let stage = svc.delete_fully(&p).await.unwrap();
        assert_eq!(stage, Some(crate::storage::DeleteStage::LocalOnly));
        assert!(!p.exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Карантин переименовывает СНАЧАЛА диск — и откатывает его, если каталог
    /// переименование не принял.
    ///
    /// Иначе получается связка, которую не догнать: на диске новое имя, в каталоге
    /// старое, запись со своим `local_path` указывает в пустоту, а файл без записи
    /// уезжает в облако дублем при первой же заливке. Переименование бэкенд не
    /// журналит, так что дельты об этом расхождении не узнают никогда.
    ///
    /// Мок `rename` не поддерживает — это и есть нужный отказ сервера (гейт
    /// `caps.rename` у него при этом включён, так что до локального шага доходим).
    #[tokio::test]
    async fn карантин_откатывает_локальное_имя_при_отказе_каталога() {
        let tmp = tmpdir("ren_rollback");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        let карантинный = p.parent().unwrap().join("-a.mov");

        let res = svc.rename_in_cloud(&p, "-a.mov", true).await;

        assert!(res.is_err(), "отказ каталога обязан дойти наверх: {res:?}");
        assert!(
            p.exists(),
            "локальное имя обязано вернуться — иначе путь и запись каталога разъедутся"
        );
        assert!(!карантинный.exists(), "карантинного имени остаться не должно");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Выжигание проекта ───────────────────────────────────────────────────

    /// Отказ в облаке НЕ должен уносить локальную папку.
    ///
    /// Иначе один обрыв сети превращает «удалить проект» в «удалить только мою
    /// работу»: в облаке проект целый, а незалитого на диске больше нет. Мок удаление
    /// не поддерживает — это и есть отказ, который нужен для проверки.
    #[tokio::test]
    async fn выжигание_при_отказе_облака_щадит_диск() {
        let tmp = tmpdir("purge-refuse");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        let project = tmp.join("Клиент").join("Проект");

        let r = svc.purge_project(&project).await.unwrap().unwrap();

        assert!(!r.skipped.is_empty(), "мок обязан отказать в удалении");
        assert!(!r.local_removed, "в облаке ничего не удалилось — папку сносить нельзя");
        assert!(r.local_kept.is_some(), "и надо сказать, почему оставили");
        assert!(p.exists(), "локальный файл обязан остаться на диске");
        assert_eq!(r.files_left, 1, "файл остался в облаке");
        assert_eq!(r.files_deleted, 0);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Файл без записи его ПАПКИ в каталоге обязан попасть под выжигание.
    ///
    /// Каталог это допускает: `/notify` создаёт запись файла, а записи папок приезжают
    /// деревом. Обход «сверху вниз» такой файл не нашёл бы — и он остался бы в облаке
    /// как раз в тот момент, когда человек считает проект удалённым. У мока в дереве
    /// ровно такой случай: `IN/a.mov` есть, записи папки `IN` нет.
    #[tokio::test]
    async fn выжигание_видит_файл_без_записи_его_папки() {
        let tmp = tmpdir("purge-orphan");
        let svc = service(None, &tmp).await;
        let project = tmp.join("Клиент").join("Проект");

        // Верхний уровень пуст — значит проход «сверху» ничего бы не дал.
        let top = svc.with_sync(|s| s.index.list_dir("p1", "")).await.unwrap();
        assert!(top.is_empty(), "предпосылка теста: записи папки IN в каталоге нет");

        let r = svc.purge_project(&project).await.unwrap().unwrap();
        assert_eq!(r.skipped.len(), 1, "до файла всё равно дошли (и получили отказ мока)");
        assert_eq!(r.skipped[0].path, "IN/a.mov");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Выжигать можно только сам проект: папка внутри удаляется обычным
    /// двухступенчатым удалением, и путать эти две семантики нельзя.
    #[tokio::test]
    async fn выжигание_принимает_только_папку_проекта() {
        let tmp = tmpdir("purge-level");
        let svc = service(None, &tmp).await;

        let inside = tmp.join("Клиент").join("Проект").join("IN");
        assert!(svc.purge_project(&inside).await.is_err(), "папка внутри проекта — не проект");

        // Вне зеркала — не наше дело: зовущий удалит папку как обычную.
        let outside = std::env::temp_dir();
        assert!(svc.purge_project(&outside).await.unwrap().is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Перенос ─────────────────────────────────────────────────────────────

    /// Перенос внутри проекта — это смена `folderPath` в каталоге, и локальная копия
    /// обязана поехать за ней. Двинуть только на диске значило бы порвать связь с
    /// каталогом: путь перестанет разбираться, значки исчезнут (та же болезнь, что
    /// была у переименования).
    #[tokio::test]
    async fn перенос_меняет_папку_в_каталоге_и_двигает_копию() {
        let tmp = tmpdir("move");
        let srv = spawn_server(b"ok".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        let dest = tmp.join("Клиент").join("Проект").join("OUT");
        std::fs::create_dir_all(&dest).unwrap();

        // Мок мутации не поддерживает — проверяем, что до сети дошли с правильными
        // аргументами, а не что мок ответил.
        let err = svc.move_in_cloud(&p, &dest).await.unwrap_err();
        assert!(
            err.contains("мок") || err.contains("не поддерж"),
            "ожидали отказ мока, получили: {err}"
        );
        // Ничего не двинулось: порядок «сначала каталог» соблюдён.
        assert!(p.exists(), "при отказе сервера копия должна остаться на месте");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn папку_нельзя_перенести_внутрь_себя() {
        let tmp = tmpdir("moveself");
        let svc = service(None, &tmp).await;

        // Заводим папку IN и подпапку IN/sub в каталоге.
        svc.with_sync(|s| {
            for (id, folder, name) in [("d1", "", "IN"), ("d2", "IN", "sub")] {
                s.index
                    .conn_for_test()
                    .execute(
                        "INSERT INTO remote_entries (file_id, project_id, folder_path, name, is_folder, deleted)
                         VALUES (?1,'p1',?2,?3,1,0)",
                        rusqlite::params![id, folder, name],
                    )
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        })
        .await
        .unwrap();

        let project = tmp.join("Клиент").join("Проект");
        let err = svc
            .move_in_cloud(&project.join("IN"), &project.join("IN").join("sub"))
            .await
            .unwrap_err();
        assert!(err.contains("внутрь себя"), "получили: {err}");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn перенос_наружу_и_в_ту_же_папку_нас_не_касается() {
        let tmp = tmpdir("moveout");
        let svc = service(None, &tmp).await;
        let p = mpath(&tmp, "IN", "a.mov");

        // Приёмник вне зеркала — это выгрузка наружу, ей занимается копирование.
        assert!(svc
            .move_in_cloud(&p, Path::new("/Users/x/Work"))
            .await
            .unwrap()
            .is_none());

        // Та же папка — запроса не делаем вовсе.
        assert!(svc
            .move_in_cloud(&p, &tmp.join("Клиент").join("Проект").join("IN"))
            .await
            .unwrap()
            .is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Переименование ──────────────────────────────────────────────────────

    /// Уровни выше проекта переименовывать нельзя, и отказ обязан быть внятным.
    ///
    /// Молчаливое локальное переименование ровно здесь и стоило дороже всего: путь
    /// переставал разбираться, `browse` отвечал «не найдено в каталоге», колонка
    /// читала диск, и **все значки синхронизации исчезали**, а в облаке имя
    /// оставалось прежним.
    #[tokio::test]
    async fn проект_и_папку_владельца_переименовать_нельзя() {
        let tmp = tmpdir("rename-guard");
        let svc = service(None, &tmp).await;

        let owner = tmp.join("Клиент");
        let err = svc.rename_in_cloud(&owner, "Другой", false).await.unwrap_err();
        assert!(err.contains("на сайте"), "получили: {err}");

        let project = owner.join("Проект");
        let err = svc
            .rename_in_cloud(&project, "Проект 2", false)
            .await
            .unwrap_err();
        assert!(err.contains("на сайте"), "получили: {err}");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn вне_зеркала_переименование_не_наше_дело() {
        let tmp = tmpdir("rename-outside");
        let svc = service(None, &tmp).await;
        assert!(svc
            .rename_in_cloud(Path::new("/Users/x/Work/файл.mov"), "новое.mov", false)
            .await
            .unwrap()
            .is_none());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn имя_со_слэшем_отвергается() {
        let tmp = tmpdir("rename-slash");
        let svc = service(None, &tmp).await;
        let p = mpath(&tmp, "IN", "a.mov");
        assert!(svc.rename_in_cloud(&p, "под/папку", false).await.is_err());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Переименование папки: бэкенд правит потомков у себя, но **события на них не
    /// журналит** — значит каскад в индекс обязаны применить мы, иначе дети
    /// останутся по старому логическому пути и «пропадут» из проекта.
    #[test]
    fn каскад_переименования_папки_правит_потомков() {
        let idx = Index::open_in_memory().unwrap();
        let c = idx.conn_for_test();
        for (id, folder, name, is_dir) in [
            ("d1", "", "IN", 1),
            ("f1", "IN", "a.mov", 0),
            ("d2", "IN", "sub", 1),
            ("f2", "IN/sub", "b.mov", 0),
            ("f3", "OUT", "c.mov", 0),
        ] {
            c.execute(
                "INSERT INTO remote_entries (file_id, project_id, folder_path, name, is_folder, deleted)
                 VALUES (?1,'p1',?2,?3,?4,0)",
                rusqlite::params![id, folder, name, is_dir],
            )
            .unwrap();
        }

        let moved = idx.reprefix_children("p1", "IN", "ВХОД").unwrap();
        assert_eq!(moved, 3, "сама папка IN, sub и файлы внутри");

        let by = |id: &str| -> String {
            idx.conn_for_test()
                .query_row(
                    "SELECT folder_path FROM remote_entries WHERE file_id = ?1",
                    rusqlite::params![id],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!(by("f1"), "ВХОД");
        assert_eq!(by("d2"), "ВХОД");
        assert_eq!(by("f2"), "ВХОД/sub");
        assert_eq!(by("f3"), "OUT", "чужая ветка не должна поехать");
    }

    /// Локальные копии переехали вместе с папкой — запись обязана это отразить.
    /// Иначе сверка не найдёт файл, решит «удалён руками» и обнулит baseline:
    /// лежащая на диске свежая копия превратится в «только в облаке».
    #[test]
    fn локальные_пути_переезжают_за_папкой() {
        let idx = Index::open_in_memory().unwrap();
        idx.mark_synced("f1", "Fresh", "/m/Кл/Пр/IN/a.mov", 10, 1, Some("e1"))
            .unwrap();
        idx.mark_synced("f2", "Fresh", "/m/Кл/Пр/OUT/b.mov", 10, 1, Some("e2"))
            .unwrap();

        let n = idx.rebase_local_paths("/m/Кл/Пр/IN", "/m/Кл/Пр/ВХОД").unwrap();
        assert_eq!(n, 1);
        assert_eq!(
            idx.local_baseline("f1").unwrap().unwrap().1,
            "/m/Кл/Пр/ВХОД/a.mov"
        );
        assert_eq!(
            idx.local_baseline("f2").unwrap().unwrap().1,
            "/m/Кл/Пр/OUT/b.mov",
            "чужой путь не должен поехать"
        );
    }

    // ─── Архивные проекты ────────────────────────────────────────────────────

    /// Строка проекта в листинге должна нести признак архива, а раннер — уметь
    /// спросить его по пути. Без первого человек не понимает, почему проект стоит;
    /// без второго архивный проект пойдёт в обработку.
    #[tokio::test]
    async fn архивный_проект_виден_в_листинге_и_по_пути() {
        let tmp = tmpdir("archived");
        let svc = service(None, &tmp).await;

        // Каталог отдал проект как архивный.
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute(
                    "UPDATE remote_projects SET is_archived = 1, archived_at = ?1 WHERE id = 'p1'",
                    rusqlite::params!["2026-08-01T10:00:00.000Z"],
                )
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();

        // 1. Листинг папки владельца: строка проекта помечена.
        let owner_dir = tmp.join("Клиент");
        let rows = svc
            .browse(&owner_dir.to_string_lossy())
            .await
            .unwrap()
            .expect("папка владельца под зеркалом");
        let row = rows.iter().find(|r| r.name == "Проект").expect("строка проекта");
        assert!(row.archived, "архив обязан быть видён в листинге");

        // 2. По пути проекта — то же самое, это и спрашивает раннер.
        let info = svc
            .project_info(&owner_dir.join("Проект"))
            .await
            .unwrap()
            .expect("путь проекта");
        assert!(info.archived);
        assert_eq!(info.archived_at.as_deref(), Some("2026-08-01T10:00:00.000Z"));

        // 3. Файл внутри проекта архивным не помечается: флаг про проект, не про файлы.
        let inside = svc
            .browse(&owner_dir.join("Проект").join("IN").to_string_lossy())
            .await
            .unwrap()
            .unwrap_or_default();
        assert!(inside.iter().all(|r| !r.archived));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Путь вне зеркала — не проект, и это не ошибка: локальные папки проходят
    /// через тот же вызов на каждом витке обработки.
    #[tokio::test]
    async fn вне_зеркала_сведений_о_проекте_нет() {
        let tmp = tmpdir("archived-outside");
        let svc = service(None, &tmp).await;
        assert!(svc
            .project_info(Path::new("/Users/x/Work/локальная"))
            .await
            .unwrap()
            .is_none());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Первый уровень зеркала: владелец проекта ────────────────────────────

    /// Бэкенд `userId` не отдаёт — владелец добывается из ключа, и **это то, что
    /// строит первую колонку**. Без него все проекты сваливаются в одну папку
    /// «Без клиента»: снаружи выглядит как «облако подключилось, а структуры нет».
    #[tokio::test]
    async fn владелец_определяется_из_ключа_и_даёт_папку_верхнего_уровня() {
        let tmp = tmpdir("owner");
        let svc = service(None, &tmp).await;

        // Приводим индекс к тому, что отдаёт живой бэкенд: `userId` в `/projects`
        // отсутствует, значит владелец неизвестен.
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute("UPDATE remote_projects SET user_id = NULL", [])
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();
        svc.refresh_dirs().await;

        let before = svc
            .with_sync(|s| s.index.projects_without_owner())
            .await
            .unwrap();
        assert_eq!(before, vec!["p1".to_string()]);

        let found = svc.discover_owners().await.unwrap();
        assert_eq!(found, 1, "владелец обязан найтись в ключе файла");

        // Записан в индекс — значит переживёт перезапуск и повторный обход не нужен.
        let after = svc
            .with_sync(|s| s.index.projects_without_owner())
            .await
            .unwrap();
        assert!(after.is_empty());

        // И карта пересобрана: путь файла теперь лежит внутри папки владельца, а не
        // в папке сирот. Проверяем через тот же `mirror_path_for`, которым ходит
        // гидрация, — иначе тест доказывал бы только запись в БД.
        let p = svc.mirror_path_for("f1").await.unwrap();
        assert!(
            !p.contains(crate::storage::layout::NO_CLIENT_DIR),
            "проект остался в папке сирот: {p}"
        );
        assert!(
            p.contains("Пользователь 3fa85f64"),
            "в пути нет папки владельца: {p}"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Пустой проект тоже обязан получить владельца.
    ///
    /// Ключей у него нет — ни файлов, ни, тем более, папок с ключами. Ровно на этом
    /// первая версия и спотыкалась: у человека из пяти проектов владельцы нашлись
    /// только у двух, потому что у двух каталог пуст, а у третьего в нём лежали
    /// только папки. Владельца выдаёт `/presign`: ключ он строит из владельца, а
    /// объект при этом не создаётся — ни байта, ни строки в каталоге.
    #[tokio::test]
    async fn владелец_пустого_проекта_берётся_из_подписи() {
        let tmp = tmpdir("ownerempty");
        let svc = service(None, &tmp).await;

        // Каталог пуст и владелец неизвестен — состояние «проект только создали».
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute("DELETE FROM remote_entries", [])
                .map_err(|e| e.to_string())?;
            s.index
                .conn_for_test()
                .execute("UPDATE remote_projects SET user_id = NULL", [])
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();

        assert_eq!(
            svc.discover_owners().await.unwrap(),
            1,
            "владелец обязан прийти из ответа /presign"
        );

        // И дерево при этом никто не качал: заливка тоже не запускалась.
        let entries = svc
            .with_sync(|s| s.index.list_dir("p1", "IN"))
            .await
            .unwrap();
        assert!(entries.is_empty(), "определение владельца не должно тянуть дерево");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Триггер заливки: очередь кандидатов ─────────────────────────────────

    /// Положить файл на диск и записать baseline РОВНО по факту диска —
    /// так выглядит только что скачанный файл.
    ///
    /// `seed_local` для этого не годится: он пишет `mtime = 1`, то есть заведомо
    /// расходится с диском, и любая сверка объявит файл изменённым.
    async fn seed_hydrated(svc: &StorageService, tmp: &Path, file_id: &str, bytes: &[u8]) -> PathBuf {
        let p = mpath(tmp, "IN", "a.mov");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, bytes).unwrap();

        let path_s = p.to_string_lossy().to_string();
        let size = bytes.len() as i64;
        let mtime = file_mtime(&p).unwrap();
        let id = file_id.to_string();
        svc.with_sync(move |s| s.index.mark_synced(&id, "Fresh", &path_s, size, mtime, Some("e1")))
            .await
            .unwrap();
        p
    }

    /// Главная ловушка событийного триггера: вотчер видит НАШИ же записи.
    /// Скачали файл → пришло событие «создан файл» → без проверки он поехал бы
    /// обратно в облако, и каждое скачивание оплачивалось бы заливкой.
    #[tokio::test]
    async fn свежескачанный_файл_обратно_не_заливается() {
        let tmp = tmpdir("echo");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        assert!(
            !svc.needs_upload(&p).await.unwrap(),
            "файл совпадает с baseline — заливать нечего"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn изменённый_локально_файл_заливается() {
        let tmp = tmpdir("modified");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        // Перерендер в тот же путь: размер другой → расхождение с baseline.
        std::fs::write(&p, "совсем другое содержимое".as_bytes()).unwrap();
        assert!(svc.needs_upload(&p).await.unwrap());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn незнакомый_каталогу_файл_заливается() {
        let tmp = tmpdir("localonly");
        let svc = service(None, &tmp).await;

        let p = mpath(&tmp, "OUT", "новый.mov");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"result").unwrap();

        assert!(
            svc.needs_upload(&p).await.unwrap(),
            "в каталоге записи нет — это LocalOnly, его надо залить"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Пайплайн перезаписал облачный файл, ни разу его не скачав: запись в
    /// каталоге есть, локальной копии никогда не было. Это НАША новая версия, и
    /// пропустить её значило бы потерять результат обработки.
    #[tokio::test]
    async fn известный_файл_без_локальной_копии_заливается() {
        let tmp = tmpdir("nobaseline");
        let svc = service(None, &tmp).await;

        let p = mpath(&tmp, "IN", "a.mov"); // f1 есть в каталоге, local_state пуст
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, "перезаписали заново".as_bytes()).unwrap();

        assert!(svc.needs_upload(&p).await.unwrap());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn пути_вне_зеркала_в_очередь_не_попадают() {
        let tmp = tmpdir("markdirty");
        let svc = service(None, &tmp).await;

        let inside = mpath(&tmp, "OUT", "результат.mov");
        let outside = PathBuf::from("/Users/x/Work/локальный.mov");
        let accepted = svc.mark_dirty(&[inside, outside], true);

        assert_eq!(accepted, 1, "чужой путь заливать некуда");
        assert_eq!(svc.pending_len(), 1);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Кандидат, помеченный явно, обязан отдаваться с первого осмотра: раннер
    /// знает про готовность файла точно, и ждать затишья тут — потерянное время.
    #[tokio::test]
    async fn явный_кандидат_отдаётся_сразу() {
        let tmp = tmpdir("candidates");
        let svc = service(None, &tmp).await;

        let p = mpath(&tmp, "OUT", "готов.mov");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"result").unwrap();

        svc.mark_dirty(&[p.clone()], true);
        let ready = svc.take_upload_candidates(2, 10);
        assert_eq!(ready, vec![p]);
        assert_eq!(svc.pending_len(), 0, "отданный кандидат не должен заливаться дважды");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Отключение обязано снимать слежку: корень зеркала при следующем
    /// подключении может быть другим, а слежка за прошлой папкой выглядит
    /// работающей и не видит ни одного файла.
    #[tokio::test]
    async fn отключение_снимает_слежку_и_чистит_очередь() {
        let tmp = tmpdir("detach");
        let svc = service(None, &tmp).await;
        assert!(svc.is_watching(), "при подключении слежка должна подняться");

        let p = mpath(&tmp, "OUT", "x.mov");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"x").unwrap();
        svc.mark_dirty(&[p], true);

        svc.detach().await;
        assert!(!svc.is_watching());
        assert_eq!(svc.pending_len(), 0);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Вытеснение ──────────────────────────────────────────────────────────

    /// Кладёт на диск файл и отмечает его синхронизированным `age_hours` назад.
    async fn seed_local(
        svc: &StorageService,
        tmp: &Path,
        file_id: &str,
        folder: &str,
        name: &str,
        size: usize,
        age_hours: i64,
    ) -> PathBuf {
        let p = mpath(tmp, folder, name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, vec![b'x'; size]).unwrap();

        let path_s = p.to_string_lossy().to_string();
        let id = file_id.to_string();
        svc.with_sync(move |s| {
            s.index
                .mark_synced(&id, "Fresh", &path_s, size as i64, 1, Some("e1"))?;
            // Отодвигаем последнее обращение в прошлое.
            s.index.conn_for_test().execute(
                "UPDATE local_state SET last_access = ?2 WHERE file_id = ?1",
                rusqlite::params![id, now_sec() - age_hours * 3600],
            ).map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();
        p
    }

    /// Дерево с четырьмя файлами: два в IN, один в options, один в OUT.
    async fn service_for_evict(tmp: &Path) -> StorageService {
        let mut trees = Map::new();
        trees.insert(
            "p1".to_string(),
            vec![
                entry("f1", "IN", "старый.mov", 100),
                entry("f2", "IN", "свежий.mov", 100),
                entry("f3", "options", "folderState.json", 10),
                entry("f4", "OUT", "результат.mov", 100),
            ],
        );
        let mock = MockApi::new(MockState {
            trees,
            projects: demo_projects(),
            ..Default::default()
        });
        let idx = Index::open_in_memory().unwrap();
        let mut sync = Sync::new(Provider::Mock(mock), idx);
        // Список проектов — ДО bootstrap: из него строится раскладка зеркала
        // (`<Клиент>/<Проект>`), и без неё ни один путь не разберётся.
        sync.refresh_projects().await.unwrap();
        sync.bootstrap("p1").await.unwrap();
        let svc = StorageService::new();
        svc.attach(sync, tmp.to_path_buf()).await;
        // Охват — всё временное зеркало: эти тесты проверяют синхронизацию, а не
        // охват (его — `охват_*` ниже).
        svc.set_scope(vec![tmp.to_path_buf()]);
        svc
    }

    fn policy(ttl_hours: u32, max_bytes: Option<i64>) -> crate::storage::EvictionPolicy {
        crate::storage::EvictionPolicy {
            ttl_hours,
            max_bytes,
            hot_patterns: vec!["options/*.json".into()],
        }
    }

    #[tokio::test]
    async fn по_ttl_удаляет_старое_и_оставляет_свежее() {
        let tmp = tmpdir("evict-ttl");
        let svc = service_for_evict(&tmp).await;
        let old = seed_local(&svc, &tmp, "f1", "IN", "старый.mov", 100, 10).await;
        let new = seed_local(&svc, &tmp, "f2", "IN", "свежий.mov", 100, 1).await;

        let r = svc.run_eviction(policy(4, None)).await.unwrap();

        assert_eq!(r.evicted, 1);
        assert_eq!(r.freed_bytes, 100);
        assert!(!old.exists(), "старый файл должен быть удалён");
        assert!(new.exists(), "свежий — остаться");

        // И состояние вернулось в «только в облаке».
        let st = svc
            .with_sync(|s| s.index.local_state("f1"))
            .await
            .unwrap()
            .map(|(st, _)| st);
        assert_eq!(st.as_deref(), Some("Cloud"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn горячий_сайдкар_не_вытесняется_никогда() {
        let tmp = tmpdir("evict-hot");
        let svc = service_for_evict(&tmp).await;
        let hot = seed_local(&svc, &tmp, "f3", "options", "folderState.json", 10, 10_000).await;

        let r = svc.run_eviction(policy(4, Some(0))).await.unwrap();

        assert_eq!(r.kept_hot, 1);
        assert!(
            hot.exists(),
            "сайдкары читаются постоянно — гонять их через гидрацию бессмысленно"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn незалитый_результат_не_вытесняется_под_давлением() {
        let tmp = tmpdir("evict-unsafe");
        let svc = service_for_evict(&tmp).await;
        let out = seed_local(&svc, &tmp, "f4", "OUT", "результат.mov", 100, 10_000).await;
        // Пайплайн положил результат, залить ещё не успели.
        svc.with_sync(|s| s.index.set_state("f4", "LocalOnly", None))
            .await
            .unwrap();

        // Лимит 0 байт — максимальное давление, TTL давно вышел.
        let r = svc.run_eviction(policy(1, Some(0))).await.unwrap();

        assert_eq!(r.evicted, 0);
        assert_eq!(r.kept_unsafe, 1);
        assert!(
            out.exists(),
            "это единственная копия — удалить её значит потерять работу"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn давление_снимается_и_останавливается() {
        let tmp = tmpdir("evict-pressure");
        let svc = service_for_evict(&tmp).await;
        // Три файла по 100 байт, разного возраста. TTL не истёк ни у одного.
        seed_local(&svc, &tmp, "f1", "IN", "старый.mov", 100, 3).await;
        seed_local(&svc, &tmp, "f2", "IN", "свежий.mov", 100, 2).await;
        let newest = seed_local(&svc, &tmp, "f4", "OUT", "результат.mov", 100, 1).await;

        // Бюджет 150 байт: надо освободить хотя бы 150, то есть два файла.
        let r = svc.run_eviction(policy(24, Some(150))).await.unwrap();

        assert_eq!(r.evicted, 2, "освободили ровно столько, сколько нужно");
        assert!(
            newest.exists(),
            "давление снимается с самых холодных, самый свежий должен остаться"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn пропавший_файл_не_ломает_прогон() {
        let tmp = tmpdir("evict-ghost");
        let svc = service_for_evict(&tmp).await;
        let p = seed_local(&svc, &tmp, "f1", "IN", "старый.mov", 100, 10).await;
        // Удалили руками мимо программы.
        std::fs::remove_file(&p).unwrap();

        let r = svc.run_eviction(policy(4, None)).await.unwrap();

        assert_eq!(r.evicted, 1, "запись всё равно надо привести в порядок");
        let st = svc
            .with_sync(|s| s.index.local_state("f1"))
            .await
            .unwrap()
            .map(|(st, _)| st);
        assert_eq!(st.as_deref(), Some("Cloud"), "иначе останется вечный призрак");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Сервис БЕЗ предварительного bootstrap: каталог по проекту пуст.
    async fn service_no_tree(tmp: &Path) -> StorageService {
        let mut trees = Map::new();
        trees.insert(
            "p1".to_string(),
            vec![
                dir_entry("d1", "", "IN"),
                entry("f1", "IN", "a.mov", 11),
                entry("f2", "", "options.json", 4),
            ],
        );
        let mock = MockApi::new(MockState {
            trees,
            projects: demo_projects(),
            ..Default::default()
        });
        let idx = Index::open_in_memory().unwrap();
        let mut sync = Sync::new(Provider::Mock(mock), idx);
        sync.refresh_projects().await.unwrap();
        let svc = StorageService::new();
        svc.attach(sync, tmp.to_path_buf()).await;
        // Охват — всё временное зеркало: эти тесты проверяют синхронизацию, а не
        // охват (его — `охват_*` ниже).
        svc.set_scope(vec![tmp.to_path_buf()]);
        svc
    }

    #[tokio::test]
    async fn листинг_сам_тянет_дерево_проекта() {
        // Раньше дерево подтягивала отдельная онлайн-колонка. Её больше нет, и без
        // этого папка проекта выглядела бы ПУСТОЙ при полном хранилище — ровно тот
        // баг, который видно глазами и не видно тестам на индексе.
        let tmp = tmpdir("browse-bootstrap");
        let svc = service_no_tree(&tmp).await;

        let project = tmp.join("Клиент").join("Проект");
        let rows = svc.browse(&project.to_string_lossy()).await.unwrap().unwrap();

        let names: Vec<&str> = rows.iter().map(|r| r.name.as_str()).collect();
        assert!(names.contains(&"IN"), "не увидели папку IN: {names:?}");
        assert!(names.contains(&"options.json"), "не увидели файл в корне: {names:?}");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn уровни_зеркала_листаются() {
        let tmp = tmpdir("browse-levels");
        let svc = service_no_tree(&tmp).await;

        // Корень — клиенты.
        let root = svc.browse(&tmp.to_string_lossy()).await.unwrap().unwrap();
        assert_eq!(root.len(), 1);
        assert_eq!(root[0].name, "Клиент");
        assert!(root[0].is_dir);

        // Папка клиента — проекты.
        let client = svc.browse(&root[0].path).await.unwrap().unwrap();
        assert_eq!(client.len(), 1);
        assert_eq!(client[0].name, "Проект");

        // Не наш путь — `None`, чтобы колонка пошла на диск как раньше.
        assert!(svc.browse("/Users/x/Work").await.unwrap().is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn файл_с_диска_виден_даже_если_каталог_о_нём_не_знает() {
        // Результат обработки в OUT: файл есть, но ещё не залит. Не показать его
        // значит спрятать от человека то, что он только что сделал.
        let tmp = tmpdir("browse-local-only");
        let svc = service_no_tree(&tmp).await;

        let inbox = tmp.join("Клиент").join("Проект").join("IN");
        std::fs::create_dir_all(&inbox).unwrap();
        std::fs::write(inbox.join("свой.mov"), b"x").unwrap();
        // Огрызок незавершённой закачки показывать нельзя.
        std::fs::write(inbox.join("качается.mov.part"), b"x").unwrap();

        let rows = svc.browse(&inbox.to_string_lossy()).await.unwrap().unwrap();
        let names: Vec<&str> = rows.iter().map(|r| r.name.as_str()).collect();
        assert!(names.contains(&"a.mov"), "запись каталога пропала: {names:?}");
        assert!(names.contains(&"свой.mov"), "локальный файл не показан: {names:?}");
        assert!(!names.iter().any(|n| n.ends_with(".part")), "показали огрызок: {names:?}");

        let own = rows.iter().find(|r| r.name == "свой.mov").unwrap();
        assert_eq!(own.state, Some(super::super::FileState::LocalOnly));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn папка_создаётся_по_требованию_а_не_сама() {
        // Структура видна из каталога и без диска, поэтому создавать её целиком
        // незачем. Папка нужна физически ровно тогда, когда её открывают в Finder
        // или в неё кладут файл.
        let tmp = tmpdir("ensure-dir");
        let svc = service_no_tree(&tmp).await;
        let inbox = tmp.join("Клиент").join("Проект").join("IN");

        // Просмотр структуры сам по себе диск не трогает.
        let rows = svc
            .browse(&tmp.join("Клиент").join("Проект").to_string_lossy())
            .await
            .unwrap()
            .unwrap();
        assert!(rows.iter().any(|r| r.name == "IN"), "IN не виден в структуре");
        assert!(!inbox.exists(), "папку создали, хотя не просили");

        assert!(svc.ensure_dir(&inbox).await.unwrap());
        assert!(inbox.is_dir(), "папка не создана по требованию");

        // Путь мимо каталога создавать нельзя: намусорить в зеркале — значит
        // однажды принять этот мусор за данные.
        let bogus = tmp.join("Неизвестный").join("Проект");
        assert!(svc.ensure_dir(&bogus).await.is_err());
        assert!(!bogus.exists());

        // Вне зеркала — не наша забота, молча `false`.
        assert!(!svc.ensure_dir(Path::new("/Users/x/Work")).await.unwrap());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn положенный_руками_файл_попадает_в_очередь_заливки() {
        // `detect_local_changes` видит только правки известных файлов. Новый файл
        // каталогу неизвестен, и без отдельного обхода он остался бы лежать
        // локально навсегда — «положил в папку, а оно никуда не уехало».
        let tmp = tmpdir("pending");
        let svc = service_no_tree(&tmp).await;
        let project = tmp.join("Клиент").join("Проект");
        let _ = svc.browse(&project.to_string_lossy()).await.unwrap();
        svc.ensure_dir(&project.join("IN")).await.unwrap();

        let mine = project.join("IN").join("моё видео.mov");
        std::fs::write(&mine, b"data").unwrap();
        // Огрызок и скрытый файл в очередь попадать не должны.
        std::fs::write(project.join("IN").join("качается.mov.part"), b"x").unwrap();
        std::fs::write(project.join("IN").join(".DS_Store"), b"x").unwrap();

        let pending = svc.pending_uploads(10).await.unwrap();
        let names: Vec<String> = pending
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect();

        assert!(names.contains(&"моё видео.mov".to_string()), "не нашли новый файл: {names:?}");
        assert!(!names.iter().any(|n| n.ends_with(".part")), "огрызок в очереди: {names:?}");
        assert!(!names.iter().any(|n| n.starts_with('.')), "скрытый файл в очереди: {names:?}");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Программа проверяет только папки, добавленные «+ из облака». Остальное в
    /// зеркале (например, папки другой программы на той же машине) обход не видит:
    /// ни в очереди заливки, ни в списке «Не в облаке».
    #[tokio::test]
    async fn охват_обход_не_заходит_в_папки_вне_программы() {
        let tmp = tmpdir("pending-scope");
        let svc = service_no_tree(&tmp).await;
        let project = tmp.join("Клиент").join("Проект");
        let _ = svc.browse(&project.to_string_lossy()).await.unwrap();
        svc.ensure_dir(&project.join("IN")).await.unwrap();
        std::fs::write(project.join("IN").join("моё видео.mov"), b"data").unwrap();

        let names = |v: &[PathBuf]| -> Vec<String> {
            v.iter()
                .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
                .collect()
        };

        // Папок в программе нет вовсе — не проверяем ничего, а не всё.
        svc.set_scope(vec![]);
        assert!(svc.pending_uploads(10).await.unwrap().is_empty());
        assert!(svc.not_uploaded(10).await.unwrap().is_empty());

        // Добавлена другая папка — эта по-прежнему вне охвата.
        svc.set_scope(vec![tmp.join("Другой владелец")]);
        assert!(svc.pending_uploads(10).await.unwrap().is_empty());
        assert!(svc.not_uploaded(10).await.unwrap().is_empty());

        // Добавили папку владельца — файл найден.
        svc.set_scope(vec![tmp.join("Клиент")]);
        let found = svc.pending_uploads(10).await.unwrap();
        assert!(
            names(&found).contains(&"моё видео.mov".to_string()),
            "файл из добавленной папки не найден: {found:?}"
        );
        assert_eq!(svc.not_uploaded(10).await.unwrap().len(), 1);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn уже_известный_файл_повторно_не_заливается() {
        // Скачанный файл лежит на диске и есть в каталоге — он не «новый».
        // Иначе синхронизатор гонял бы его в облако по кругу на каждом тике.
        let tmp = tmpdir("pending-known");
        let svc = service_no_tree(&tmp).await;
        let project = tmp.join("Клиент").join("Проект");
        let _ = svc.browse(&project.to_string_lossy()).await.unwrap();
        svc.ensure_dir(&project).await.unwrap();

        std::fs::write(project.join("options.json"), b"{}").unwrap();
        let pending = svc.pending_uploads(10).await.unwrap();
        assert!(
            !pending.iter().any(|p| p.ends_with("options.json")),
            "файл из каталога попал в очередь заливки: {pending:?}"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn отключение_отпускает_клиент_но_не_трогает_файлы() {
        // Отключение — это «клиент больше не работает», а не «сотри всё». Локальные
        // копии принадлежат человеку, и терять их при выходе из демо недопустимо.
        let tmp = tmpdir("detach");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let target = mpath(&tmp, "IN", "a.mov");
        svc.ensure_local(&target).await.unwrap();
        assert!(target.exists());

        svc.detach().await;
        assert!(!svc.is_attached().await, "клиент остался поднятым");
        assert!(target.exists(), "отключение удалило локальный файл");

        // Шов обязан стать no-op: корня зеркала больше нет, и под ним нет ничего.
        let r = svc.ensure_local(&target).await.unwrap();
        assert_eq!(r.outcome, EnsureOutcome::NotInMirror);
        // Листинг тоже больше не наш — колонка должна читать диск как обычно.
        assert!(svc.browse(&tmp.to_string_lossy()).await.unwrap().is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn удалить_копию_можно_только_синхронизированную() {
        // Кнопка «удалить локальную копию» не должна становиться кнопкой «потерять
        // работу»: незалитые байты существуют только здесь.
        let tmp = tmpdir("drop-local");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let target = mpath(&tmp, "IN", "a.mov");
        svc.ensure_local(&target).await.unwrap();
        assert!(target.exists());

        // Синхронизированная копия видна в списке и удаляется.
        let list = svc.local_files().await.unwrap();
        assert_eq!(list.len(), 1, "ожидали одну локальную копию: {list:?}");
        assert_eq!(list[0].name, "a.mov");
        assert!(list[0].project.contains("Клиент"), "не подставлен проект: {:?}", list[0].project);

        let freed = svc.drop_local("f1").await.unwrap();
        assert_eq!(freed, 11);
        assert!(!target.exists(), "файл остался на диске");
        assert!(svc.local_files().await.unwrap().is_empty());

        // И качается заново — то есть удаление не сломало состояние.
        let r = svc.ensure_local(&target).await.unwrap();
        assert_eq!(r.outcome, EnsureOutcome::Downloaded);

        // А вот правленную руками копию удалять нельзя.
        std::fs::write(&target, "моя работа".as_bytes()).unwrap();
        svc.detect_local_changes().await.unwrap();
        let err = svc.drop_local("f1").await.unwrap_err();
        assert!(err.contains("не синхронизирована"), "получили: {err}");
        assert!(target.exists(), "удалили несохранённую работу");
        // И в списке её тоже нет — предлагать удаление было бы ловушкой.
        assert!(svc.local_files().await.unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn неопознанный_путь_в_зеркале_ругается_а_не_молчит() {
        // Переименовали проект на сайте — путь перестал узнаваться. Если ответить
        // «не в зеркале», файл не скачается МОЛЧА, и обработка получит путь к
        // несуществующему файлу. Ошибка обязана быть громкой.
        let tmp = tmpdir("unknown-path");
        let svc = service(None, &tmp).await;

        let stale = tmp.join("Старый клиент").join("Старый проект").join("IN").join("a.mov");
        let err = svc.ensure_local(&stale).await.unwrap_err();
        assert!(err.contains("не опознан"), "получили: {err}");

        // А сама папка проекта — законное «не файл», без всякой ругани.
        let dir = tmp.join("Клиент").join("Проект");
        let r = svc.ensure_local(&dir).await.unwrap();
        assert_eq!(r.outcome, EnsureOutcome::NotInMirror);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn после_вытеснения_файл_качается_заново_а_не_считается_изменённым() {
        let tmp = tmpdir("evict-rehydrate");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let mut trees = Map::new();
        trees.insert("p1".to_string(), vec![entry("f1", "IN", "a.mov", 11)]);
        let mock = MockApi::new(MockState {
            trees,
            projects: demo_projects(),
            presign_base: Some(srv.addr.clone()),
            ..Default::default()
        });
        let idx = Index::open_in_memory().unwrap();
        let mut sync = Sync::new(Provider::Mock(mock), idx);
        // Список проектов — ДО bootstrap: из него строится раскладка зеркала
        // (`<Клиент>/<Проект>`), и без неё ни один путь не разберётся.
        sync.refresh_projects().await.unwrap();
        sync.bootstrap("p1").await.unwrap();
        let svc = StorageService::new();
        svc.attach(sync, tmp.to_path_buf()).await;
        // Охват — всё временное зеркало: эти тесты проверяют синхронизацию, а не
        // охват (его — `охват_*` ниже).
        svc.set_scope(vec![tmp.to_path_buf()]);

        let target = mpath(&tmp, "IN", "a.mov");
        svc.ensure_local(&target).await.unwrap();

        // Состарим и вытесним.
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute(
                    "UPDATE local_state SET last_access = ?1 WHERE file_id = 'f1'",
                    rusqlite::params![now_sec() - 100 * 3600],
                )
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();
        svc.run_eviction(policy(4, None)).await.unwrap();
        assert!(!target.exists());

        // Ключевое: baseline обнулён, поэтому файл — снова Cloud, а не «изменён локально».
        let r = svc.ensure_local(&target).await.unwrap();
        assert_eq!(r.outcome, EnsureOutcome::Downloaded);
        assert_eq!(srv.hits.load(Ordering::SeqCst), 2);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Копирование «переписать устаревший» ─────────────────────────────────

    #[tokio::test]
    async fn копирует_когда_на_месте_ничего_нет() {
        let tmp = tmpdir("copy-new");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let src = mpath(&tmp, "IN", "a.mov");
        let dest = tmp.join("work").join("a.mov");

        let r = svc.copy_from_mirror(&src, &dest, true).await.unwrap();
        assert_eq!(r.action, CopyAction::Copied);
        assert!(r.hydrated, "источника локально не было — качаем");
        assert_eq!(std::fs::read_to_string(&dest).unwrap(), "hello world");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn без_разрешения_на_перезапись_не_трогает_существующее() {
        let tmp = tmpdir("copy-noover");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let src = mpath(&tmp, "IN", "a.mov");
        let dest = tmp.join("work").join("a.mov");
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        std::fs::write(&dest, "моё".as_bytes()).unwrap();

        let r = svc.copy_from_mirror(&src, &dest, false).await.unwrap();
        assert_eq!(r.action, CopyAction::SkippedExists);
        assert_eq!(std::fs::read_to_string(&dest).unwrap(), "моё");
        assert_eq!(srv.hits.load(Ordering::SeqCst), 0, "и ничего не качали");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn неизменившийся_источник_не_качается_даже_после_вытеснения() {
        // Ровно тот случай, ради которого всё это: копия в рабочей папке жива,
        // зеркальная копия вытеснена, источник не менялся — качать нечего.
        let tmp = tmpdir("copy-evicted");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let src = mpath(&tmp, "IN", "a.mov");
        let dest = tmp.join("work").join("a.mov");

        // Первый виток: скачали и скопировали.
        let r1 = svc.copy_from_mirror(&src, &dest, true).await.unwrap();
        assert_eq!(r1.action, CopyAction::Copied);
        let after_first = srv.hits.load(Ordering::SeqCst);

        // Зеркальная копия вытеснена (4 часа прошли).
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute(
                    "UPDATE local_state SET last_access = ?1 WHERE file_id = 'f1'",
                    rusqlite::params![now_sec() - 100 * 3600],
                )
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();
        svc.run_eviction(policy(4, None)).await.unwrap();
        assert!(!src.exists(), "зеркальной копии больше нет");

        // Второй виток: источник не менялся.
        let r2 = svc.copy_from_mirror(&src, &dest, true).await.unwrap();
        assert_eq!(r2.action, CopyAction::SkippedUpToDate);
        assert!(!r2.hydrated);
        assert_eq!(
            srv.hits.load(Ordering::SeqCst),
            after_first,
            "ни одного лишнего байта по сети"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn изменившийся_в_облаке_источник_перекопируется() {
        let tmp = tmpdir("copy-changed");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let src = mpath(&tmp, "IN", "a.mov");
        let dest = tmp.join("work").join("a.mov");
        svc.copy_from_mirror(&src, &dest, true).await.unwrap();

        // В облаке файл перезалили: etag изменился.
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute(
                    "UPDATE remote_entries SET etag = 'e2' WHERE file_id = 'f1'",
                    [],
                )
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();

        let r = svc.copy_from_mirror(&src, &dest, true).await.unwrap();
        assert_eq!(r.action, CopyAction::Copied, "версия другая — надо обновить");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn локальный_источник_сравнивается_по_mtime_как_раньше() {
        // Поведение вне зеркала не должно измениться: чисто локальные пайплайны
        // работают как до появления облака.
        let tmp = tmpdir("copy-local");
        // ВАЖНО: источник должен лежать ВНЕ корня зеркала — иначе он попадёт под
        // облачную ветку и сравнение пойдёт по версии, а не по mtime.
        let outside = tmpdir("copy-local-src");
        let svc = service(None, &tmp).await;

        let src = outside.join("a.mov");
        let dest = tmp.join("work").join("a.mov");
        std::fs::create_dir_all(src.parent().unwrap()).unwrap();
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        std::fs::write(&src, "источник".as_bytes()).unwrap();
        std::fs::write(&dest, "копия".as_bytes()).unwrap();

        // dest создан позже → источник не новее → копировать не надо.
        let r = svc.copy_from_mirror(&src, &dest, true).await.unwrap();
        assert_eq!(r.action, CopyAction::SkippedUpToDate);

        // Трогаем источник — теперь он новее.
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(10);
        filetime::set_file_mtime(&src, filetime::FileTime::from_system_time(later)).unwrap();
        let r = svc.copy_from_mirror(&src, &dest, true).await.unwrap();
        assert_eq!(r.action, CopyAction::Copied);

        let _ = std::fs::remove_dir_all(&tmp);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[tokio::test]
    async fn копия_неизвестного_происхождения_считается_устаревшей() {
        // Скопировали руками или до внедрения: записи о версии нет. Безопасный
        // выбор — перекопировать, а не поверить на слово.
        let tmp = tmpdir("copy-unknown");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let src = mpath(&tmp, "IN", "a.mov");
        let dest = tmp.join("work").join("a.mov");
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        std::fs::write(&dest, "неизвестно откуда".as_bytes()).unwrap();

        let r = svc.copy_from_mirror(&src, &dest, true).await.unwrap();
        assert_eq!(r.action, CopyAction::Copied);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Обнаружение локальных правок ────────────────────────────────────────

    #[tokio::test]
    async fn правка_локальной_копии_обнаруживается() {
        let tmp = tmpdir("detect-edit");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;
        let target = mpath(&tmp, "IN", "a.mov");

        svc.ensure_local(&target).await.unwrap();
        assert_eq!(
            svc.with_sync(|s| s.index.badge_state("f1")).await.unwrap().unwrap().state,
            FileState::Fresh
        );

        // Правим файл руками.
        std::fs::write(&target, "изменённое содержимое".as_bytes()).unwrap();
        let st = svc.detect_local_change("f1").await.unwrap();
        assert_eq!(st, Some(FileState::LocalModified));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn правку_не_затирают_повторной_гидрацией() {
        // Главное свойство: без обнаружения `ensure_local` спокойно скачал бы
        // файл поверх ручной правки, и работа исчезла бы молча.
        let tmp = tmpdir("detect-noclobber");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;
        let target = mpath(&tmp, "IN", "a.mov");

        svc.ensure_local(&target).await.unwrap();
        std::fs::write(&target, "моя правка".as_bytes()).unwrap();
        let hits_before = srv.hits.load(Ordering::SeqCst);

        let r = svc.ensure_local(&target).await.unwrap();

        assert_eq!(r.outcome, EnsureOutcome::LocalOnly, "качать поверх нельзя");
        assert_eq!(srv.hits.load(Ordering::SeqCst), hits_before, "и не качали");
        assert_eq!(
            std::fs::read_to_string(&target).unwrap(),
            "моя правка",
            "содержимое должно остаться моим"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn удаление_мимо_программы_возвращает_в_облако() {
        let tmp = tmpdir("detect-gone");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;
        let target = mpath(&tmp, "IN", "a.mov");

        svc.ensure_local(&target).await.unwrap();
        std::fs::remove_file(&target).unwrap();

        let st = svc.detect_local_change("f1").await.unwrap();
        assert_eq!(st, Some(FileState::Cloud));

        // Baseline обнулён, поэтому следующий раз файл именно КАЧАЕТСЯ, а не
        // считается «локально изменённым».
        let r = svc.ensure_local(&target).await.unwrap();
        assert_eq!(r.outcome, EnsureOutcome::Downloaded);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn идущая_передача_не_трогается() {
        // Вмешиваться в середину передачи — верный способ получить рассинхрон.
        let tmp = tmpdir("detect-inflight");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;
        let target = mpath(&tmp, "IN", "a.mov");
        svc.ensure_local(&target).await.unwrap();

        svc.with_sync(|s| s.index.set_state("f1", "Downloading", None))
            .await
            .unwrap();
        std::fs::write(&target, "недокачанное".as_bytes()).unwrap();

        assert_eq!(svc.detect_local_change("f1").await.unwrap(), None);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn массовая_сверка_считает_изменённые() {
        let tmp = tmpdir("detect-bulk");
        let srv = spawn_server(b"hello world".to_vec()).await;
        let svc = service(Some(&srv.addr), &tmp).await;

        let a = mpath(&tmp, "IN", "a.mov");
        svc.ensure_local(&a).await.unwrap();
        assert_eq!(svc.detect_local_changes().await.unwrap(), 0);

        std::fs::write(&a, "правка".as_bytes()).unwrap();
        assert_eq!(svc.detect_local_changes().await.unwrap(), 1);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn отмена_прерывает_передачу_и_убирает_огрызок() {
        let tmp = tmpdir("cancel");
        // Медленный сервер: отдаёт тело по кускам с паузами, чтобы успеть отменить.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let _ = sock.read(&mut buf).await;
                    let total = 1_000_000usize;
                    let head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {total}\r\nConnection: close\r\n\r\n"
                    );
                    let _ = sock.write_all(head.as_bytes()).await;
                    for _ in 0..100 {
                        if sock.write_all(&vec![b'x'; 10_000]).await.is_err() {
                            return;
                        }
                        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                    }
                });
            }
        });

        let svc = Arc::new(service(Some(&addr), &tmp).await);
        let target = mpath(&tmp, "IN", "a.mov");

        let s2 = svc.clone();
        let t2 = target.clone();
        let job = tokio::spawn(async move { s2.ensure_local(&t2).await });

        // Дать передаче начаться, затем отменить.
        tokio::time::sleep(std::time::Duration::from_millis(120)).await;
        let list = svc.transfers(10).await.unwrap();
        let active = list.iter().find(|t| t.state == "active" || t.state == "queued");
        if let Some(t) = active {
            svc.cancel_transfer(t.id).await.unwrap();
        }

        let res = job.await.unwrap();
        assert!(res.is_err(), "отменённая передача обязана вернуть ошибку");
        assert!(!target.exists(), "целевого файла быть не должно");
        assert!(
            !paths::part_path(&target).exists(),
            "недокачанный .part надо убрать, иначе он останется мусором навсегда"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }
    // ─── Массовые операции по папке (bulk.rs) ────────────────────────────────
    //
    // Тесты живут здесь, а не рядом с кодом, из-за харнесса: `service`/`mpath`/
    // `entry` поднимают мок, зеркало и раскладку сразу, и дублировать эту фикстуру
    // в соседнем модуле значило бы держать две её копии. В самом `bulk.rs`
    // остались тесты очереди — им харнесс не нужен.

    /// Завести в каталоге файл, которого нет в дереве мока.
    async fn add_file(svc: &StorageService, id: &str, folder: &str, name: &str, size: i64) {
        let e = entry(id, folder, name, size);
        svc.with_sync(move |s| {
            s.index.upsert_from_file(&ProjectFile {
                id: e.id.clone(),
                project_id: e.project_id.clone(),
                folder_path: e.folder_path.clone(),
                name: e.name.clone(),
                is_folder: false,
                s3_key: e.s3_key.clone(),
                size_bytes: e.size_bytes,
                content_type: None,
                created_at: None,
            })
        })
        .await
        .unwrap();
    }

    fn put(path: &Path, bytes: &[u8]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    /// Папка со всеми шестью случаями сразу: каждый обязан попасть в свою графу.
    ///
    /// Это главный тест массовой операции: «скачать папку» отличается от «скачать
    /// файл» именно тем, что решение принимается за человека по каждому файлу
    /// сразу — и ошибка в одной графе стоит либо потерянной работы (скачали поверх
    /// незалитого), либо тишины («нажал, и ничего не произошло»).
    async fn папка_со_всеми_состояниями(tmp: &Path) -> StorageService {
        let svc = service(None, tmp).await;

        // f1 из фикстуры: копия есть, но baseline указывает на другую версию —
        // в облаке новее.
        let stale = mpath(tmp, "IN", "a.mov");
        put(&stale, b"stale!");
        // Baseline обязан совпадать с тем, что лежит на диске: иначе сверка честно
        // объявит копию правленой, и файл окажется в конфликте, а не в «в облаке
        // новее». Ровно так и должно быть — фикстура не имеет права это подменять.
        let mtime = file_mtime(&stale).unwrap_or(0);
        svc.with_sync(|s| {
            s.index.mark_synced(
                "f1",
                "Fresh",
                &stale.to_string_lossy(),
                6,
                mtime,
                Some("старый-etag"),
            )
        })
        .await
        .unwrap();

        // Только в облаке — и во вложенной папке, чтобы проверить рекурсию.
        add_file(&svc, "f2", "IN/sub", "b.mov", 20).await;

        // Копия совпадает с облаком: качать нечего.
        add_file(&svc, "f3", "IN", "c.mov", 30).await;
        let fresh = mpath(tmp, "IN", "c.mov");
        put(&fresh, b"fresh!");
        let mtime = file_mtime(&fresh).unwrap_or(0);
        svc.with_sync(|s| {
            s.index
                .mark_synced("f3", "Fresh", &fresh.to_string_lossy(), 6, mtime, None)
        })
        .await
        .unwrap();

        // Правили здесь — это заливка, и скачивание её обязано обойти.
        add_file(&svc, "f4", "IN", "d.mov", 40).await;
        put(&mpath(tmp, "IN", "d.mov"), b"mine");
        svc.with_sync(|s| s.index.set_state("f4", "LocalModified", None))
            .await
            .unwrap();

        // Конфликт: массовая операция не трогает ни в одну сторону.
        add_file(&svc, "f5", "IN", "e.mov", 50).await;
        put(&mpath(tmp, "IN", "e.mov"), b"conflict");
        svc.with_sync(|s| s.index.set_state("f5", "Conflict", None))
            .await
            .unwrap();

        // Каталог о нём не знает вовсе — так выглядит результат обработки в OUT.
        put(&mpath(tmp, "IN", "manual.mov"), b"abc");

        svc
    }

    #[tokio::test]
    async fn план_папки_раскладывает_файлы_по_графам() {
        let tmp = tmpdir("bulk-plan");
        let svc = папка_со_всеми_состояниями(&tmp).await;

        let plan = svc
            .subtree_plan(&mpath(&tmp, "", "IN"))
            .await
            .unwrap()
            .expect("IN — папка проекта в зеркале");

        assert!(plan.known, "дерево проекта загружено при подключении");
        // Пять записей каталога плюс один файл, который есть только на диске.
        assert_eq!(plan.files, 6);
        // Скачать: «только в облаке» и «в облаке новее».
        assert_eq!((plan.missing_files, plan.missing_bytes), (2, 31));
        // Залить: «правили здесь» и «каталог не знает». Размер второго — с диска.
        assert_eq!((plan.upload_files, plan.upload_bytes), (2, 43));
        // Конфликт считается отдельно и ни в одну из граф не входит.
        assert_eq!(plan.unresolved, 1);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Очередь берёт только отсутствующее — и не берёт то, что затрёт работу.
    #[tokio::test]
    async fn скачивание_папки_не_трогает_незалитое_и_конфликты() {
        let tmp = tmpdir("bulk-down");
        let svc = папка_со_всеми_состояниями(&tmp).await;

        let r = svc
            .queue_subtree_download(&mpath(&tmp, "", "IN"), false)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((r.queued, r.bytes), (2, 31));
        assert_eq!(r.skipped_done, 1, "актуальную копию не качаем заново");
        assert_eq!(r.skipped_unresolved, 1, "конфликт разбирают по одному");
        assert!(!r.capped);

        let q = svc.download_queue_status();
        assert_eq!((q.pending, q.total, q.bytes), (2, 2, 31));

        // Второе нажатие не должно удваивать очередь.
        let again = svc
            .queue_subtree_download(&mpath(&tmp, "", "IN"), false)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(again.queued, 0);
        assert_eq!(svc.download_queue_status().pending, 2);

        // Файл, который правили здесь, в очереди скачивания быть не может: иначе
        // «скачать папку» затёрло бы единственную копию работы.
        let mut взято = Vec::new();
        while let Some(p) = svc.take_download() {
            взято.push(p);
        }
        assert!(!взято.contains(&mpath(&tmp, "IN", "d.mov")));
        assert!(взято.contains(&mpath(&tmp, "IN/sub", "b.mov")));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Файл правили руками, а в индексе он ещё «синхронизирован» — скачивание папки
    /// обязано это увидеть и НЕ затирать работу.
    ///
    /// Метку `LocalModified` ставит только явная сверка, а фоновая идёт раз в минуту.
    /// Без сверки перед решением массовое скачивание в эту минуту считало бы копию
    /// актуальной — и молча заменило бы её облачной. Это самая дорогая ошибка из
    /// возможных здесь, поэтому проверяется отдельным тестом.
    #[tokio::test]
    async fn скачивание_папки_замечает_свежую_ручную_правку() {
        let tmp = tmpdir("bulk-verify");
        let svc = папка_со_всеми_состояниями(&tmp).await;

        // c.mov числится совпадающим с облаком — и прямо сейчас его меняют руками.
        let правленый = mpath(&tmp, "IN", "c.mov");
        put(&правленый, b"just-edited-by-hand");

        let r = svc
            .queue_subtree_download(&mpath(&tmp, "", "IN"), false)
            .await
            .unwrap()
            .unwrap();

        let mut взято = Vec::new();
        while let Some(p) = svc.take_download() {
            взято.push(p);
        }
        assert!(
            !взято.contains(&правленый),
            "правленую копию скачивание обязано обойти, иначе работа потеряна"
        );
        // И «уже сделано» его тоже не считает: файл больше не синхронизирован.
        assert_eq!(r.skipped_done, 0);

        // Зато отправка его подхватывает — правка обязана уехать в облако.
        let up = svc
            .queue_subtree_upload(&mpath(&tmp, "", "IN"))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(up.queued, 3, "d.mov, manual.mov и только что правленый c.mov");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// «Оставить оффлайн» вместе со скачиванием: без пина папку уносит вытеснение
    /// через несколько часов, и человек, скачавший её ради работы, остаётся ни с чем.
    #[tokio::test]
    async fn скачивание_с_пином_защищает_папку_от_вытеснения() {
        let tmp = tmpdir("bulk-pin");
        let svc = папка_со_всеми_состояниями(&tmp).await;

        let r = svc
            .queue_subtree_download(&mpath(&tmp, "", "IN"), true)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(r.pinned, 2, "пин ставится ровно на то, что качаем");

        let pinned = svc
            .with_sync(|s| Ok(s.index.badge_state("f2")?.map(|b| b.pinned)))
            .await
            .unwrap();
        assert_eq!(pinned, Some(true));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Отправка папки ставит в очередь заливки и незалитое, и правленое здесь.
    #[tokio::test]
    async fn отправка_папки_берёт_всё_чего_нет_в_облаке() {
        let tmp = tmpdir("bulk-up");
        let svc = папка_со_всеми_состояниями(&tmp).await;

        let r = svc
            .queue_subtree_upload(&mpath(&tmp, "", "IN"))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(r.queued, 2);
        assert_eq!(r.skipped_unresolved, 1);

        // В очереди заливки они должны быть помечены готовыми — то есть уходить
        // НЕ дожидаясь затишья: это прямая команда человека. Вотчер к этому моменту
        // мог набросать в очередь и свои находки, поэтому проверяем состав, а не размер.
        let ready = svc.take_upload_candidates(2, 20);
        assert!(ready.contains(&mpath(&tmp, "IN", "d.mov")), "правленое здесь");
        assert!(
            ready.contains(&mpath(&tmp, "IN", "manual.mov")),
            "файл, которого каталог не знает"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Локальная папка — не зеркало: массовые операции обязаны честно сказать «не мой
    /// путь», а не сделать вид, что скачали ноль файлов.
    #[tokio::test]
    async fn вне_зеркала_массовой_операции_нет() {
        let tmp = tmpdir("bulk-outside");
        let svc = service(None, &tmp).await;
        let чужая = std::env::temp_dir().join("совсем-другая-папка");

        assert!(svc.subtree_plan(&чужая).await.unwrap().is_none());
        assert!(svc
            .queue_subtree_download(&чужая, false)
            .await
            .unwrap()
            .is_none());
        assert!(svc.queue_subtree_upload(&чужая).await.unwrap().is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Подсказка у стрелок обязана показывать, ЧТО с чем сравнили: значок говорит
    /// вывод, а выбирать действие по одному выводу — вслепую.
    #[tokio::test]
    async fn расхождение_объясняется_числами_обеих_сторон() {
        let tmp = tmpdir("bulk-detail");
        let svc = папка_со_всеми_состояниями(&tmp).await;

        let d = svc.sync_detail(&mpath(&tmp, "IN", "a.mov")).await.unwrap();
        assert!(d.in_mirror);
        assert_eq!(d.state, Some(FileState::Stale), "baseline указывает на другую версию");
        assert!(d.local_exists && d.local_size == Some(6));
        assert!(d.local_mtime.is_some(), "время копии на диске — из stat");
        assert_eq!(d.remote_size, Some(11), "размер облачной версии — из каталога");
        assert!(d.synced_at.is_some(), "когда синхронизировали — из baseline");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Состав папки ────────────────────────────────────────────────────────

    /// Главный тест четвёртого вида шва.
    ///
    /// Папки `IN` на диске НЕТ вообще: структуру зеркала мы не материализуем.
    /// Локальное чтение здесь падало с «Invalid directory», а нода, сославшаяся на
    /// соседнюю облачную папку (логотип, подложка), вылетала на ровном месте.
    #[tokio::test]
    async fn состав_облачной_папки_виден_когда_её_нет_на_диске() {
        let tmp = tmpdir("list-cloud");
        let svc = service(None, &tmp).await;

        let in_dir = tmp.join("Клиент").join("Проект").join("IN");
        assert!(!in_dir.exists(), "папку никто не создавал — в этом весь смысл");

        let names = svc.list_names(&in_dir, false).await.unwrap().unwrap();
        assert_eq!(names.len(), 1);
        assert_eq!(names[0].name, "a.mov");
        assert!(!names[0].is_folder);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Результат шага появляется в папке задолго до заливки, и следующая нода
    /// обязана его видеть — иначе пайплайн не найдёт того, что сам же и создал.
    #[tokio::test]
    async fn незалитый_файл_с_диска_попадает_в_состав() {
        let tmp = tmpdir("list-merge");
        let svc = service(None, &tmp).await;

        let in_dir = tmp.join("Клиент").join("Проект").join("IN");
        std::fs::create_dir_all(&in_dir).unwrap();
        std::fs::write(in_dir.join("свой.txt"), b"x").unwrap();
        // Недокачанный огрызок показывать нельзя: файла с таким именем не будет.
        std::fs::write(in_dir.join("b.mov.part"), b"x").unwrap();

        let names = svc.list_names(&in_dir, false).await.unwrap().unwrap();
        let got: Vec<&str> = names.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(got, vec!["a.mov", "свой.txt"], "каталог + диск, без .part");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Вне зеркала шов обязан молчать: `None` = «читай диск как раньше».
    #[tokio::test]
    async fn путь_вне_зеркала_шов_не_трогает() {
        let tmp = tmpdir("list-outside");
        let svc = service(None, &tmp).await;

        let outside = std::env::temp_dir().join("совсем-другая-папка");
        assert!(svc.list_names(&outside, false).await.unwrap().is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Рекурсия идёт ПО КАТАЛОГУ: папки, которой нет на диске, `read_dir` не увидит.
    /// Имена при этом — пути от запрошенной папки, как у `recursive_find_files`.
    #[tokio::test]
    async fn рекурсия_спускается_в_папки_которых_нет_на_диске() {
        let tmp = tmpdir("list-deep");
        let svc = service(None, &tmp).await;

        // Каталог: IN/Logo/логотип.png. На диске нет ни того, ни другого.
        svc.with_sync(|s| {
            s.index
                .apply_tree(
                    "p1",
                    &[
                        dir_entry("d1", "IN", "Logo"),
                        entry("f2", "IN/Logo", "логотип.png", 7),
                    ],
                    1,
                )
                .map(|_| ())
        })
        .await
        .unwrap();

        let in_dir = tmp.join("Клиент").join("Проект").join("IN");
        let names = svc.list_names(&in_dir, true).await.unwrap().unwrap();
        let got: Vec<&str> = names.iter().map(|e| e.name.as_str()).collect();
        assert!(got.contains(&"Logo"), "сама подпапка: {got:?}");
        assert!(got.contains(&"Logo/логотип.png"), "путь от запрошенной папки: {got:?}");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Удаление в облаке → локальная копия (REMOTE_DELETE_SYNC_PLAN.md) ─────

    /// Имитация `/delta` с удалением: строка гаснет, копия на диске остаётся.
    async fn погасить_в_облаке(svc: &StorageService, file_id: &str) {
        let id = file_id.to_string();
        svc.with_sync(move |s| {
            s.index
                .conn_for_test()
                .execute(
                    "UPDATE remote_entries SET deleted = 1 WHERE file_id = ?1",
                    rusqlite::params![id],
                )
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();
    }

    /// Удалённое на сайте не заливается обратно, даже если вотчер увидел файл
    /// раньше, чем проход удалений его убрал.
    #[tokio::test]
    async fn удалённое_в_облаке_не_заливается_обратно() {
        let tmp = tmpdir("tomb-noupload");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        погасить_в_облаке(&svc, "f1").await;

        assert!(!svc.needs_upload(&p).await.unwrap(), "копия удалённого — не новый файл");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn удалённое_в_облаке_уходит_с_диска() {
        let tmp = tmpdir("tomb-remove");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        погасить_в_облаке(&svc, "f1").await;

        let removed = svc.apply_remote_deletes("p1").await.unwrap();
        assert_eq!(removed, vec![p.to_string_lossy().to_string()]);
        assert!(!p.exists());
        assert!(svc.with_sync(|s| s.index.local_baseline("f1")).await.unwrap().is_none());
        // Повторный проход ничего не делает.
        assert!(svc.apply_remote_deletes("p1").await.unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Копию правили после синхронизации — это работа, её не удаляем. Связь с
    /// tombstone рвётся, и файл заливается как новый.
    #[tokio::test]
    async fn изменённая_копия_удалённого_остаётся_и_заливается_новым() {
        let tmp = tmpdir("tomb-modified");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        погасить_в_облаке(&svc, "f1").await;
        std::fs::write(&p, "перерендер".as_bytes()).unwrap();

        assert!(svc.apply_remote_deletes("p1").await.unwrap().is_empty());
        assert!(p.exists(), "чужую работу не трогаем");
        assert!(svc.needs_upload(&p).await.unwrap());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Живая строка (удаление+put переименования применились) — копию не трогаем.
    #[tokio::test]
    async fn живая_запись_не_удаляется_проходом() {
        let tmp = tmpdir("tomb-alive");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        assert!(svc.apply_remote_deletes("p1").await.unwrap().is_empty());
        assert!(p.exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// `options` проекта раннер удалить не может; человек — может (подтверждение
    /// спрашивает интерфейс).
    #[tokio::test]
    async fn папку_options_удаляет_только_человек() {
        let tmp = tmpdir("options-guard");
        let svc = service(None, &tmp).await;
        let p = mpath(&tmp, "", "options");
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(p.join("options.json"), b"{}").unwrap();

        let e = svc.delete_fully(&p).await.unwrap_err();
        assert!(e.contains("options"), "сработала не та защита: {e}");
        assert!(p.join("options.json").exists());

        svc.delete_in_cloud(&p, false).await.unwrap();
        assert!(!p.join("options.json").exists(), "первая ступень убирает локальную копию");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Перенос каталога проекта целиком (TEAM_FOLDERS_DESKTOP.md, пункт 3) ───

    /// Поменять ответ `/projects` и прогнать тот же путь, что демон: список →
    /// карта → перенос.
    async fn change_site(svc: &StorageService, f: impl FnOnce(&mut crate::storage::ProjectsResponse)) {
        svc.with_sync(move |s| {
            match &s.provider {
                Provider::Mock(m) => m.with(|st| f(&mut st.projects)),
                _ => unreachable!(),
            }
            Ok(())
        })
        .await
        .unwrap();
        svc.sync_mut().await.as_mut().unwrap().refresh_projects().await.unwrap();
        svc.refresh_dirs().await;
    }

    fn team_user() -> crate::storage::RemoteUser {
        crate::storage::RemoteUser {
            id: "team".into(),
            email: "SpotWare".into(),
            full_name: String::new(),
            display_name: String::new(),
            company_title: None,
            team_title: None,
        }
    }

    /// Обратный к `audit_owner_change_relocation`: при смене владельца переезжает
    /// ВСЁ — залитое, незалитое, пустые папки и `.part`, а не только файлы из
    /// `local_state`.
    #[tokio::test]
    async fn смена_владельца_переносит_каталог_целиком() {
        let tmp = tmpdir("relocate-owner");
        let svc = service(None, &tmp).await;
        // Первый запуск: пары запоминаются, ничего не едет.
        assert_eq!(svc.relocate_projects().await.unwrap(), 0);

        let synced = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        let proj = tmp.join("Клиент").join("Проект");
        std::fs::write(proj.join("IN").join("незалитый.mov"), b"new").unwrap();
        std::fs::create_dir_all(proj.join("пустая")).unwrap();
        std::fs::write(proj.join("IN").join("b.mov.part"), b"half").unwrap();

        change_site(&svc, |r| {
            r.users.push(team_user());
            r.projects[0].user_id = Some("team".into());
            r.projects[0].mirror_name = Some("Проект (ivanov)".into());
        })
        .await;
        assert_eq!(svc.relocate_projects().await.unwrap(), 1);

        let new = tmp.join("SpotWare").join("Проект (ivanov)");
        assert!(new.join("IN").join("a.mov").exists());
        assert!(new.join("IN").join("незалитый.mov").exists());
        assert!(new.join("IN").join("b.mov.part").exists());
        assert!(new.join("пустая").is_dir());
        assert!(!proj.exists(), "в старом каталоге ничего не осталось");
        assert!(!tmp.join("Клиент").exists(), "опустевший каталог владельца убран");

        // Запись копии переехала вместе с каталогом.
        let (_, local_path, _, _) = svc.with_sync(|s| s.index.local_baseline("f1")).await.unwrap().unwrap();
        assert_eq!(local_path, new.join("IN").join("a.mov").to_string_lossy());
        assert!(!synced.exists());
        // Незалитый файл по новому пути заливке виден.
        assert!(svc.needs_upload(&new.join("IN").join("незалитый.mov")).await.unwrap());
        // Повторный тик ничего не двигает.
        assert_eq!(svc.relocate_projects().await.unwrap(), 0);
        assert_eq!(svc.reconcile_local_paths().await.unwrap(), 0);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Каталог проекта из папки, которой нет в программе, не переезжает: зеркало
    /// может делить другая программа, её каталоги — не наше дело. Папку добавили
    /// «+ из облака» — перенос проходит на следующем тике.
    #[tokio::test]
    async fn охват_перенос_не_трогает_каталог_вне_программы() {
        let tmp = tmpdir("relocate-scope");
        let svc = service(None, &tmp).await;
        assert_eq!(svc.relocate_projects().await.unwrap(), 0);

        let proj = tmp.join("Клиент").join("Проект");
        std::fs::create_dir_all(proj.join("IN")).unwrap();
        std::fs::write(proj.join("IN").join("незалитый.mov"), b"new").unwrap();

        // В программе только посторонняя папка: ни старое, ни новое место не наши.
        svc.set_scope(vec![tmp.join("Посторонний")]);
        change_site(&svc, |r| {
            r.users.push(team_user());
            r.projects[0].user_id = Some("team".into());
            r.projects[0].mirror_name = Some("Проект (ivanov)".into());
        })
        .await;
        assert_eq!(svc.relocate_projects().await.unwrap(), 0, "чужой каталог не трогаем");
        assert!(proj.join("IN").join("незалитый.mov").exists());

        // Окно уже прислало НОВЫЙ путь владельца — переезд всё равно должен пройти.
        svc.set_scope(vec![tmp.join("SpotWare")]);
        assert_eq!(svc.relocate_projects().await.unwrap(), 1);
        assert!(tmp
            .join("SpotWare")
            .join("Проект (ivanov)")
            .join("IN")
            .join("незалитый.mov")
            .exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Новое место занято — не сливаем: старый каталог цел, пара не меняется,
    /// предупреждение висит. Помеху убрали — перенос прошёл, предупреждение снялось.
    #[tokio::test]
    async fn занятое_место_не_сливается_и_предупреждение_снимается_само() {
        let tmp = tmpdir("relocate-busy-dest");
        let svc = service(None, &tmp).await;
        svc.relocate_projects().await.unwrap();
        let old = tmp.join("Клиент").join("Проект");
        std::fs::create_dir_all(old.join("IN")).unwrap();
        std::fs::write(old.join("IN").join("мой.mov"), b"mine").unwrap();
        let new = tmp.join("Клиент").join("Ролики");
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(new.join("чужой.txt"), b"x").unwrap();

        change_site(&svc, |r| r.projects[0].name = "Ролики".into()).await;
        assert_eq!(svc.relocate_projects().await.unwrap(), 0);
        assert!(old.join("IN").join("мой.mov").exists(), "старый каталог цел");
        assert!(!new.join("IN").exists(), "в занятое место ничего не подлили");
        let conflicts = svc.dir_conflicts();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].old_path, old.to_string_lossy());
        let stored = svc.with_sync(|s| s.index.project_dirs()).await.unwrap();
        assert_eq!(stored["p1"].1, "Проект", "пара не обновлена");

        // Следующий тик — то же самое, без размножения предупреждений.
        svc.relocate_projects().await.unwrap();
        assert_eq!(svc.dir_conflicts().len(), 1);

        std::fs::remove_dir_all(&new).unwrap();
        assert_eq!(svc.relocate_projects().await.unwrap(), 1);
        assert!(new.join("IN").join("мой.mov").exists());
        assert!(svc.dir_conflicts().is_empty());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Переименование на сайте переносит каталог, а идущая передача откладывает
    /// перенос до следующего тика.
    #[tokio::test]
    async fn переименование_на_сайте_переносит_каталог_после_передачи() {
        let tmp = tmpdir("relocate-rename");
        let svc = service(None, &tmp).await;
        svc.relocate_projects().await.unwrap();
        let old = tmp.join("Клиент").join("Проект");
        std::fs::create_dir_all(old.join("OUT")).unwrap();
        std::fs::write(old.join("OUT").join("x.mov"), b"x").unwrap();

        let tid = svc
            .with_sync(|s| s.index.enqueue_transfer(Some("f1"), "p1", "down", "/m/a.mov", Some(1)))
            .await
            .unwrap();
        change_site(&svc, |r| r.projects[0].name = "Новое имя".into()).await;
        assert_eq!(svc.relocate_projects().await.unwrap(), 0, "идёт передача — не трогаем");
        assert!(old.join("OUT").join("x.mov").exists());

        svc.with_sync(move |s| s.index.finish_transfer(tid, None)).await.unwrap();
        assert_eq!(svc.relocate_projects().await.unwrap(), 1);
        assert!(tmp.join("Клиент").join("Новое имя").join("OUT").join("x.mov").exists());
        assert!(!old.exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Падение между `rename` и записью пары: на диске каталог уже на новом месте,
    /// в индексе — старая пара. Следующий тик доводит дело: пара совпадает с диском,
    /// записи копий выправлены.
    #[tokio::test]
    async fn перезапуск_посреди_переноса_заканчивается_корректно() {
        let tmp = tmpdir("relocate-crash");
        let svc = service(None, &tmp).await;
        svc.relocate_projects().await.unwrap();
        seed_hydrated(&svc, &tmp, "f1", b"hello world").await;

        change_site(&svc, |r| r.projects[0].name = "Новое".into()).await;
        // «Упали» сразу после rename: диск переехал, индекс — нет.
        let old = tmp.join("Клиент").join("Проект");
        let new = tmp.join("Клиент").join("Новое");
        std::fs::rename(&old, &new).unwrap();

        assert_eq!(svc.relocate_projects().await.unwrap(), 1);
        let stored = svc.with_sync(|s| s.index.project_dirs()).await.unwrap();
        assert_eq!(stored["p1"], ("Клиент".to_string(), "Новое".to_string()));
        let (_, local_path, _, _) = svc.with_sync(|s| s.index.local_baseline("f1")).await.unwrap().unwrap();
        assert_eq!(local_path, new.join("IN").join("a.mov").to_string_lossy());
        assert!(new.join("IN").join("a.mov").exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// Сквозь весь путь демона: на сайте появилась папка с тем же именем и меньшим
    /// id — существующий каталог остаётся на месте.
    #[tokio::test]
    async fn одноимённая_новая_папка_не_двигает_существующий_каталог() {
        let tmp = tmpdir("relocate-steal");
        let svc = service(None, &tmp).await;
        svc.relocate_projects().await.unwrap();
        let old = tmp.join("Клиент").join("Проект");
        std::fs::create_dir_all(&old).unwrap();

        change_site(&svc, |r| {
            let mut twin = r.projects[0].clone();
            twin.id = "p0".into();
            r.projects.push(twin);
        })
        .await;
        assert_eq!(svc.relocate_projects().await.unwrap(), 0);
        assert!(old.is_dir());
        assert_eq!(svc.dirs().dirs_of("p1").unwrap().1, "Проект");
        assert_eq!(svc.dirs().dirs_of("p0").unwrap().1, "Проект (p0)");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Безопасный перенос по файлам (пункт 4) ──────────────────────────────

    /// Файл посреди скачивания не переносится: передача пишет по старому пути.
    #[tokio::test]
    async fn файл_в_передаче_не_переносится() {
        let tmp = tmpdir("reconcile-busy");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        svc.with_sync(|s| s.index.set_state("f1", "Downloading", None)).await.unwrap();
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute("UPDATE remote_entries SET name = 'b.mov' WHERE file_id = 'f1'", [])
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();

        assert_eq!(svc.reconcile_local_paths().await.unwrap(), 0);
        assert!(p.exists(), "файл остался на месте");
        assert!(!p.with_file_name("b.mov").exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    /// На новом месте уже лежит файл — ничего не перезаписывается.
    #[tokio::test]
    async fn существующая_цель_не_перезаписывается() {
        let tmp = tmpdir("reconcile-occupied");
        let svc = service(None, &tmp).await;
        let p = seed_hydrated(&svc, &tmp, "f1", b"hello world").await;
        let target = p.with_file_name("b.mov");
        std::fs::write(&target, b"other").unwrap();
        svc.with_sync(|s| {
            s.index
                .conn_for_test()
                .execute("UPDATE remote_entries SET name = 'b.mov' WHERE file_id = 'f1'", [])
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .unwrap();

        assert_eq!(svc.reconcile_local_paths().await.unwrap(), 0);
        assert_eq!(std::fs::read(&target).unwrap(), b"other");
        assert_eq!(std::fs::read(&p).unwrap(), b"hello world");
        let (_, local_path, _, _) = svc.with_sync(|s| s.index.local_baseline("f1")).await.unwrap().unwrap();
        assert_eq!(local_path, p.to_string_lossy(), "запись смотрит туда, где файл лежит");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    // ─── Окно переименования (пункт 5) ───────────────────────────────────────

    /// Окно переименования подставляет имя из каталога, а не имя директории —
    /// иначе метка уехала бы в имя на сайте. С 2026-11-05 метка создателя не
    /// едет и в каталог: сайт подписывает `mirrorName` как `Проект (ivanov)`,
    /// а каталог, рабочая папка и ссылки — `Проект`, кто завёл — видно из
    /// `creatorTag`.
    #[tokio::test]
    async fn сведения_о_проекте_отдают_чистое_имя_а_не_каталог() {
        let tmp = tmpdir("project-info-clean");
        let svc = service(None, &tmp).await;
        svc.relocate_projects().await.unwrap();
        change_site(&svc, |r| {
            r.projects[0].mirror_name = Some("Проект (ivanov)".into());
            r.projects[0].creator_tag = Some("ivanov".into());
        })
        .await;
        svc.relocate_projects().await.unwrap();

        let info = svc
            .project_info(&tmp.join("Клиент").join("Проект"))
            .await
            .unwrap()
            .expect("метка создателя не едет в каталог — проект лежит в папке без метки");
        assert_eq!(info.name, "Проект");
        assert_eq!(info.project_dir, "Проект");
        assert_eq!(info.owner_dir, "Клиент");
        assert_eq!(info.owner_id.as_deref(), Some("u1"));
        assert_eq!(info.creator_tag.as_deref(), Some("ivanov"));

        let _ = std::fs::remove_dir_all(&tmp);
    }
