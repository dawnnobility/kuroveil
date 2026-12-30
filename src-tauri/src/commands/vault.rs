use std::sync::Arc;

use tauri::State;
use zeroize::Zeroizing;

use super::run_blocking;
use crate::error::CommandError;
use crate::service::{StatusView, UnlockResult, VaultService};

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
pub async fn biometric_available(
    service: State<'_, Arc<VaultService>>,
) -> Result<bool, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || Ok(service.biometric_available())).await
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
