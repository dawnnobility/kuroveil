use std::sync::Arc;

use tauri::State;
use vault_core::health::HealthReport;
use vault_core::model::{
    EntryFilter, EntryInput, EntryMeta, EntrySort, PasswordHistoryItem, TotpInput, VaultSettings,
};
use vault_core::parse_otpauth as parse_otpauth_core;
use zeroize::Zeroizing;

use super::run_blocking;
use crate::error::CommandError;
use crate::service::{SecretField, TotpView, VaultService};

#[tauri::command]
pub async fn verify_biometric(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.verify_biometric(&entry_id)).await
}

#[tauri::command]
pub async fn verify_master_password(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
    password: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    let password = Zeroizing::new(password);
    run_blocking(move || service.verify_master_password(&entry_id, &password)).await
}

#[tauri::command]
pub async fn entries_list(
    service: State<'_, Arc<VaultService>>,
    filter: EntryFilter,
    sort: EntrySort,
) -> Result<Vec<EntryMeta>, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.list_entries(filter, sort)).await
}

#[tauri::command]
pub async fn entries_search(
    service: State<'_, Arc<VaultService>>,
    query: String,
    filter: EntryFilter,
    sort: EntrySort,
) -> Result<Vec<EntryMeta>, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.search_entries(&query, filter, sort)).await
}

#[tauri::command]
pub async fn entry_reveal(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
    field: SecretField,
) -> Result<String, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.reveal(&entry_id, field)).await
}

#[tauri::command]
pub async fn entry_copy_username(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.copy_username(&entry_id)).await
}

#[tauri::command]
pub async fn entry_copy_secret(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
    field: SecretField,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.copy_secret(&entry_id, field)).await
}

#[tauri::command]
pub async fn entry_history(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
) -> Result<Vec<PasswordHistoryItem>, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.entry_history(&entry_id)).await
}

fn parse_otpauth_uri(uri: &str) -> Result<TotpInput, CommandError> {
    parse_otpauth_core(uri).map_err(CommandError::from_vault)
}

#[tauri::command]
pub async fn parse_otpauth(uri: String) -> Result<TotpInput, CommandError> {
    run_blocking(move || parse_otpauth_uri(&uri)).await
}

#[tauri::command]
pub async fn entry_open_site(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.open_site(&entry_id)).await
}

#[tauri::command]
pub async fn entry_copy_url(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.copy_url(&entry_id)).await
}

#[tauri::command]
pub async fn entry_save(
    service: State<'_, Arc<VaultService>>,
    input: EntryInput,
) -> Result<EntryMeta, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.save_entry(input)).await
}

#[tauri::command]
pub async fn entry_delete(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.delete_entry(&entry_id)).await
}

#[tauri::command]
pub async fn entry_set_favorite(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
    favorite: bool,
) -> Result<EntryMeta, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.set_favorite(&entry_id, favorite)).await
}

#[tauri::command]
pub async fn entry_totp(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
) -> Result<TotpView, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.entry_totp(&entry_id)).await
}

#[tauri::command]
pub async fn vault_health(
    service: State<'_, Arc<VaultService>>,
) -> Result<HealthReport, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.health_report()).await
}

#[tauri::command]
pub async fn vault_lock_settings(
    service: State<'_, Arc<VaultService>>,
) -> Result<VaultSettings, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.lock_settings()).await
}

#[tauri::command]
pub async fn vault_set_settings(
    service: State<'_, Arc<VaultService>>,
    settings: VaultSettings,
) -> Result<VaultSettings, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.save_settings(settings)).await
}

#[tauri::command]
pub async fn vault_change_master_password(
    service: State<'_, Arc<VaultService>>,
    current_password: String,
    new_password: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    let current_password = Zeroizing::new(current_password);
    let new_password = Zeroizing::new(new_password);
    run_blocking(move || service.change_master_password(&current_password, &new_password)).await
}

#[cfg(test)]
mod tests {
    use vault_core::model::TotpInput;

    use super::parse_otpauth_uri;

    const SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

    #[test]
    fn parse_otpauth_uri_meneruskan_galat_dan_hasil() {
        let input = parse_otpauth_uri(&format!(
            "otpauth://totp/Bank:ani?secret={SECRET}&algorithm=SHA256&digits=8&period=30"
        ))
        .unwrap();
        assert_eq!(
            input,
            TotpInput {
                secret: SECRET.to_string(),
                algorithm: "SHA256".to_string(),
                digits: 8,
                period: 30,
            }
        );
        let error = parse_otpauth_uri("bukan-tautan").unwrap_err();
        assert_eq!(error.code, "INVALID_ENTRY");
        assert_eq!(error.message, "Tautan otpauth:// tidak valid.");
    }
}
