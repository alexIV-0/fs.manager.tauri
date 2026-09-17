// Заливка байтов в R2: обычные файлы и сайдкары.

use super::*;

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

        let meta = std::fs::metadata(path)
            .map_err(|e| format!("Нет файла {}: {e}", path.display()))?;
        let size = meta.len() as i64;

        // Стратегия и отказ — ДО передачи байтов. Если файл больше 5 ГиБ, а
        // multipart бэкендом не поддерживается, узнать об этом надо здесь, а не
        // на четвёртом гигабайте.
        let caps = self.with_sync(|s| Ok(s.caps().clone())).await?;
        let threshold = *self.multipart_threshold.lock().unwrap();
        let strategy = crate::storage::upload::choose_strategy(size, threshold, &caps)
            .map_err(|e| e.to_string())?;
        if strategy == crate::storage::upload::UploadStrategy::Multipart {
            return Err(
                "Multipart-загрузка ещё не реализована на нашей стороне (эндпоинты \
                 бэкенда появились, стратегия — следующий шаг)"
                    .into(),
            );
        }

        // Single-flight по пути: file_id у нового файла ещё нет.
        let key = path.to_string_lossy().to_string();
        let lock = self.file_lock(&key);
        let _guard = lock.lock().await;

        let res = self.do_single_put(&loc, path, size).await;
        self.drop_file_lock(&key);
        if res.is_ok() {
            // Заливку почти всегда начинает демон, а не человек: без события
            // строка осталась бы со значком «надо залить» после успешной заливки.
            self.emit_changed(&[key.clone()]);
        }
        res
    }

    async fn do_single_put(
        &self,
        loc: &crate::storage::paths::MirrorLocation,
        path: &Path,
        size: i64,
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

        // Ключ уже известного файла — обязателен при перезаливке.
        //
        // Без него бэкенд выписывает новый `{uuid}-{имя}`, `notify` не находит
        // строку по `s3_key` и ЗАВОДИТ ВТОРУЮ с тем же логическим именем: в
        // каталоге дубль, прежний объект в R2 осиротел, `file_id` сменился.
        // А перезапись результата в тот же путь — самый частый вид заливки.
        let known_key = self
            .with_sync({
                let loc = loc.clone();
                move |s| {
                    Ok(s.index
                        .entry_by_path(&loc.project_id, &loc.folder_path, &loc.name)?
                        .and_then(|e| e.s3_key))
                }
            })
            .await?;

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
                    s.index
                        .entry_by_path(&pid, crate::storage::types::SIDECAR_FOLDER, which.file_name())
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

        let canonical_tail = format!("/{}/{}", crate::storage::types::SIDECAR_FOLDER, which.file_name());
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

        // Тело — потоком с диска. Читать пятигиговый мастер в память нельзя.
        let file = tokio::fs::File::open(path)
            .await
            .map_err(|e| format!("open {}: {e}", path.display()))?;
        let sent = std::sync::Arc::new(std::sync::atomic::AtomicI64::new(0));
        let sent2 = sent.clone();
        let stream = futures_util::StreamExt::map(
            tokio_util::io::ReaderStream::new(file),
            move |chunk| {
                if let Ok(b) = &chunk {
                    sent2.fetch_add(b.len() as i64, std::sync::atomic::Ordering::Relaxed);
                }
                chunk
            },
        );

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
        provider_notify(provider, loc, &presigned.s3_key, size, content_type, sha, mtime)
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

