// Провайдер хранилища: единая точка, через которую всё остальное говорит с бэкендом.
//
// Enum, а не трейт с async-методами: набор провайдеров закрыт и известен на этапе
// компиляции, диспетч статический, новых зависимостей (`async-trait`, боксы) не надо.
//
// `PlainFolder` (локальная папка без облака) появится здесь же — тогда программа
// с ненастроенным хранилищем работает как раньше, без единого `if` в прикладном коде.

use super::client::{MachineRef, StorageApi};
use super::mock::MockApi;
use super::types::*;

#[derive(Debug, Clone)]
pub enum Provider {
    /// Настоящий бэкенд `innovation-hub`.
    Api(StorageApi),
    /// Фикстуры вместо HTTP.
    Mock(MockApi),
}

macro_rules! dispatch {
    ($self:ident, $method:ident ( $($arg:expr),* )) => {
        match $self {
            Provider::Api(a) => a.$method($($arg),*).await,
            Provider::Mock(m) => m.$method($($arg),*).await,
        }
    };
}

impl Provider {
    pub async fn capabilities(&self) -> StorageResult<Capabilities> {
        dispatch!(self, capabilities())
    }

    pub async fn projects(&self) -> StorageResult<ProjectsResponse> {
        dispatch!(self, projects())
    }

    // ─── Общие словари ───────────────────────────────────────────────────────

    pub async fn settings_get(&self, domains: &[String]) -> StorageResult<SettingsDocument> {
        dispatch!(self, settings_get(domains))
    }

    pub async fn settings_put(
        &self,
        base_revision: i64,
        domains: serde_json::Value,
    ) -> StorageResult<SettingsPutResult> {
        dispatch!(self, settings_put(base_revision, domains.clone()))
    }

    // ─── Multipart ───────────────────────────────────────────────────────────

    pub async fn multipart_create(
        &self,
        project_id: &str,
        folder_path: &str,
        file_name: &str,
        content_type: &str,
    ) -> StorageResult<MultipartSession> {
        dispatch!(
            self,
            multipart_create(project_id, folder_path, file_name, content_type)
        )
    }

    pub async fn multipart_presign_part(
        &self,
        project_id: &str,
        s3_key: &str,
        upload_id: &str,
        part_number: i64,
        ttl_sec: Option<i64>,
    ) -> StorageResult<String> {
        dispatch!(
            self,
            multipart_presign_part(project_id, s3_key, upload_id, part_number, ttl_sec)
        )
    }

    pub async fn multipart_complete(
        &self,
        args: super::client::MultipartCompleteArgs<'_>,
    ) -> StorageResult<ProjectFile> {
        match self {
            Provider::Api(a) => a.multipart_complete(args).await,
            Provider::Mock(m) => m.multipart_complete(args).await,
        }
    }

    pub async fn multipart_abort(
        &self,
        project_id: &str,
        s3_key: &str,
        upload_id: &str,
    ) -> StorageResult<()> {
        dispatch!(self, multipart_abort(project_id, s3_key, upload_id))
    }

    // ─── Очередь задач ───────────────────────────────────────────────────────

    pub async fn queue_ping(&self, machine: &MachineRef<'_>) -> StorageResult<i64> {
        dispatch!(self, queue_ping(machine))
    }

    pub async fn queue_passport(
        &self,
        machine: &MachineRef<'_>,
        passport: serde_json::Value,
    ) -> StorageResult<()> {
        dispatch!(self, queue_passport(machine, passport))
    }

    // ─── Пресеты библиотеки (add-preset-library) ─────────────────────────────

    pub async fn presets(&self, op: &PresetsOp) -> StorageResult<PresetHttp> {
        dispatch!(self, presets(op))
    }

    // ─── Сейф вендорских ключей ──────────────────────────────────────────────

    pub async fn vault_keys(
        &self,
        services: &[String],
        known: &std::collections::BTreeMap<String, VendorKnownKey>,
        task_id: Option<&str>,
        team_id: Option<&str>,
    ) -> StorageResult<VendorKeysResponse> {
        dispatch!(self, vault_keys(services, known, task_id, team_id))
    }

    pub async fn vault_usage(
        &self,
        task_id: Option<&str>,
        run_id: Option<&str>,
        entries: &[VendorUsageEntry],
        jobs: &[VendorUsageJob],
    ) -> StorageResult<VendorUsageResult> {
        dispatch!(self, vault_usage(task_id, run_id, entries, jobs))
    }

    pub async fn queue_claim(&self, machine: &MachineRef<'_>) -> StorageResult<Option<QueueTask>> {
        dispatch!(self, queue_claim(machine))
    }

    pub async fn queue_progress(
        &self,
        machine: &MachineRef<'_>,
        task_id: &str,
        step_id: &str,
        status: QueueStepStatus,
        message: Option<&str>,
    ) -> StorageResult<()> {
        dispatch!(
            self,
            queue_progress(machine, task_id, step_id, status, message)
        )
    }

    pub async fn queue_done(
        &self,
        machine: &MachineRef<'_>,
        task_id: &str,
        out_files: Vec<String>,
        out_files_by_node: Option<Vec<super::types::OutFileByNode>>,
        total_cost: f64,
    ) -> StorageResult<()> {
        dispatch!(
            self,
            queue_done(machine, task_id, out_files, out_files_by_node, total_cost)
        )
    }

    pub async fn queue_failed(
        &self,
        machine: &MachineRef<'_>,
        task_id: &str,
        error: &str,
    ) -> StorageResult<()> {
        dispatch!(self, queue_failed(machine, task_id, error))
    }

    pub async fn queue_release(
        &self,
        machine: &MachineRef<'_>,
        task_id: &str,
    ) -> StorageResult<()> {
        dispatch!(self, queue_release(machine, task_id))
    }

