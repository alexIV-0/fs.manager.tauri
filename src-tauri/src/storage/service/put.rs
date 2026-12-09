// Заливка байтов в R2: обычные файлы, части и сайдкары.

use super::*;
use tauri::Manager;

/// Чем кончилась попытка залить частями.
///
/// Три исхода, а не два, потому что реакция на них противоположная: обычную
/// ошибку надо ПЕРЕЖИТЬ, сохранив сессию для возобновления; отмену — понять как
/// «в облаке ничего нет»; а исчезнувшую сессию — забыть и начать заново.
enum MultipartFail {
    /// Сессии больше нет (`NoSuchUpload`): её оборвал lifecycle бакета или чужая
    /// машина. Продолжать нечего.
    Gone,
    /// Человек нажал «Остановить».
    Cancelled,
    Real {
        msg: String,
        /// Заливка не сдвинулась вовсе: части отправлять было нужно, и ни одна не
        /// уехала. Отличать это от «оборвалось на середине» обязательно — от
        /// этого зависит, откатываться на одиночный PUT или продолжать частями.
        stalled: bool,
    },
}

impl MultipartFail {
    /// Ошибка, после которой возобновлять осмысленно.
    fn real(msg: String) -> Self {
        MultipartFail::Real {
            msg,
            stalled: false,
        }
    }
}

pub(super) fn is_mov_name(name: &str) -> bool {
    name.rsplit_once('.')
        .map(|(_, ext)| ext.eq_ignore_ascii_case("mov"))
        .unwrap_or(false)
}

fn mov_poster_key(source_s3_key: &str) -> String {
    format!("{source_s3_key}.preview.png")
}

impl StorageService {
    /// Залить файл из зеркала в облако.
    ///
    /// Три шага, и третий обязателен: `presign` → `PUT` → **`notify`**. Без
    /// подтверждения объект в бакете есть, а бэкенд про него не знает — сайт файла
    /// не увидит, пока кто-нибудь вручную не запустит `/reindex`.
    pub async fn upload_local(&self, path: &Path) -> Result<UploadResult, String> {
        let root = self.mirror_root();
        if !under_mirror(&root, path) {
            return Err(format!(
                "Файл вне зеркала, заливать нечего: {}",
                path.display()
            ));
        }
        let loc = parse_mirror_path(&root, &self.dirs(), path)
            .ok_or_else(|| format!("Не разобран зеркальный путь: {}", path.display()))?;

        // Служебные JSON-ы уходят ДРУГИМ каналом, и это не оптимизация: сайт читает
        // их по фиксированному ключу, а `presign` выписал бы физический `{uuid}-имя`.
        // Залитый обычным путём `folderState.json` лёг бы рядом с тем, который читает
        // сайт, — то есть настройки уехали бы в никуда. См. `Sidecar`.
        if let Some(which) = Sidecar::from_logical(&loc.folder_path, &loc.name) {
            return self.upload_sidecar(&loc, which, path).await;
        }

        // Имя проверяем ДО байтов: его валидирует `/notify`, то есть уже после PUT —
        // объект оказался бы в бакете без строки в каталоге и без способа его удалить.
        crate::storage::upload::check_logical_name(&loc.name).map_err(|e| e.to_string())?;

        let meta =
            std::fs::metadata(path).map_err(|e| format!("Нет файла {}: {e}", path.display()))?;
        let size = meta.len() as i64;

        // Стратегия и отказ — ДО передачи байтов. Если файл крупнее потолка
        // одиночного PUT, узнать об этом надо здесь, а не на четвёртом гигабайте.
        let caps = self.with_sync(|s| Ok(s.caps().clone())).await?;
        let threshold = *self.multipart_threshold.lock().unwrap();
        let strategy = crate::storage::upload::choose_strategy(size, threshold, &caps)
            .map_err(|e| e.to_string())?;

        // Single-flight по пути: file_id у нового файла ещё нет.
        let key = path.to_string_lossy().to_string();
        let lock = self.file_lock(&key);
        let _guard = lock.lock().await;

        // Известный ключ = файл в каталоге уже есть, и это ПЕРЕзаливка.
        //
        // Она обязана идти одиночным PUT, каким бы крупным файл ни был:
        // `multipart/create` чужой ключ не принимает и всегда минтит новый
        // (`startMultipartUpload` у бэкенда), а `complete` по новому ключу упрётся
        // в занятое логическое имя и ответит 409, убрав за собой объект. То есть
        // multipart здесь не «хуже», а не работает вовсе.
        let known_key = self.known_s3_key(&loc).await?;
        let multipart =
            strategy == crate::storage::upload::UploadStrategy::Multipart && known_key.is_none();

        let res = if multipart {
            self.do_multipart_put(&loc, path, size).await
        } else if known_key.is_some() && size > crate::storage::upload::SINGLE_PUT_LIMIT {
            // Единственный случай, который сейчас не умеет никто: перезалить файл
            // крупнее 5 ГиБ. Называем причину прямо — она не про размер как таковой.
            Err(format!(
                "Файл {} уже есть в каталоге, а перезаливка идёт одиночным PUT — \
                 он ограничен 5 ГиБ. Multipart сюда не годится: бэкенд не умеет \
                 начинать его с известным ключом.",
                crate::storage::upload::human_size(size)
            ))
        } else {
            self.do_single_put(&loc, path, size, known_key).await
        };
        self.drop_file_lock(&key);
        if res.is_ok() {
            // Заливку почти всегда начинает демон, а не человек: без события
            // строка осталась бы со значком «надо залить» после успешной заливки.
            self.emit_changed(&[key.clone()]);
            if is_mov_name(&loc.name) {
                if let Ok(uploaded) = &res {
                    if let Err(error) = self.ensure_mov_poster(&loc, path, &uploaded.s3_key).await {
                        // Poster — техническое украшение, а не часть транзакции файла:
                        // исходник уже в облаке и его успех откатывать нельзя.
                        eprintln!("[storage] MOV poster skipped after upload: {error}");
                    }
                }
            }
        }
        res
    }

