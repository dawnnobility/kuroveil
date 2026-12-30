use std::io::Read;
use std::path::Path;
use std::sync::Arc;

use tauri::State;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
use vault_core::constants::IMPORT_MAX_BYTES;
use zeroize::Zeroizing;

use super::run_blocking;
use crate::error::CommandError;
use crate::native_text::{DialogText, dialog_text};
use crate::service::{ImportPreview, ImportResult, VaultService};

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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io::Cursor;

    use tempfile::tempdir;
    use vault_core::constants::IMPORT_MAX_BYTES;

    use super::{import_preview_with, read_import_file, read_import_reader};
    use crate::commands::tests_support::{MASTER, service_in};
    use crate::native_text::dialog_text;

    const CSV_DUA_BARU: &[u8] = b"title,username,password\nBaru,citra,kedua\nLain,budi,ketiga\n";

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
}