    pub async fn tree(
        &self,
        project_id: &str,
        prefix: Option<&str>,
    ) -> StorageResult<TreeResponse> {
        dispatch!(self, tree(project_id, prefix))
    }

    pub async fn delta(
        &self,
        project_id: &str,
        since: i64,
        machine: Option<&super::client::DeltaMachineParams>,
    ) -> StorageResult<DeltaResponse> {
        dispatch!(self, delta(project_id, since, machine))
    }

    /// Набор плагинов машины (use-plugin-catalog). У мока — фикстура из состояния.
    /// `plugin_set` — текущий набор машины (не стартовый), сайт его записывает.
    pub async fn plugins_set(
        &self,
        app_version: &str,
        api_versions: &[i32],
        plugin_set: Option<u64>,
    ) -> StorageResult<crate::commands::plugin_catalog::PluginSet> {
        dispatch!(self, plugins_set(app_version, api_versions, plugin_set))
    }

    pub async fn presign_get(
        &self,
        project_id: &str,
        s3_key: &str,
        ttl_sec: Option<i64>,
    ) -> StorageResult<PresignResponse> {
        dispatch!(self, presign_get(project_id, s3_key, ttl_sec))
    }

    // ─── Сайдкары ────────────────────────────────────────────────────────────
    //
    // Мок держит их в памяти, а не отказывает (в отличие от `mkdir`): сайдкары —
    // основной канал для вкл/выкл проекта, и демо-режим без них выглядел бы
    // сломанным там, где на живом бэкенде всё работает.

    pub async fn sidecar_get(
        &self,
        project_id: &str,
        which: Sidecar,
    ) -> StorageResult<Option<String>> {
        dispatch!(self, sidecar_get(project_id, which))
    }

    pub async fn sidecar_put(
        &self,
        project_id: &str,
        which: Sidecar,
        body: &str,
        if_match: Option<&str>,
    ) -> StorageResult<Option<String>> {
        dispatch!(self, sidecar_put(project_id, which, body, if_match))
    }

    /// `s3_key` — ключ существующего объекта при перезаливке. См. `StorageApi::presign_put`.
    #[allow(clippy::too_many_arguments)]
    pub async fn presign_put(
        &self,
        project_id: &str,
        folder_path: &str,
        file_name: &str,
        content_type: &str,
        ttl_sec: Option<i64>,
        s3_key: Option<&str>,
    ) -> StorageResult<PresignResponse> {
        dispatch!(
            self,
            presign_put(
                project_id,
                folder_path,
                file_name,
                content_type,
                ttl_sec,
                s3_key
            )
        )
    }

    /// Подтверждение заливки. Мок его изображает — без этого нельзя проверить
    /// главное свойство заливки: что она не считается успешной без `notify`.
    pub async fn notify(&self, args: super::client::NotifyArgs<'_>) -> StorageResult<ProjectFile> {
        match self {
            Provider::Api(a) => a.notify(args).await,
            Provider::Mock(m) => m.notify(args).await,
        }
    }

    /// Создать логическую папку. В R2 объекта не появляется — это строка в Postgres.
    ///
    /// Мок отказывает намеренно: подделка записи создала бы ложное чувство, что путь
    /// проверен. Демо-режим папки в облаке не создаёт, и это видно сразу.
    pub async fn mkdir(
        &self,
        project_id: &str,
        folder_path: &str,
        name: &str,
        event_id: Option<&str>,
    ) -> StorageResult<ProjectFile> {
        match self {
            Provider::Api(a) => a.mkdir(project_id, folder_path, name, event_id).await,
            Provider::Mock(_) => Err(StorageError::Unsupported(
                "создание папки не поддерживается мок-провайдером".into(),
            )),
        }
    }

    /// Удалить файл или папку (папку — каскадом). Возвращает удалённые ключи R2.
    pub async fn delete(
        &self,
        project_id: &str,
        file_id: &str,
        event_id: Option<&str>,
    ) -> StorageResult<Vec<String>> {
        match self {
            Provider::Api(a) => a.delete(project_id, file_id, event_id).await,
            Provider::Mock(_) => Err(StorageError::Unsupported(
                "удаление не поддерживается мок-провайдером".into(),
            )),
        }
    }

    /// Переименовать проект. У мока нет — подделка создала бы ложное чувство, что
    /// путь проверен.
    pub async fn rename_project(&self, project_id: &str, name: &str) -> StorageResult<()> {
        match self {
            Provider::Api(a) => a.rename_project(project_id, name).await,
            Provider::Mock(_) => Err(StorageError::Unsupported(
                "переименование проекта не поддерживается мок-провайдером".into(),
            )),
        }
    }

    /// Включить/выключить проект. У мока нет: подделка скрыла бы отсутствие эндпоинта.
    pub async fn set_project_paused(&self, project_id: &str, paused: bool) -> StorageResult<()> {
        match self {
            Provider::Api(a) => a.set_project_paused(project_id, paused).await,
            Provider::Mock(_) => Err(StorageError::Unsupported(
                "смена активности проекта не поддерживается мок-провайдером".into(),
            )),
        }
    }

    /// Остальные мутации есть только у настоящего бэкенда: подделка записи создаёт
    /// ложное чувство, что путь проверен.
    pub async fn rename(
        &self,
        project_id: &str,
        file_id: &str,
        new_name: Option<&str>,
        new_folder_path: Option<&str>,
        event_id: Option<&str>,
    ) -> StorageResult<ProjectFile> {
        match self {
            Provider::Api(a) => {
                a.rename(project_id, file_id, new_name, new_folder_path, event_id)
                    .await
            }
            Provider::Mock(_) => Err(StorageError::Unsupported(
                "rename не поддерживается мок-провайдером".into(),
            )),
        }
    }
}