    /// Создать и залить технический PNG рядом с MOV, без notify и строки в каталоге.
    /// Вызывается после upload и после скачивания конкретной версии исходника:
    /// existence-only проверка здесь неуместна — старый poster мог относиться к
    /// прежнему содержимому под тем же ключом.
    pub(super) async fn ensure_mov_poster(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
        path: &Path,
        source_s3_key: &str,
    ) -> Result<(), String> {
        if source_s3_key.is_empty() {
            return Err("пустой ключ исходника".into());
        }
        let app = self
            .app
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| "нет app handle для пути ffmpeg".to_string())?;
        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        let poster_key = mov_poster_key(source_s3_key);

        let settings =
            app.state::<std::sync::Mutex<crate::commands::settings_commands::AppSettingsState>>();
        let ffmpeg = crate::commands::ffmpeg_commands::resolve_program_path("ffmpeg", &settings);
        let local = path.to_string_lossy().to_string();
        let data_url = tokio::task::spawn_blocking(move || {
            crate::commands::ffmpeg_commands::ffmpeg_get_video_thumbnail_with_path(
                local, None, &ffmpeg,
            )
        })
        .await
        .map_err(|e| format!("задача кадра: {e}"))??;
        let encoded = data_url
            .strip_prefix("data:image/png;base64,")
            .ok_or_else(|| "ffmpeg вернул не PNG data URL".to_string())?;
        let bytes = {
            use base64::Engine;
            base64::engine::general_purpose::STANDARD
                .decode(encoded)
                .map_err(|e| format!("base64 кадра: {e}"))?
        };

        let presigned = provider
            .presign_put(
                &loc.project_id,
                &loc.folder_path,
                &loc.name,
                "image/png",
                Some(300),
                Some(&poster_key),
            )
            .await
            .map_err(|e| e.to_string())?;
        let content_type = presigned.content_type.as_deref().unwrap_or("image/png");
        let response = self
            .http
            .put(&presigned.url)
            .header("Content-Type", content_type)
            .header("Content-Length", bytes.len().to_string())
            .body(bytes)
            .send()
            .await
            .map_err(|e| format!("PUT poster: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("PUT poster вернул {}", response.status()));
        }
        Ok(())
    }

