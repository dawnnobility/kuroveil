use std::io::{Read, Write};
use std::path::Path;
use std::sync::Arc;

use tauri::State;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
use vault_core::constants::BACKUP_MAX_BYTES;
use vault_core::VaultError;
use zeroize::Zeroizing;

use super::run_blocking;
use crate::error::CommandError;
use crate::native_text::{DialogText, dialog_text};
use crate::service::{BackupCheck, RestoreMode, RestoreOutcome, VaultService};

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

    use crate::commands::tests_support::{MASTER, service_in};
    use crate::error::CommandError;
    use crate::native_text::{DialogText, dialog_text};
    use crate::service::{BackupCheck, RestoreMode, RestoreOutcome};

    use super::{
        export_backup_with, pick_backup_with, restore_backup_with, sanitize_backup_name,
        verify_backup_with, write_backup_atomically,
    };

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
        let dir = tempfile::tempdir().unwrap();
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
