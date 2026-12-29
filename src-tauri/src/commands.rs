use std::sync::Arc;

use tauri::State;
use vault_core::PasswordOptions;
use vault_core::model::{EntryInput, EntryMeta};
use zeroize::Zeroizing;

use crate::error::CommandError;
use crate::service::{SecretField, StatusView, UnlockResult, VaultService};

async fn run_blocking<T, F>(task: F) -> Result<T, CommandError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, CommandError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|_| CommandError::internal())?
}

#[tauri::command]
pub async fn vault_status(
    service: State<'_, Arc<VaultService>>,
) -> Result<StatusView, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || Ok(service.status())).await
}

#[tauri::command]
pub async fn vault_create(
    service: State<'_, Arc<VaultService>>,
    master_password: String,
) -> Result<StatusView, CommandError> {
    let service = Arc::clone(service.inner());
    let master_password = Zeroizing::new(master_password);
    run_blocking(move || service.create_vault(&master_password)).await
}

#[tauri::command]
pub async fn vault_unlock(
    service: State<'_, Arc<VaultService>>,
    master_password: String,
) -> Result<UnlockResult, CommandError> {
    let service = Arc::clone(service.inner());
    let master_password = Zeroizing::new(master_password);
    run_blocking(move || service.unlock(&master_password)).await
}

#[tauri::command]
pub async fn vault_unlock_biometric(
    service: State<'_, Arc<VaultService>>,
) -> Result<UnlockResult, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.unlock_biometric()).await
}

#[tauri::command]
pub async fn vault_lock(service: State<'_, Arc<VaultService>>) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.lock()).await
}

#[tauri::command]
pub async fn vault_enable_biometric_unlock(
    service: State<'_, Arc<VaultService>>,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.enable_biometric_unlock()).await
}

#[tauri::command]
pub async fn vault_disable_biometric_unlock(
    service: State<'_, Arc<VaultService>>,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || {
        service.disable_biometric_unlock();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn session_check(
    service: State<'_, Arc<VaultService>>,
) -> Result<StatusView, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || Ok(service.check_session())).await
}

#[tauri::command]
pub async fn session_touch(
    service: State<'_, Arc<VaultService>>,
) -> Result<StatusView, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || Ok(service.touch())).await
}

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
) -> Result<Vec<EntryMeta>, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.list_entries()).await
}

#[tauri::command]
pub async fn entries_search(
    service: State<'_, Arc<VaultService>>,
    query: String,
) -> Result<Vec<EntryMeta>, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.search_entries(&query)).await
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
pub async fn entry_copy_password(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.copy_password(&entry_id)).await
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
pub async fn generator_password(
    service: State<'_, Arc<VaultService>>,
    options: PasswordOptions,
) -> Result<String, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.generate_password(options)).await
}

#[tauri::command]
pub async fn generator_passphrase(
    service: State<'_, Arc<VaultService>>,
    words: usize,
) -> Result<String, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.generate_passphrase(words)).await
}

#[tauri::command]
pub async fn generator_copy(
    service: State<'_, Arc<VaultService>>,
    text: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    let text = Zeroizing::new(text);
    run_blocking(move || service.copy_generated(&text)).await
}