    /// Ключ, под которым файл уже лежит в каталоге. `None` — файла там нет.
    ///
    /// Отвечает сразу на два вопроса, и оба решающие: можно ли брать multipart
    /// (нельзя, если ключ известен) и куда лить одиночным PUT (в тот же объект,
    /// иначе в каталоге появится дубль с тем же именем).
    async fn known_s3_key(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
    ) -> Result<Option<String>, String> {
        let loc = loc.clone();
        self.with_sync(move |s| {
            Ok(s.index
                .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)?
                .and_then(|e| e.s3_key))
        })
        .await
    }

    async fn do_single_put(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
        path: &Path,
        size: i64,
        known_key: Option<String>,
    ) -> Result<UploadResult, String> {
        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;

        let content_type = crate::storage::upload::guess_content_type(&loc.name);
        // Хэш до заливки: он поедет в `notify` как `contentHash`. У multipart-объектов
        // `etag` перестаёт быть хэшем содержимого, а сравнение «устарела ли копия»
        // должно работать и тогда.
        let sha = crate::storage::upload::sha256_file(path)?;
        let mtime = file_mtime(path);

        // Ключ уже известного файла обязателен при перезаливке — его посчитал
        // `known_s3_key` до входа сюда. Без него бэкенд выписывает новый
        // `{uuid}-{имя}`, `notify` не находит строку по `s3_key` и ЗАВОДИТ ВТОРУЮ
        // с тем же логическим именем: в каталоге дубль, прежний объект в R2
        // осиротел, `file_id` сменился.
        let project_id = loc.project_id.clone();
        let local = path.to_string_lossy().to_string();
        let transfer_id = self
            .with_sync(move |s| {
                s.index
                    .enqueue_transfer(None, &project_id, "up", &local, Some(size))
            })
            .await?;

        let out = self
            .single_put_inner(
                &provider,
                loc,
                path,
                size,
                content_type,
                &sha,
                mtime,
                transfer_id,
                known_key.as_deref(),
            )
            .await;

        match out {
            Ok(file) => {
                let file_id = file.id.clone();
                let s3_key = file.s3_key.clone().unwrap_or_default();
                let etag_for_baseline = sha.clone();
                let local_path = path.to_string_lossy().to_string();
                let mt = mtime.unwrap_or(0);
                let f = file.clone();

                self.with_sync(move |s| {
                    s.index.finish_transfer(transfer_id, None)?;
                    // Файл мог быть новым — тогда в каталоге его ещё нет. Добавляем
                    // из ответа `notify`, чтобы дерево не ждало следующей дельты.
                    s.index.upsert_from_file(&f)?;
                    // Версия в облаке = то, что мы только что залили. `upsert_from_file`
                    // её не пишет (в ответе `notify` хэша нет), а без неё значок сразу
                    // после заливки показывает «в облаке новее».
                    s.index.set_remote_version(&f.id, &etag_for_baseline)?;
                    s.index.mark_synced(
                        &f.id,
                        "Fresh",
                        &local_path,
                        size,
                        mt,
                        Some(&etag_for_baseline),
                    )
                })
                .await?;

                Ok(UploadResult {
                    file_id,
                    s3_key,
                    bytes: size,
                    strategy: crate::storage::upload::UploadStrategy::SinglePut,
                    sidecar: false,
                })
            }
            Err(e) => {
                let msg = e.clone();
                self.with_sync(move |s| s.index.finish_transfer(transfer_id, Some(&msg)))
                    .await?;
                Err(e)
            }
        }
    }

    // ─── Multipart ───────────────────────────────────────────────────────────
    //
    // Отличие от одиночного PUT не в числе запросов, а в том, что заливка обретает
    // СОСТОЯНИЕ: `uploadId`, ключ и список принятых частей живут в строке
    // `transfers` и переживают перезапуск программы. Ради этого всё и делалось —
    // обрыв на двадцатом гигабайте перестаёт стоить двадцать гигабайт.
    //
    // Части идут последовательно. Параллель дала бы скорость, но не то, ради чего
    // multipart брали, а цена ошибки здесь высокая: перепутанный номер или
    // потерянный etag дают объект, которого никогда не существовало, причём молча.
    // Параллельность — отдельный шаг с отдельными тестами (`MULTIPART_UPLOAD_PLAN.md`).

    /// Чем кончилась попытка залить частями.
    ///
    /// `Gone` отделён от обычной ошибки, потому что требует противоположного:
    /// обычную ошибку надо ПЕРЕЖИТЬ, сохранив сессию для возобновления, а
    /// исчезнувшую сессию — забыть и начать заново.
    async fn do_multipart_put(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
        path: &Path,
        size: i64,
    ) -> Result<UploadResult, String> {
        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        let content_type = crate::storage::upload::guess_content_type(&loc.name);
        // Хэш всего файла — один раз на заливку, он поедет в `complete` как
        // `contentHash`. У multipart-объекта `etag` составной (`<hex>-<N>`) и
        // хэшем содержимого быть перестаёт, так что сравнивать локальную копию с
        // облаком больше не по чему.
        let sha = crate::storage::upload::sha256_file(path)?;
        let mtime = file_mtime(path).unwrap_or(0);
        let local = path.to_string_lossy().to_string();

        let part_size = self.part_size_for_file(size);
        let specs = crate::storage::upload::plan_parts(size, part_size);
        if specs.is_empty() {
            return Err("Нечего заливать: файл пуст".into());
        }

        // Две попытки, и вторая — только на случай «сессии больше нет». Больше
        // незачем: если она пропадает и во второй раз, дело не в сессии.
        for _ in 0..2 {
            let (transfer_id, session, accepted) = self
                .prepare_multipart(&provider, loc, &local, size, mtime, content_type)
                .await?;

            match self
                .multipart_run(
                    loc,
                    path,
                    &specs,
                    transfer_id,
                    &session,
                    accepted,
                    size,
                    content_type,
                    &sha,
                    mtime,
                )
                .await
            {
                Ok(file) => {
                    return self
                        .finish_multipart(file, transfer_id, path, size, &sha, mtime)
                        .await;
                }
                Err(MultipartFail::Gone) => {
                    // Сессию оборвали снаружи: lifecycle бакета («abort incomplete»
                    // через неделю) или другая машина. Части, если они и были, уже
                    // не существуют — строку сносим, чтобы следующий заход начал с
                    // чистого листа, а не пытался продолжить несуществующее.
                    let _ = provider
                        .multipart_abort(&loc.project_id, &session.s3_key, &session.upload_id)
                        .await;
                    self.with_sync(move |s| s.index.delete_transfer(transfer_id))
                        .await?;
                    continue;
                }
                Err(MultipartFail::Cancelled) => {
                    // «Остановить» значит «в облаке ничего нет» — как у одиночного
                    // PUT. Уехавшие части в листинге объектов не видны, заметить их
                    // некому, поэтому бросаем сессию явно.
                    let _ = provider
                        .multipart_abort(&loc.project_id, &session.s3_key, &session.upload_id)
                        .await;
                    self.forget_cancel(transfer_id);
                    // Строку оставляем: человек должен видеть «отменено». А вот
                    // возобновляемой она быть больше не может.
                    let _ = self
                        .with_sync(move |s| s.index.clear_multipart(transfer_id))
                        .await;
                    return Err("Передача отменена".into());
                }
                Err(MultipartFail::Real { msg, stalled }) => {
                    // ── Откат на одиночный PUT — последняя мера ──────────────
                    //
                    // Берём её, только когда заливка не сдвинулась ВОВСЕ: части
                    // отправлять было нужно, и ни одна не уехала. Это говорит не
                    // про сеть, а про то, что этим способом файл здесь не увезти —
                    // например, приёмка частей на той стороне не работает, хотя
                    // `capabilities` обещает обратное (флаг там константа, он ничего
                    // не проверяет).
                    //
                    // Если хоть одна часть уехала, откат был бы ХУЖЕ ошибки: он
                    // выбрасывает уже сделанную работу и лишает файл возобновления —
                    // ровно того, ради чего multipart и брали. Такую ошибку надо
                    // пережить, сохранив сессию.
                    if stalled && size <= crate::storage::upload::SINGLE_PUT_LIMIT {
                        println!(
                            "[storage] заливка частями не пошла ({msg}) — пробуем одним куском: {}",
                            path.display()
                        );
                        let _ = provider
                            .multipart_abort(&loc.project_id, &session.s3_key, &session.upload_id)
                            .await;
                        // Строку сносим: сессия брошена, продолжать по ней нельзя, а
                        // одиночный PUT заведёт свою.
                        self.with_sync(move |s| s.index.delete_transfer(transfer_id))
                            .await?;
                        return self.do_single_put(loc, path, size, None).await;
                    }

                    // Сессию НЕ бросаем: следующая попытка продолжит с той части,
                    // на которой споткнулись. В этом весь смысл упражнения.
                    let m = msg.clone();
                    let _ = self
                        .with_sync(move |s| s.index.finish_transfer(transfer_id, Some(&m)))
                        .await;
                    return Err(msg);
                }
            }
        }
        Err("Заливка частями не удалась: сессия пропадает повторно".into())
    }

    /// Поднять сессию: продолжить уцелевшую или завести новую.
    async fn prepare_multipart(
        &self,
        provider: &Provider,
        loc: &crate::storage::paths::MirrorLocation,
        local: &str,
        size: i64,
        mtime: i64,
        content_type: &str,
    ) -> Result<(i64, MultipartSession, Vec<MultipartPart>), String> {
        let found = {
            let l = local.to_string();
            self.with_sync(move |s| s.index.resumable_multipart(&l))
                .await?
        };

        // Возобновляемся, ТОЛЬКО если файл тот же. Размер и mtime вместе — весь
        // отпечаток, который у нас есть; одного размера мало, перекодированный
        // файл бывает ровно такой же длины. Склеить части двух разных версий —
        // получить объект, которого никогда не существовало, и молча.
        if let Some(r) = found {
            if r.bytes_total == size && r.source_mtime == mtime {
                return Ok((
                    r.transfer_id,
                    MultipartSession {
                        upload_id: r.upload_id,
                        s3_key: r.s3_key,
                    },
                    r.parts,
                ));
            }
            let _ = provider
                .multipart_abort(&loc.project_id, &r.s3_key, &r.upload_id)
                .await;
            let id = r.transfer_id;
            self.with_sync(move |s| s.index.delete_transfer(id)).await?;
        }

        let session = provider
            .multipart_create(&loc.project_id, &loc.folder_path, &loc.name, content_type)
            .await
            .map_err(|e| format!("сессия заливки не создана: {e}"))?;

        let project_id = loc.project_id.clone();
        let local_owned = local.to_string();
        let upload_id = session.upload_id.clone();
        let s3_key = session.s3_key.clone();
        let transfer_id = self
            .with_sync(move |s| {
                let id =
                    s.index
                        .enqueue_transfer(None, &project_id, "up", &local_owned, Some(size))?;
                s.index
                    .start_multipart_transfer(id, &upload_id, &s3_key, mtime)?;
                Ok(id)
            })
            .await?;

        Ok((transfer_id, session, Vec::new()))
    }

    /// Отправить недостающие части и склеить объект.
    #[allow(clippy::too_many_arguments)]
    async fn multipart_run(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
        path: &Path,
        specs: &[crate::storage::upload::PartSpec],
        transfer_id: i64,
        session: &MultipartSession,
        mut accepted: Vec<MultipartPart>,
        size: i64,
        content_type: &str,
        sha: &str,
        mtime: i64,
    ) -> Result<ProjectFile, MultipartFail> {
        let provider = self
            .provider()
            .ok_or_else(|| MultipartFail::real("Хранилище не подключено".into()))?;

        // Сколько частей в этом заходе надо было отправить и сколько уехало.
        // Разница между «не смогли начать» и «оборвалось на середине» решает,
        // откатываться ли на одиночный PUT.
        let mut needed = 0usize;
        let mut moved = 0usize;
        let stalled = |needed: usize, moved: usize| needed > 0 && moved == 0;

        let done: std::collections::HashSet<i64> = accepted.iter().map(|p| p.part_number).collect();
        let done_bytes: i64 = specs
            .iter()
            .filter(|s| done.contains(&s.number))
            .map(|s| s.len)
            .sum();

        // Прогресс возобновлённой заливки начинается с уже уехавшего. Иначе строка
        // откатывается на ноль, и продолжение с середины неотличимо от «начали
        // заново» — то есть главное свойство не видно там, где его смотрят.
        let sent = std::sync::Arc::new(std::sync::atomic::AtomicI64::new(done_bytes));
        let _ = self
            .with_sync(move |s| s.index.set_transfer_progress(transfer_id, done_bytes))
            .await;

        for spec in specs {
            if done.contains(&spec.number) {
                continue;
            }
            needed += 1;

            // Подпись на часть берём в момент её отправки — по той же причине, что
            // и у одиночного PUT: выписанная заранее пачка протухнет на хвосте.
            let url = provider
                .multipart_presign_part(
                    &loc.project_id,
                    &session.s3_key,
                    &session.upload_id,
                    spec.number,
                    Some(3600),
                )
                .await
                .map_err(|e| MultipartFail::Real {
                    msg: format!("подпись части {}: {e}", spec.number),
                    stalled: stalled(needed, moved),
                })?;

            let etag = self
                .put_one_part(path, spec, &url, transfer_id, &sent)
                .await
                .map_err(|e| match e {
                    MultipartFail::Real { msg, .. } => MultipartFail::Real {
                        msg,
                        stalled: stalled(needed, moved),
                    },
                    other => other,
                })?;
            moved += 1;

            let done_now = sent.load(std::sync::atomic::Ordering::Relaxed);
            let number = spec.number;
            let etag_for_db = etag.clone();
            self.with_sync(move |s| {
                s.index
                    .record_part(transfer_id, number, &etag_for_db, done_now)
            })
            .await
            .map_err(MultipartFail::real)?;
            accepted.push(MultipartPart {
                part_number: spec.number,
                etag,
            });
        }

        accepted.sort_by_key(|p| p.part_number);
        provider
            .multipart_complete(crate::storage::client::MultipartCompleteArgs {
                project_id: &loc.project_id,
                s3_key: &session.s3_key,
                upload_id: &session.upload_id,
                file_name: &loc.name,
                folder_path: &loc.folder_path,
                parts: &accepted,
                size_bytes: Some(size),
                content_type: Some(content_type),
                content_hash: Some(sha),
                origin_mtime: Some(mtime),
            })
            .await
            .map_err(|e| {
                MultipartFail::real(format!(
                    "Части залиты, но склеить объект не удалось ({e}). \
                     Незавершённая заливка занимает место в бакете, пока её не уберёт \
                     правило «abort incomplete»."
                ))
            })
    }

    /// Одна часть: кусок файла потоком, ответ — её `ETag`.
    async fn put_one_part(
        &self,
        path: &Path,
        spec: &crate::storage::upload::PartSpec,
        url: &str,
        transfer_id: i64,
        sent: &std::sync::Arc<std::sync::atomic::AtomicI64>,
    ) -> Result<String, MultipartFail> {
        use tokio::io::AsyncSeekExt;

        // Кусок читается потоком с нужного смещения, а не целиком в память:
        // часть крупного файла — это сотни мегабайт.
        let mut file = tokio::fs::File::open(path)
            .await
            .map_err(|e| MultipartFail::real(format!("open {}: {e}", path.display())))?;
        file.seek(std::io::SeekFrom::Start(spec.offset as u64))
            .await
            .map_err(|e| MultipartFail::real(format!("seek {}: {e}", spec.offset)))?;
        let reader = tokio::io::AsyncReadExt::take(file, spec.len as u64);

        let sent2 = sent.clone();
        let stream =
            futures_util::StreamExt::map(tokio_util::io::ReaderStream::new(reader), move |chunk| {
                if let Ok(b) = &chunk {
                    sent2.fetch_add(b.len() as i64, std::sync::atomic::Ordering::Relaxed);
                }
                chunk
            });

        let out = self
            .report_progress_while(
                transfer_id,
                sent,
                PROGRESS_TICK,
                self.http
                    .put(url)
                    .header("Content-Length", spec.len.to_string())
                    .body(reqwest::Body::wrap_stream(stream))
                    .send(),
            )
            .await;

        let Some(res) = out else {
            return Err(MultipartFail::Cancelled);
        };
        let res = res.map_err(|e| MultipartFail::real(format!("часть {}: {e}", spec.number)))?;

        // 404 на часть — это `NoSuchUpload`: сессии больше нет. Отличать её от
        // прочих отказов обязательно, иначе файл встанет навсегда, пытаясь
        // продолжить то, чего не существует.
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(MultipartFail::Gone);
        }
        if !res.status().is_success() {
            return Err(MultipartFail::real(format!(
                "часть {} вернула {}",
                spec.number,
                res.status().as_u16()
            )));
        }

        // Без `ETag` часть бесполезна: `complete` склеивает объект именно по ним.
        res.headers()
            .get(reqwest::header::ETAG)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .ok_or_else(|| {
                MultipartFail::real(format!(
                    "часть {} принята без ETag — склеить объект нечем",
                    spec.number
                ))
            })
    }

    /// Успех: каталог, локальное состояние и закрытая строка передачи.
    ///
    /// Один в один с хвостом `do_single_put` — и это намеренно: с точки зрения
    /// индекса способ доставки байтов не значит ничего.
    async fn finish_multipart(
        &self,
        file: ProjectFile,
        transfer_id: i64,
        path: &Path,
        size: i64,
        sha: &str,
        mtime: i64,
    ) -> Result<UploadResult, String> {
        let file_id = file.id.clone();
        let s3_key = file.s3_key.clone().unwrap_or_default();
        let local_path = path.to_string_lossy().to_string();
        let baseline = sha.to_string();
        let f = file.clone();

        self.with_sync(move |s| {
            s.index.finish_transfer(transfer_id, None)?;
            s.index.upsert_from_file(&f)?;
            s.index.set_remote_version(&f.id, &baseline)?;
            s.index
                .mark_synced(&f.id, "Fresh", &local_path, size, mtime, Some(&baseline))
        })
        .await?;

        Ok(UploadResult {
            file_id,
            s3_key,
            bytes: size,
            strategy: crate::storage::upload::UploadStrategy::Multipart,
            sidecar: false,
        })
    }

    // ─── Сайдкары: служебные JSON-ы проекта ──────────────────────────────────
    //
    // Здесь нет ни presign, ни notify, ни строки в каталоге, ни передачи байтов в
    // R2 напрямую: тело едет ЧЕРЕЗ бэкенд одним запросом. Для файлов такое было бы
    // недопустимо (гигабайты через API), но сайдкар — это сотни байт настроек, и
    // взамен мы получаем единственное, что здесь важно: попадание в канонический
    // ключ, по которому файл читает сайт.

    /// Отдать сайдкар в облако.
    ///
    /// **Сначала читаем то, что там лежит.** Причина не в экономии запроса: подтянув
    /// правку с сайта, мы пишем файл на диск, вотчер видит запись и ставит его в
    /// очередь на заливку — и без этой сверки мы бы тут же вернули в облако то, что
    /// только что оттуда взяли. Один GET разрывает эту петлю.
    async fn upload_sidecar(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
        which: Sidecar,
        path: &Path,
    ) -> Result<UploadResult, String> {
        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;

        let body = std::fs::read_to_string(path)
            .map_err(|e| format!("Не прочитан {}: {e}", path.display()))?;
        let bytes = body.len() as i64;

        let remote = provider
            .sidecar_get(&loc.project_id, which)
            .await
            .map_err(|e| e.to_string())?;
        let same = remote.as_deref() == Some(body.as_str());

        if !same {
            provider
                .sidecar_put(&loc.project_id, which, &body, None)
                .await
                .map_err(|e| e.to_string())?;

            // Строки каталога с ФИЗИЧЕСКИМ ключом у сайдкара быть не должно — это
            // наследство прежней (неверной) заливки обычным путём. Строку с
            // каноническим ключом бэкенд теперь создаёт сам, её не трогаем.
            if let Err(e) = self.purge_sidecar_row(&loc.project_id, which).await {
                eprintln!("[storage] не удалось убрать каталожную строку сайдкара: {e}");
            }
        }

        // Отметить копию синхронизированной — ОБЯЗАТЕЛЬНО, и не для значка.
        //
        // Заливка сайдкара идёт мимо `notify`, поэтому и мимо `mark_synced`, которым
        // обычный путь снимает метку «правлено локально». Без этой отметки строка
        // навсегда остаётся `LocalModified`: демон видит правку, ставит файл в очередь,
        // заливка сравнивает содержимое, находит совпадение, выходит — и метка на месте.
        // Файл вечно числится незалитым.
        //
        // Цена этого была не косметическая: `runTask` воркера ждёт, пока по проекту не
        // останется неотправленного, прежде чем сказать сайту `taskDone`. Вечно
        // «незалитый» `options.json` держал это ожидание все десять минут таймаута, и
        // задача на сайте висела «в работе» при готовом и залитом результате.
        //
        // Версия облака = наш sha: содержимое там либо только что от нас, либо уже
        // совпадало (`same`). Обе ветки дают одно и то же.
        if let Some(entry) = self
            .with_sync({
                let pid = loc.project_id.clone();
                move |s| {
                    s.index.entry_by_path(
                        &pid,
                        crate::storage::types::SIDECAR_FOLDER,
                        which.file_name(),
                    )
                }
            })
            .await?
        {
            let sha = crate::storage::upload::sha256_file(path)?;
            let mtime = file_mtime(path).unwrap_or(0);
            let local = path.to_string_lossy().to_string();
            let id = entry.id.clone();
            self.with_sync(move |s| {
                s.index.set_remote_version(&id, &sha)?;
                s.index
                    .mark_synced(&id, "Fresh", &local, bytes, mtime, Some(&sha))
            })
            .await?;
        }

        self.emit_changed(&[path.to_string_lossy().to_string()]);
        Ok(sidecar_upload_result(bytes))
    }

    /// Подтянуть сайдкар из облака на диск. `true` — файл на диске изменился.
    ///
    /// Пишем только при РАСХОЖДЕНИИ содержимого: лишняя запись двигает mtime, вотчер
    /// принимает это за правку человека и ставит файл в очередь на заливку.
    ///
    /// Папку проекта не создаём, даже если её нет: сайдкар без проекта на диске —
    /// это гонка (проект переименовали или удалили), и воскрешать папку записью
    /// служебного файла нельзя.
    pub async fn pull_sidecar(&self, project_id: &str, which: Sidecar) -> Result<bool, String> {
        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;

        let Some(body) = provider
            .sidecar_get(project_id, which)
            .await
            .map_err(|e| e.to_string())?
        else {
            return Ok(false);
        };

        let root = self.mirror_root();
        let Some(path) = crate::storage::paths::mirror_path(
            &root,
            &self.dirs(),
            project_id,
            crate::storage::types::SIDECAR_FOLDER,
            which.file_name(),
        ) else {
            return Ok(false);
        };
        let Some(project_dir) = path.parent().and_then(|p| p.parent()) else {
            return Ok(false);
        };
        if !project_dir.is_dir() {
            return Ok(false);
        }

        if std::fs::read_to_string(&path).ok().as_deref() == Some(body.as_str()) {
            return Ok(false);
        }

        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("create_dir_all {}: {e}", parent.display()))?;
        }
        std::fs::write(&path, body.as_bytes())
            .map_err(|e| format!("write {}: {e}", path.display()))?;
        self.emit_changed(&[path.to_string_lossy().to_string()]);
        Ok(true)
    }

    /// Убрать каталожную строку сайдкара — наследство заливки обычным путём.
    ///
    /// Удаляем ЧЕРЕЗ API, вместе с объектом: этот объект (`options/{uuid}-имя.json`)
    /// не читает никто, он существует только потому, что мы однажды залили служебный
    /// файл не тем каналом.
    ///
    /// **Строку с каноническим ключом не трогаем.** Если `s3_key` кончается ровно на
    /// логическое имя, значит объект — тот самый, который читает сайт (например, его
    /// подобрал `/reindex`), и удалить его значило бы снести живые настройки проекта.
    async fn purge_sidecar_row(&self, project_id: &str, which: Sidecar) -> Result<(), String> {
        let pid = project_id.to_string();
        let entry = self
            .with_sync(move |s| {
                s.index.entry_by_path(
                    &pid,
                    crate::storage::types::SIDECAR_FOLDER,
                    which.file_name(),
                )
            })
            .await?;
        let Some(entry) = entry else { return Ok(()) };

        let canonical_tail = format!(
            "/{}/{}",
            crate::storage::types::SIDECAR_FOLDER,
            which.file_name()
        );
        if entry
            .s3_key
            .as_deref()
            .is_some_and(|k| k.ends_with(&canonical_tail))
        {
            return Ok(());
        }

        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        provider
            .delete(project_id, &entry.id, None)
            .await
            .map_err(|e| e.to_string())?;
        // `forget_files`, а не tombstone: строки быть не должно вообще, а не «есть,
        // но удалена». Локальный файл на диске остаётся — это рабочие настройки,
        // удалялась только его ошибочная копия в каталоге.
        let ids = vec![entry.id.clone()];
        self.with_sync(move |s| s.index.forget_files(&ids).map(|_| ()))
            .await?;
        Ok(())
    }

    /// Писать прогресс в базу, ПОКА передача ещё идёт.
    ///
    /// Байты считает обёртка над потоком тела, но она синхронная и в базу писать не
    /// может. Из-за этого `bytes_done` записывался единственный раз — после ответа
    /// сервера, то есть когда показывать прогресс уже незачем: файл на 200 МБ всю
    /// заливку честно показывал «↑ 0 %». Хуже того, в `active` передачу переводит
    /// именно запись прогресса, поэтому строка всю дорогу оставалась `queued` — и в
    /// верхней панели заливки не было видно вовсе, хотя у файла значок уже стоял.
    ///
    /// Запрос и опрос счётчика идут в ОДНОЙ задаче через `select!`: на время записи
    /// в базу передача приостанавливается на считанные миллисекунды. Первый тик
    /// отчитывается всегда, даже про нулевой прогресс, — им и снимается `queued`.
    ///
    /// Тот же тик — единственное место, где заливка вообще может УЗНАТЬ об отмене.
    /// Тело PUT отдаётся потоком внутрь `reqwest`, своего цикла по кускам у нас нет,
    /// и до этой правки «Остановить» помечало передачу отменённой, а байты продолжали
    /// ехать до конца. Возвращаем `None` — future запроса роняется, соединение
    /// закрывается. Объект в бакете при этом не появляется (PUT атомарен), а `/notify`
    /// мы не звали, поэтому и каталог о файле не узнает: «остановил — и в облаке
    /// ничего нет» выполняется буквально.
    ///
    /// Ограничение по устройству: внутри `fut` нельзя дожидаться того, что зависит
    /// от продвижения этой же задачи, — пока ветка тикера ждёт лок каталога, `fut`
    /// не опрашивается. Для сетевого запроса это условие выполняется всегда.
    pub(super) async fn report_progress_while<T>(
        &self,
        transfer_id: i64,
        sent: &std::sync::atomic::AtomicI64,
        tick: std::time::Duration,
        fut: impl std::future::Future<Output = T>,
    ) -> Option<T> {
        tokio::pin!(fut);
        // -1, а не 0: иначе про самое начало передачи никто не отчитается и строка
        // останется `queued`.
        let mut last: i64 = -1;
        loop {
            tokio::select! {
                out = &mut fut => return Some(out),
                _ = tokio::time::sleep(tick) => {
                    if self.is_cancelled(transfer_id) {
                        return None;
                    }
                    let done = sent.load(std::sync::atomic::Ordering::Relaxed);
                    if done != last {
                        last = done;
                        let _ = self
                            .with_sync(move |s| s.index.set_transfer_progress(transfer_id, done))
                            .await;
                    }
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn single_put_inner(
        &self,
        provider: &Provider,
        loc: &crate::storage::paths::MirrorLocation,
        path: &Path,
        size: i64,
        content_type: &str,
        sha: &str,
        mtime: Option<i64>,
        transfer_id: i64,
        known_key: Option<&str>,
    ) -> Result<ProjectFile, String> {
        // Ссылка запрашивается здесь, а не пачкой заранее: TTL час, и хвост длинной
        // очереди протух бы.
        let presigned = provider
            .presign_put(
                &loc.project_id,
                &loc.folder_path,
                &loc.name,
                content_type,
                Some(3600),
                known_key,
            )
            .await
            .map_err(|e| e.to_string())?;

        // Тип — тот, что вернул сайт в ответе presign, а не наша догадка: ссылку он
        // подписывает под свой тип, и после включения `signableHeaders: content-type`
        // хранилище отклонит PUT с другим. Тот же тип уходит в `notify` — его сайт
        // сверяет с белым списком проекта. Старый сайт поле не присылает — тогда своё.
        let content_type = presigned.content_type.as_deref().unwrap_or(content_type);

        // Тело — потоком с диска. Читать пятигиговый мастер в память нельзя.
        let file = tokio::fs::File::open(path)
            .await
            .map_err(|e| format!("open {}: {e}", path.display()))?;
        let sent = std::sync::Arc::new(std::sync::atomic::AtomicI64::new(0));
        let sent2 = sent.clone();
        let stream =
            futures_util::StreamExt::map(tokio_util::io::ReaderStream::new(file), move |chunk| {
                if let Ok(b) = &chunk {
                    sent2.fetch_add(b.len() as i64, std::sync::atomic::Ordering::Relaxed);
                }
                chunk
            });

        // Счётчик крутится в памяти, поэтому опрашивать его надо ПОКА идёт запрос:
        // писать `bytes_done` после `send().await` — значит не показать прогресс
        // вообще (см. `report_progress_while`).
        let sent_res = self
            .report_progress_while(
                transfer_id,
                &sent,
                PROGRESS_TICK,
                self.http
                    .put(&presigned.url)
                    .header("Content-Type", content_type)
                    .header("Content-Length", size.to_string())
                    .body(reqwest::Body::wrap_stream(stream))
                    .send(),
            )
            .await;
        let Some(res) = sent_res else {
            self.forget_cancel(transfer_id);
            return Err("Передача отменена".into());
        };
        let res = res.map_err(|e| format!("PUT: {e}"))?;

        if !res.status().is_success() {
            return Err(format!("PUT вернул {}", res.status().as_u16()));
        }

        let done = sent.load(std::sync::atomic::Ordering::Relaxed);
        let _ = self
            .with_sync(|s| s.index.set_transfer_progress(transfer_id, done))
            .await;

        // Без этого шага бэкенд про файл не узнает. Отдельная ветка ошибки: объект
        // в бакете уже лежит, и если `notify` не прошёл — это НЕ то же самое, что
        // «заливка не удалась». Сообщение должно это различать.
        provider_notify(
            provider,
            loc,
            &presigned.s3_key,
            size,
            content_type,
            sha,
            mtime,
        )
        .await
        .map_err(|e| {
            format!(
                "Байты залиты, но подтверждение не прошло ({e}). \
                     Объект есть в бакете, а каталог его не видит — поможет /reindex."
            )
        })
    }
}

/// Результат заливки сайдкара. `file_id`/`s3_key` пусты не «пока», а по существу:
/// строки в каталоге у сайдкара нет, а ключ канонический и известен бэкенду.
fn sidecar_upload_result(bytes: i64) -> UploadResult {
    UploadResult {
        file_id: String::new(),
        s3_key: String::new(),
        bytes,
        strategy: crate::storage::upload::UploadStrategy::SinglePut,
        sidecar: true,
    }
}

async fn provider_notify(
    provider: &Provider,
    loc: &crate::storage::paths::MirrorLocation,
    s3_key: &str,
    size: i64,
    content_type: &str,
    sha: &str,
    mtime: Option<i64>,
) -> Result<ProjectFile, StorageError> {
    provider
        .notify(crate::storage::client::NotifyArgs {
            project_id: &loc.project_id,
            s3_key,
            file_name: &loc.name,
            folder_path: &loc.folder_path,
            size_bytes: Some(size),
            content_type: Some(content_type),
            origin_mtime: mtime,
            content_hash: Some(sha),
            event_id: None,
        })
        .await
}

#[cfg(test)]
mod poster_tests {
    use super::*;

    #[test]
    fn mov_определяется_только_по_расширению() {
        assert!(is_mov_name("clip.mov"));
        assert!(is_mov_name("CLIP.MOV"));
        assert!(!is_mov_name("clip.mov.png"));
        assert!(!is_mov_name("mov"));
        assert!(!is_mov_name("folder.mov/clip"));
    }

    #[test]
    fn poster_остаётся_рядом_с_исходным_ключом() {
        assert_eq!(
            mov_poster_key("projects/u/p/IN/clip.mov"),
            "projects/u/p/IN/clip.mov.preview.png"
        );
    }

    #[tokio::test]
    async fn без_app_handle_генерация_не_идёт_в_сеть() {
        let service = StorageService::new();
        let loc = crate::storage::paths::MirrorLocation {
            project_id: "p".into(),
            folder_path: String::new(),
            name: "clip.mov".into(),
        };
        let error = service
            .ensure_mov_poster(&loc, Path::new("/tmp/clip.mov"), "projects/u/p/clip.mov")
            .await
            .unwrap_err();
        assert!(error.contains("app handle"));
    }
}
