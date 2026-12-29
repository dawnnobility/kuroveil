use std::io::{Read, Write};
use std::sync::Arc;

use tauri::State;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};
use vault_core::PasswordOptions;
use vault_core::VaultError;
use vault_core::constants::BACKUP_MAX_BYTES;
use vault_core::health::HealthReport;
use vault_core::model::{EntryFilter, EntryInput, EntryMeta, EntrySort, VaultSettings};
use zeroize::Zeroizing;

use crate::error::CommandError;
use crate::service::{SecretField, StatusView, TotpView, UnlockResult, VaultService};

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
pub async fn entry_set_favorite(
    service: State<'_, Arc<VaultService>>,
    entry_id: String,
    favorite: bool,
) -> Result<EntryMeta, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || service.set_favorite(&entry_id, favorite)).await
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

#[tauri::command]
pub async fn vault_export_backup(
    app: tauri::AppHandle,
    service: State<'_, Arc<VaultService>>,
    master_password: String,
    file_name: String,
) -> Result<Option<String>, CommandError> {
    let service = Arc::clone(service.inner());
    let master_password = Zeroizing::new(master_password);
    run_blocking(move || {
        let json = service.export_backup(&master_password)?;
        let name = sanitize_backup_name(&file_name);
        let Some(path) = app
            .dialog()
            .file()
            .set_title("Simpan cadangan terenkripsi")
            .set_file_name(&name)
            .add_filter("Cadangan Kuroveil", &["json"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        let mut file = app
            .fs()
            .open(path, options)
            .map_err(|_| CommandError::backup_write_failed())?;
        if file
            .write_all(json.as_bytes())
            .and_then(|_| file.sync_all())
            .is_err()
        {
            return Err(CommandError::backup_write_failed());
        }
        Ok(Some(name))
    })
    .await
}

#[tauri::command]
pub async fn vault_pick_backup(app: tauri::AppHandle) -> Result<Option<String>, CommandError> {
    run_blocking(move || {
        let Some(path) = app
            .dialog()
            .file()
            .set_title("Pilih berkas cadangan")
            .add_filter("Cadangan Kuroveil", &["json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let mut options = OpenOptions::new();
        options.read(true);
        let file = app
            .fs()
            .open(path, options)
            .map_err(|_| CommandError::backup_read_failed())?;
        let mut bytes = Vec::new();
        file.take((BACKUP_MAX_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| CommandError::backup_read_failed())?;
        if bytes.len() > BACKUP_MAX_BYTES {
            return Err(CommandError::from_vault(VaultError::InvalidBackup));
        }
        match String::from_utf8(bytes) {
            Ok(json) => Ok(Some(json)),
            Err(_) => Err(CommandError::from_vault(VaultError::InvalidBackup)),
        }
    })
    .await
}

#[tauri::command]
pub async fn vault_restore_backup(
    service: State<'_, Arc<VaultService>>,
    backup_json: String,
    master_password: String,
) -> Result<StatusView, CommandError> {
    let service = Arc::clone(service.inner());
    let master_password = Zeroizing::new(master_password);
    run_blocking(move || service.restore_backup(&backup_json, &master_password)).await
}

fn sanitize_backup_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .take(80)
        .collect();
    let cleaned = cleaned.trim_matches('.');
    if cleaned.is_empty() {
        return "kuroveil-cadangan.json".to_string();
    }
    if cleaned.to_ascii_lowercase().ends_with(".json") {
        cleaned.to_string()
    } else {
        format!("{cleaned}.json")
    }
}

#[cfg(test)]
mod tests {
    use super::sanitize_backup_name;

    #[test]
    fn nama_berkas_cadangan_dibersihkan_dan_dipaksa_json() {
        assert_eq!(
            sanitize_backup_name("kuroveil-cadangan-20261229.json"),
            "kuroveil-cadangan-20261229.json"
        );
        assert_eq!(sanitize_backup_name("../../etc/passwd"), "etcpasswd.json");
        assert_eq!(sanitize_backup_name(""), "kuroveil-cadangan.json");
        assert_eq!(sanitize_backup_name("..."), "kuroveil-cadangan.json");
        assert_eq!(sanitize_backup_name("cadangan"), "cadangan.json");
        assert_eq!(sanitize_backup_name("a\\b/c:d"), "abcd.json");
    }
}
