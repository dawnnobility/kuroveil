use std::sync::Arc;

use tauri::State;
use vault_core::PasswordOptions;
use zeroize::Zeroizing;

use super::run_blocking;
use crate::error::CommandError;
use crate::service::VaultService;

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
