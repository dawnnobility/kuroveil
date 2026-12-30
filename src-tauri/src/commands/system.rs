use std::sync::Arc;

use tauri::State;

use super::run_blocking;
use crate::error::CommandError;
use crate::service::{AutofillStatus, VaultService};

#[tauri::command]
pub async fn autofill_status(
    service: State<'_, Arc<VaultService>>,
) -> Result<AutofillStatus, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || Ok(service.autofill_status())).await
}

#[tauri::command]
pub async fn autofill_open_settings(
    service: State<'_, Arc<VaultService>>,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.open_autofill_settings()).await
}

fn native_set_language_with(
    service: &VaultService,
    language: &str,
) -> Result<(), CommandError> {
    service.set_native_language(language)
}

#[tauri::command]
pub async fn native_set_language(
    service: State<'_, Arc<VaultService>>,
    language: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || native_set_language_with(&service, &language)).await
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::native_set_language_with;
    use crate::commands::tests_support::service_in;

    #[test]
    fn native_set_language_with_meneruskan_validasi_service() {
        let dir = tempdir().unwrap();
        let service = service_in(&dir);
        let error = native_set_language_with(&service, "fr").unwrap_err();
        assert_eq!(error.code, "INVALID_ENTRY");
        assert_eq!(error.message, "Bahasa tidak dikenal.");
        native_set_language_with(&service, "id").unwrap();
        native_set_language_with(&service, "en").unwrap();
    }
}
