use std::io::{Read, Write};
use std::path::Path;
use std::sync::Arc;

use tauri::State;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
use vault_core::constants::{BACKUP_MAX_BYTES, IMPORT_MAX_BYTES};
use vault_core::health::HealthReport;
use vault_core::model::{
    EntryFilter, EntryInput, EntryMeta, EntrySort, PasswordHistoryItem, TotpInput, VaultSettings,
};
use vault_core::{PasswordOptions, VaultError, parse_otpauth as parse_otpauth_core};
use zeroize::Zeroizing;

use crate::error::CommandError;
use crate::native_text::{DialogText, dialog_text};
use crate::service::{
    AutofillStatus, BackupCheck, ImportPreview, ImportResult, RestoreMode, RestoreOutcome,
    SecretField, StatusView, TotpView, UnlockResult, VaultService,
};

async fn run_blocking<T, F>(task: F) -> Result<T, CommandError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, CommandError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|_| CommandError::internal())?
}

fn read_import_reader<R: Read>(reader: R) -> Result<Vec<u8>, CommandError> {
    let mut bytes = Vec::new();
    reader
        .take((IMPORT_MAX_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| CommandError::import_read_failed())?;
    Ok(bytes)
}

fn read_import_file(path: &Path) -> Result<Vec<u8>, CommandError> {
    let metadata = std::fs::metadata(path).map_err(|_| CommandError::import_read_failed())?;
    if !metadata.is_file() {
        return Err(CommandError::import_read_failed());
    }
    let file = std::fs::File::open(path).map_err(|_| CommandError::import_read_failed())?;
    read_import_reader(file)
}

fn read_import_target(
    app: &tauri::AppHandle,
    target: FilePath,
) -> Result<Vec<u8>, CommandError> {
    match target.clone().into_path() {
        Ok(path) => read_import_file(&path),
        Err(_) => {
            let mut options = OpenOptions::new();
            options.read(true);
            let file = app
                .fs()
                .open(target, options)
                .map_err(|_| CommandError::import_read_failed())?;
            read_import_reader(file)
        }
    }
}

fn import_preview_with<T, Pick, ReadBytes>(
    service: &VaultService,
    language: &str,
    pick: Pick,
    read_bytes: ReadBytes,
) -> Result<Option<ImportPreview>, CommandError>
where
    Pick: FnOnce(DialogText) -> Option<T>,
    ReadBytes: FnOnce(T) -> Result<Vec<u8>, CommandError>,
{
    service.ensure_unlocked()?;
    let text = dialog_text(language);
    let Some(target) = pick(text) else {
        return Ok(None);
    };
    let bytes = read_bytes(target)?;
    service.preview_import(&bytes).map(Some)
}

fn export_backup_with<Seal, Pick, T, WriteBytes>(
    seal: Seal,
    file_name: &str,
    language: &str,
    pick: Pick,
    write_bytes: WriteBytes,
) -> Result<Option<String>, CommandError>
where
    Seal: FnOnce() -> Result<String, CommandError>,
    Pick: FnOnce(DialogText, &str) -> Option<T>,
    WriteBytes: FnOnce(T, &[u8]) -> Result<(), CommandError>,
{
    let json = seal()?;
    let name = sanitize_backup_name(file_name);
    let text = dialog_text(language);
    let Some(target) = pick(text, &name) else {
        return Ok(None);
    };
    write_bytes(target, json.as_bytes())?;
    Ok(Some(name))
}

fn pick_backup_with<T, Pick>(language: &str, pick: Pick) -> Option<T>
where
    Pick: FnOnce(DialogText) -> Option<T>,
{
    pick(dialog_text(language))
}

fn parse_otpauth_uri(uri: &str) -> Result<TotpInput, CommandError> {
    parse_otpauth_core(uri).map_err(CommandError::from_vault)
}

fn verify_backup_with(
    service: &VaultService,
    backup_json: &str,
    master_password: &str,
) -> Result<BackupCheck, CommandError> {
    service.verify_backup(backup_json, master_password)
}

fn restore_backup_with(
    service: &VaultService,
    backup_json: &str,
    master_password: &str,
    mode: RestoreMode,
) -> Result<RestoreOutcome, CommandError> {
    service.restore_backup(backup_json, master_password, mode)
}

fn native_set_language_with(
    service: &VaultService,
    language: &str,
) -> Result<(), CommandError> {
    service.set_native_language(language)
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
    language: String,
) -> Result<Option<String>, CommandError> {
    let service = Arc::clone(service.inner());
    let master_password = Zeroizing::new(master_password);
    run_blocking(move || {
        export_backup_with(
            || service.export_backup(&master_password),
            &file_name,
            &language,
            |text, name| {
                app.dialog()
                    .file()
                    .set_title(text.export_title)
                    .set_file_name(name)
                    .add_filter(text.export_filter, &["json"])
                    .blocking_save_file()
            },
            |target, bytes| match target.clone().into_path() {
                Ok(path) => write_backup_atomically(&path, bytes)
                    .map_err(|_| CommandError::backup_write_failed()),
                Err(_) => write_backup_to_uri(&app, target, bytes),
            },
        )
    })
    .await
}

fn write_backup_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let file_name = path.file_name().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "nama berkas kosong")
    })?;
    let mut temp_name = file_name.to_os_string();
    temp_name.push(".part");
    let temp_path = parent.join(temp_name);

    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&temp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temp_path, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp_path);
    }
    result
}

