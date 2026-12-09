// Пресеты «Плейграунда» в библиотеке сайта (openspec/changes/add-preset-library, design Д4).
//
// Тонкие команды над `/api/storage/v1/presets/**`: по одной на операцию, адрес собирает
// Rust (`PresetsOp`), токен программы окно не видит. Ответ — статус и тело как есть
// (`PresetHttp`): отказы сайта (404 «нет пресетов», 400 `invalid-account`, 403) — часть
// протокола, их разбирает и показывает `src/Utils/presetApi.ts`.

use tauri::State;

use crate::storage::service::StorageService;
use crate::storage::types::{PresetHttp, PresetsOp};

/// Тело записи — объект JSON. Остальное сайт отклонил бы, но лучше сказать сразу.
fn object(body: serde_json::Value) -> Result<serde_json::Value, String> {
    if body.is_object() {
        Ok(body)
    } else {
        Err("Тело запроса пресета — объект JSON".into())
    }
}

/// Библиотеки, доступные токену программы.
#[tauri::command]
#[specta::specta]
pub async fn storage_presets_scopes(
    state: State<'_, StorageService>,
) -> Result<PresetHttp, String> {
    state.presets(PresetsOp::Scopes).await
}

/// Папки и пресеты библиотеки `scope`.
#[tauri::command]
#[specta::specta]
pub async fn storage_presets_list(
    state: State<'_, StorageService>,
    scope: String,
) -> Result<PresetHttp, String> {
    state.presets(PresetsOp::List { scope }).await
}

/// Пресет с графом текущей версии.
#[tauri::command]
#[specta::specta]
pub async fn storage_presets_get(
    state: State<'_, StorageService>,
    id: String,
) -> Result<PresetHttp, String> {
    state.presets(PresetsOp::Get { id }).await
}

/// Новый пресет в библиотеке.
#[tauri::command]
#[specta::specta]
pub async fn storage_presets_create(
    state: State<'_, StorageService>,
    body: serde_json::Value,
) -> Result<PresetHttp, String> {
    state
        .presets(PresetsOp::Create {
            body: object(body)?,
        })
        .await
}

/// Новая версия пресета (граф и учётки).
#[tauri::command]
#[specta::specta]
pub async fn storage_presets_version(
    state: State<'_, StorageService>,
    id: String,
    body: serde_json::Value,
) -> Result<PresetHttp, String> {
    state
        .presets(PresetsOp::Version {
            id,
            body: object(body)?,
        })
        .await
}

/// Название, описание, папка, видимость.
#[tauri::command]
#[specta::specta]
pub async fn storage_presets_update(
    state: State<'_, StorageService>,
    id: String,
    body: serde_json::Value,
) -> Result<PresetHttp, String> {
    state
        .presets(PresetsOp::Update {
            id,
            body: object(body)?,
        })
        .await
}

#[cfg(test)]
mod tests {
    use crate::storage::client::{preset_http, presets_request};
    use crate::storage::types::{preset_id_ok, PresetsOp};
    use reqwest::Method;
    use serde_json::json;

    #[test]
    fn операции_собирают_только_ручки_пресетов() {
        let (m, p, q, b) = presets_request(&PresetsOp::Scopes).unwrap();
        assert_eq!(
            (m, p.as_str(), q.len(), b.is_none()),
            (Method::GET, "presets/scopes", 0, true)
        );
        let (m, p, q, _) = presets_request(&PresetsOp::List {
            scope: "team:t1".into(),
        })
        .unwrap();
        assert_eq!(
            (m, p.as_str(), q),
            (
                Method::GET,
                "presets",
                vec![("scope", "team:t1".to_string())]
            )
        );
        let (m, p, _, b) = presets_request(&PresetsOp::Version {
            id: "pp_1-a".into(),
            body: json!({ "graph": {} }),
        })
        .unwrap();
        assert_eq!(
            (m, p.as_str(), b),
            (
                Method::POST,
                "presets/pp_1-a/versions",
                Some(json!({ "graph": {} }))
            )
        );
        let (m, p, _, _) = presets_request(&PresetsOp::Update {
            id: "x".into(),
            body: json!({}),
        })
        .unwrap();
        assert_eq!((m, p.as_str()), (Method::PATCH, "presets/x"));
    }

    #[test]
    fn чужой_путь_в_id_отклоняется() {
        assert!(!preset_id_ok("../plugins"));
        assert!(!preset_id_ok("a/b"));
        assert!(!preset_id_ok(""));
        assert!(!preset_id_ok(&"a".repeat(65)));
        assert!(preset_id_ok("pp_0f3a-9c"));
        assert!(presets_request(&PresetsOp::Get {
            id: "../vault".into()
        })
        .is_err());
    }

    #[test]
    fn ответ_разбирается_как_есть() {
        let ok = preset_http(200, r#"{"scopes":[{"key":"site","kind":"site"}]}"#);
        assert_eq!(
            (ok.status, ok.body["scopes"][0]["key"].as_str()),
            (200, Some("site"))
        );
        let refused = preset_http(
            400,
            r#"{"message":"Нода на локальной учётке","code":"invalid-account"}"#,
        );
        assert_eq!(
            (refused.status, refused.body["code"].as_str()),
            (400, Some("invalid-account"))
        );
        let html = preset_http(502, "<html>Bad gateway</html>");
        assert_eq!(
            (html.status, html.body.as_str()),
            (502, Some("<html>Bad gateway</html>"))
        );
    }

    #[test]
    fn запись_только_объектом() {
        assert!(super::object(json!({ "graph": {} })).is_ok());
        assert!(super::object(json!([1])).is_err());
    }
}