fn write_backup_to_uri(
    app: &tauri::AppHandle,
    target: FilePath,
    bytes: &[u8],
) -> Result<(), CommandError> {
    let mut probe_options = OpenOptions::new();
    probe_options.read(true);
    let mut probe = app
        .fs()
        .open(target.clone(), probe_options)
        .map_err(|_| CommandError::backup_write_failed())?;
    let mut first = [0u8; 1];
    let has_content = probe
        .read(&mut first)
        .map_err(|_| CommandError::backup_write_failed())?
        > 0;
    drop(probe);
    if has_content {
        return Err(CommandError::backup_target_not_empty());
    }

    let mut write_options = OpenOptions::new();
    write_options.write(true);
    let mut file = app
        .fs()
        .open(target, write_options)
        .map_err(|_| CommandError::backup_write_failed())?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| CommandError::backup_write_failed())
}

#[tauri::command]
pub async fn vault_pick_backup(
    app: tauri::AppHandle,
    language: String,
) -> Result<Option<String>, CommandError> {
    run_blocking(move || {
        let Some(path) = pick_backup_with(&language, |text| {
            app.dialog()
                .file()
                .set_title(text.backup_pick_title)
                .add_filter(text.export_filter, &["json"])
                .blocking_pick_file()
        }) else {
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
pub async fn vault_verify_backup(
    service: State<'_, Arc<VaultService>>,
    backup_json: String,
    master_password: String,
) -> Result<BackupCheck, CommandError> {
    let service = Arc::clone(service.inner());
    let master_password = Zeroizing::new(master_password);
    run_blocking(move || verify_backup_with(&service, &backup_json, &master_password)).await
}

#[tauri::command]
pub async fn vault_restore_backup(
    service: State<'_, Arc<VaultService>>,
    backup_json: String,
    master_password: String,
    mode: RestoreMode,
) -> Result<RestoreOutcome, CommandError> {
    let service = Arc::clone(service.inner());
    let master_password = Zeroizing::new(master_password);
    run_blocking(move || {
        restore_backup_with(&service, &backup_json, &master_password, mode)
    })
    .await
}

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

#[tauri::command]
pub async fn native_set_language(
    service: State<'_, Arc<VaultService>>,
    language: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || native_set_language_with(&service, &language)).await
}

#[tauri::command]
pub async fn import_preview(
    app: tauri::AppHandle,
    service: State<'_, Arc<VaultService>>,
    language: String,
) -> Result<Option<ImportPreview>, CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || {
        import_preview_with(
            &service,
            &language,
            |text| {
                app.dialog()
                    .file()
                    .set_title(text.import_title)
                    .add_filter(text.import_filter, &["csv", "json"])
                    .blocking_pick_file()
            },
            |target| read_import_target(&app, target),
        )
    })
    .await
}

#[tauri::command]
pub async fn import_apply(
    service: State<'_, Arc<VaultService>>,
    token: String,
    master_password: String,
) -> Result<ImportResult, CommandError> {
    let service = Arc::clone(service.inner());
    let master_password = Zeroizing::new(master_password);
    run_blocking(move || service.apply_import(&token, &master_password)).await
}

#[tauri::command]
pub async fn import_cancel(
    service: State<'_, Arc<VaultService>>,
    token: String,
) -> Result<(), CommandError> {
    let service = Arc::clone(service.inner());
    run_blocking(move || {
        service.cancel_import(&token);
        Ok(())
    })
    .await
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
    use std::fs;
    use std::io::Cursor;
    use std::sync::Arc;

    use tempfile::tempdir;
    use vault_core::constants::{IMPORT_MAX_BYTES, KDF_FLOOR_M_KIB, KDF_FLOOR_T};
    use vault_core::crypto::KdfCost;
    use vault_core::model::TotpInput;

    use super::{
        export_backup_with, import_preview_with, native_set_language_with, parse_otpauth_uri,
        pick_backup_with, read_import_file, read_import_reader, restore_backup_with,
        sanitize_backup_name, verify_backup_with, write_backup_atomically,
    };
    use crate::clock::SystemClock;
    use crate::error::CommandError;
    use crate::native_text::{DialogText, dialog_text};
    use crate::service::{
        BackupCheck, BiometricGate, ClipboardWriter, KdfChoice, RestoreMode, RestoreOutcome,
        VaultService,
    };

    const MASTER: &str = "kata-sandi-induk-uji";
    const SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    const CSV_DUA_BARU: &[u8] = b"title,username,password\nBaru,citra,kedua\nLain,budi,ketiga\n";

    struct NoBiometric;

    impl BiometricGate for NoBiometric {
        fn verify_presence(&self) -> Result<(), ()> {
            Err(())
        }

        fn encrypt_dek(&self, _plaintext: &str) -> Result<String, ()> {
            Err(())
        }

        fn decrypt_dek(&self, _ciphertext: &str) -> Result<String, ()> {
            Err(())
        }
    }

    struct NoClipboard;

    impl ClipboardWriter for NoClipboard {
        fn write_secret(&self, _text: &str) -> Result<(), ()> {
            Ok(())
        }

        fn read_text(&self) -> Result<String, ()> {
            Ok(String::new())
        }

        fn clear(&self) {}
    }

    fn service_in(dir: &tempfile::TempDir) -> VaultService {
        VaultService::new(
            dir.path().to_path_buf(),
            Arc::new(SystemClock),
            Arc::new(NoBiometric),
            Arc::new(NoClipboard),
            KdfChoice::Fixed(KdfCost {
                m_cost_kib: KDF_FLOOR_M_KIB,
                t_cost: KDF_FLOOR_T,
                p_cost: 1,
            }),
        )
    }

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

    #[test]
    fn ekspor_menulis_lewat_berkas_sementara_lalu_mengganti_tujuan() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("kuroveil-cadangan.json");
        let temp = dir.path().join("kuroveil-cadangan.json.part");
        fs::write(&target, "isi lama").unwrap();

        write_backup_atomically(&target, b"isi baru").unwrap();

        assert_eq!(fs::read(&target).unwrap(), b"isi baru");
        assert!(!temp.exists());
    }

    #[test]
    fn ekspor_gagal_mengganti_tujuan_tidak_merusak_tujuan_lama() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("kuroveil-cadangan.json");
        let temp = dir.path().join("kuroveil-cadangan.json.part");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("penanda"), "tetap").unwrap();

        assert!(write_backup_atomically(&target, b"isi baru").is_err());

        assert_eq!(fs::read(target.join("penanda")).unwrap(), b"tetap");
        assert!(!temp.exists());
    }

    #[test]
    fn read_import_file_membaca_maksimal_satu_byte_lebih_dan_galat() {
        let dir = tempdir().unwrap();
        let small = dir.path().join("kecil.csv");
        fs::write(&small, b"a,b\n1,2\n").unwrap();
        assert_eq!(read_import_file(&small).unwrap(), b"a,b\n1,2\n");

        let big = dir.path().join("besar.csv");
        fs::write(&big, vec![b'x'; IMPORT_MAX_BYTES + 5]).unwrap();
        assert_eq!(read_import_file(&big).unwrap().len(), IMPORT_MAX_BYTES + 1);
        let from_reader =
            read_import_reader(Cursor::new(vec![b'y'; IMPORT_MAX_BYTES + 5])).unwrap();
        assert_eq!(from_reader.len(), IMPORT_MAX_BYTES + 1);

        let missing = dir.path().join("tidak-ada.csv");
        for path in [missing, dir.path().to_path_buf()] {
            let error = read_import_file(&path).unwrap_err();
            assert_eq!(error.code, "IMPORT_READ_FAILED");
            assert_eq!(error.message, "Gagal membaca berkas impor.");
        }
    }

    #[test]
    fn import_preview_with_cek_sesi_sebelum_dialog_dan_setelah_baca() {
        let dir = tempdir().unwrap();
        let service = service_in(&dir);
        let mut picked = false;
        let error = import_preview_with(
            &service,
            "id",
            |_| {
                picked = true;
                Some(())
            },
            |_| Ok(b"x".to_vec()),
        )
        .unwrap_err();
        assert_eq!(error.code, "LOCKED");
        assert!(!picked);

        service.create_vault(MASTER).unwrap();
        let mut seen = None;
        let result = import_preview_with(
            &service,
            "en",
            |text| {
                seen = Some(text);
                None::<()>
            },
            |_| unreachable!(),
        )
        .unwrap();
        assert!(result.is_none());
        let text = seen.unwrap();
        assert_eq!(text, dialog_text("en"));
        assert_eq!(text.import_title, "Choose import file");
        assert_eq!(text.import_filter, "CSV or JSON files");

        let preview = import_preview_with(
            &service,
            "id",
            |_| Some("berkas".to_string()),
            |target| {
                assert_eq!(target, "berkas");
                Ok(CSV_DUA_BARU.to_vec())
            },
        )
        .unwrap()
        .unwrap();
        assert_eq!(preview.token.len(), 32);
        assert_eq!(preview.total_rows, 2);
        assert_eq!(preview.importable, 2);
        assert_eq!(preview.duplicates, 0);
        assert_eq!(preview.skipped, 0);
        assert_eq!(preview.totp_skipped, 0);

        let error = import_preview_with(
            &service,
            "id",
            |_| {
                service.lock().unwrap();
                Some(())
            },
            |_| Ok(CSV_DUA_BARU.to_vec()),
        )
        .unwrap_err();
        assert_eq!(error.code, "LOCKED");
    }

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

    #[test]
    fn vault_export_backup_memakai_dialog_bahasa_dan_nama_bersih() {
        let json = r#"{"format":"kuroveil-backup"}"#;
        let mut seen = None;
        let mut written: Option<(String, Vec<u8>)> = None;
        let result = export_backup_with(
            || Ok(json.to_string()),
            "../../etc/passwd",
            "en",
            |text, name| {
                seen = Some((text, name.to_string()));
                Some("tujuan.json".to_string())
            },
            |target, bytes| {
                written = Some((target, bytes.to_vec()));
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(result.as_deref(), Some("etcpasswd.json"));
        let (text, name) = seen.unwrap();
        assert_eq!(text, dialog_text("en"));
        assert_eq!(text.export_title, "Save encrypted backup");
        assert_eq!(text.export_filter, "Kuroveil backup");
        assert_eq!(name, "etcpasswd.json");
        let (target, bytes) = written.unwrap();
        assert_eq!(target, "tujuan.json");
        assert_eq!(bytes, json.as_bytes());

        let mut written = false;
        let result = export_backup_with(
            || Ok(json.to_string()),
            "cadangan",
            "id",
            |text, name| {
                assert_eq!(text, dialog_text("id"));
                assert_eq!(text.export_title, "Simpan cadangan terenkripsi");
                assert_eq!(text.export_filter, "Cadangan Kuroveil");
                assert_eq!(name, "cadangan.json");
                None::<()>
            },
            |_, _| {
                written = true;
                Ok(())
            },
        )
        .unwrap();
        assert!(result.is_none());
        assert!(!written);

        let mut picked = false;
        let error = export_backup_with(
            || Err(CommandError::storage()),
            "cadangan",
            "id",
            |_, _| {
                picked = true;
                Some(())
            },
            |_, _| Ok(()),
        )
        .unwrap_err();
        assert_eq!(error.code, "STORAGE_FAILED");
        assert!(!picked);

        let error = export_backup_with(
            || Ok(json.to_string()),
            "cadangan",
            "id",
            |_, _| Some(()),
            |_, _| Err(CommandError::backup_write_failed()),
        )
        .unwrap_err();
        assert_eq!(error.code, "BACKUP_WRITE_FAILED");
    }

    #[test]
    fn vault_pick_backup_memakai_judul_dan_filter_bahasa() {
        let mut seen = None;
        let picked = pick_backup_with("en", |text| {
            seen = Some(text);
            Some("berkas".to_string())
        });
        assert_eq!(picked.as_deref(), Some("berkas"));
        let text = seen.unwrap();
        assert_eq!(
            text,
            DialogText {
                backup_pick_title: "Choose backup file",
                export_filter: "Kuroveil backup",
                ..dialog_text("en")
            }
        );

        let mut seen = None;
        let picked = pick_backup_with::<(), _>("id", |text| {
            seen = Some(text);
            None
        });
        assert!(picked.is_none());
        let text = seen.unwrap();
        assert_eq!(text.backup_pick_title, "Pilih berkas cadangan");
        assert_eq!(text.export_filter, "Cadangan Kuroveil");
        assert_eq!(text.import_title, "Pilih berkas impor");
    }

    #[test]
    fn vault_verify_dan_restore_backup_meneruskan_argumen_mode() {
        let dir = tempdir().unwrap();
        let service = service_in(&dir);
        service.create_vault(MASTER).unwrap();
        let backup = service.export_backup(MASTER).unwrap();

        let error = verify_backup_with(&service, "{}", MASTER).unwrap_err();
        assert_eq!(error.code, "INVALID_BACKUP");
        let error = verify_backup_with(&service, &backup, "salah-sandi-induk").unwrap_err();
        assert_eq!(error.code, "INVALID_CREDENTIALS");
        let check = verify_backup_with(&service, &backup, MASTER).unwrap();
        assert_eq!(
            check,
            BackupCheck {
                entries: 0,
                schema: 3,
                same_vault: true,
            }
        );

        service.lock().unwrap();
        let error =
            restore_backup_with(&service, &backup, MASTER, RestoreMode::Merge).unwrap_err();
        assert_eq!(error.code, "LOCKED");
        match restore_backup_with(&service, &backup, MASTER, RestoreMode::Replace).unwrap() {
            RestoreOutcome::Replace { status } => {
                assert!(status.has_vault);
                assert!(status.unlocked);
            }
            other => panic!("hasil tidak terduga: {other:?}"),
        }
        let outcome = restore_backup_with(&service, &backup, MASTER, RestoreMode::Merge).unwrap();
        assert_eq!(
            outcome,
            RestoreOutcome::Merge {
                added: 0,
                updated: 0,
                unchanged: 0,
            }
        );
    }
}
