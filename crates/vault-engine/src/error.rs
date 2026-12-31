use serde::Serialize;
use vault_core::sync::SyncError;
use vault_core::{ImportError, VaultError};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CommandError {
    pub code: String,
    pub message: String,
    #[serde(rename = "retryAfterSeconds", skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<u64>,
}

impl CommandError {
    fn fixed(code: &str, message: &str) -> Self {
        Self {
            code: code.to_string(),
            message: message.to_string(),
            retry_after_seconds: None,
        }
    }

    pub fn from_vault(error: VaultError) -> Self {
        let code = error.code().to_string();
        let message = error.to_string();
        let retry_after_seconds = match error {
            VaultError::TooManyAttempts(seconds) => Some(seconds),
            _ => None,
        };
        Self {
            code,
            message,
            retry_after_seconds,
        }
    }

    pub fn storage() -> Self {
        Self::fixed("STORAGE_FAILED", "Gagal menyimpan brankas.")
    }

    pub fn biometric_failed() -> Self {
        Self::fixed(
            "BIOMETRIC_FAILED",
            "Verifikasi sidik jari gagal atau dibatalkan.",
        )
    }

    pub fn biometric_not_enabled() -> Self {
        Self::fixed(
            "BIOMETRIC_NOT_ENABLED",
            "Buka dengan sidik jari belum diaktifkan.",
        )
    }

    pub fn clipboard_failed() -> Self {
        Self::fixed("CLIPBOARD_FAILED", "Gagal menulis ke papan klip.")
    }

    pub fn backup_write_failed() -> Self {
        Self::fixed("BACKUP_WRITE_FAILED", "Gagal menulis berkas cadangan.")
    }

    pub fn backup_target_not_empty() -> Self {
        Self::fixed(
            "BACKUP_TARGET_NOT_EMPTY",
            "Berkas tujuan sudah berisi data. Pilih nama lain.",
        )
    }

    pub fn backup_read_failed() -> Self {
        Self::fixed("BACKUP_READ_FAILED", "Gagal membaca berkas cadangan.")
    }

    pub fn internal() -> Self {
        Self::fixed("INTERNAL", "Terjadi kesalahan internal.")
    }

    pub fn from_import(error: ImportError) -> Self {
        Self {
            code: error.code().to_string(),
            message: error.message().to_string(),
            retry_after_seconds: None,
        }
    }

    pub fn import_read_failed() -> Self {
        Self::fixed("IMPORT_READ_FAILED", "Gagal membaca berkas impor.")
    }

    pub fn import_session_expired() -> Self {
        Self::fixed(
            "IMPORT_SESSION_EXPIRED",
            "Sesi impor sudah berakhir. Pilih ulang berkas.",
        )
    }

    pub fn site_open_failed() -> Self {
        Self::fixed("SITE_OPEN_FAILED", "Tidak bisa membuka situs.")
    }

    pub fn autofill_settings_failed() -> Self {
        Self::fixed(
            "AUTOFILL_SETTINGS_FAILED",
            "Tidak bisa membuka pengaturan isi otomatis.",
        )
    }

    pub fn sync_code_invalid() -> Self {
        Self::fixed("SYNC_CODE_INVALID", "Kode Penghubung tidak valid.")
    }

    pub fn sync_unauthorized() -> Self {
        Self::fixed(
            "SYNC_UNAUTHORIZED",
            "Kode Penghubung sudah tidak berlaku di cloud.",
        )
    }

    pub fn sync_offline() -> Self {
        Self::fixed(
            "SYNC_OFFLINE",
            "Tidak bisa terhubung ke cloud. Periksa koneksi internet.",
        )
    }

    pub fn sync_rejected() -> Self {
        Self::fixed("SYNC_REJECTED", "Cloud menolak permintaan sinkronisasi.")
    }

    pub fn sync_busy() -> Self {
        Self::fixed("SYNC_BUSY", "Sinkronisasi sedang berjalan.")
    }

    pub fn sync_conflict() -> Self {
        Self::fixed(
            "SYNC_CONFLICT",
            "Sinkronisasi tetap bentrok setelah beberapa percobaan.",
        )
    }

    pub fn sync_cloud_unreadable() -> Self {
        Self::fixed(
            "SYNC_CLOUD_UNREADABLE",
            "Brankas di cloud tidak bisa dibuka dengan kunci ini.",
        )
    }

    pub fn sync_cloud_mismatch() -> Self {
        Self::fixed(
            "SYNC_CLOUD_MISMATCH",
            "Brankas di cloud berasal dari brankas lain.",
        )
    }

    pub fn sync_active() -> Self {
        Self::fixed(
            "SYNC_ACTIVE",
            "Matikan sinkronisasi sebelum mengganti isi brankas.",
        )
    }

    pub fn master_password_conflict() -> Self {
        Self::fixed(
            "MASTER_PASSWORD_CONFLICT",
            "Kata sandi induk berubah di dua perangkat. Pilih yang dipertahankan.",
        )
    }

    pub fn from_sync(error: SyncError) -> Self {
        match error {
            SyncError::CodeInvalid | SyncError::KeyInvalid => Self::sync_code_invalid(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::CommandError;
    use vault_core::VaultError;

    #[test]
    fn from_vault_memetakan_semua_varian_ke_kode_dan_pesan() {
        let cases: [(VaultError, &str, &str); 13] = [
            (
                VaultError::InvalidCredentials,
                "INVALID_CREDENTIALS",
                "Kata sandi induk salah atau berkas rusak.",
            ),
            (VaultError::Locked, "LOCKED", "Brankas terkunci."),
            (
                VaultError::VerificationRequired,
                "VERIFICATION_REQUIRED",
                "Verifikasi sidik jari diperlukan.",
            ),
            (
                VaultError::AlreadyExists,
                "ALREADY_EXISTS",
                "Brankas sudah ada.",
            ),
            (
                VaultError::NotFound,
                "NOT_FOUND",
                "Brankas belum dibuat.",
            ),
            (
                VaultError::EntryNotFound,
                "ENTRY_NOT_FOUND",
                "Entri tidak ditemukan.",
            ),
            (
                VaultError::InvalidMasterPassword,
                "INVALID_MASTER_PASSWORD",
                "Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi.",
            ),
            (
                VaultError::UnsupportedKdf,
                "UNSUPPORTED_KDF",
                "Parameter kunci tidak didukung.",
            ),
            (
                VaultError::UnsupportedSchema,
                "UNSUPPORTED_SCHEMA",
                "Versi skema brankas tidak didukung.",
            ),
            (
                VaultError::StorageFailed,
                "STORAGE_FAILED",
                "Gagal menyimpan brankas.",
            ),
            (
                VaultError::InvalidBackup,
                "INVALID_BACKUP",
                "Berkas cadangan tidak valid.",
            ),
            (
                VaultError::TooManyAttempts(2),
                "TOO_MANY_ATTEMPTS",
                "Terlalu banyak percobaan. Coba lagi dalam 2 detik.",
            ),
            (
                VaultError::Internal,
                "INTERNAL",
                "Terjadi kesalahan internal.",
            ),
        ];

        for (err, code, message) in cases {
            let mapped = CommandError::from_vault(err);
            assert_eq!(mapped.code, code);
            assert_eq!(mapped.message, message);
        }

        let entry =
            CommandError::from_vault(VaultError::InvalidEntry("Judul wajib diisi.".to_string()));
        assert_eq!(entry.code, "INVALID_ENTRY");
        assert_eq!(entry.message, "Judul wajib diisi.");
    }

    #[test]
    fn konstruktor_memakai_kode_dan_pesan_tetap() {
        assert_eq!(
            CommandError::storage(),
            CommandError {
                code: "STORAGE_FAILED".to_string(),
                message: "Gagal menyimpan brankas.".to_string(),
                retry_after_seconds: None,
            }
        );
        assert_eq!(
            CommandError::biometric_failed(),
            CommandError {
                code: "BIOMETRIC_FAILED".to_string(),
                message: "Verifikasi sidik jari gagal atau dibatalkan.".to_string(),
                retry_after_seconds: None,
            }
        );
        assert_eq!(
            CommandError::biometric_not_enabled(),
            CommandError {
                code: "BIOMETRIC_NOT_ENABLED".to_string(),
                message: "Buka dengan sidik jari belum diaktifkan.".to_string(),
                retry_after_seconds: None,
            }
        );
        assert_eq!(
            CommandError::clipboard_failed(),
            CommandError {
                code: "CLIPBOARD_FAILED".to_string(),
                message: "Gagal menulis ke papan klip.".to_string(),
                retry_after_seconds: None,
            }
        );
        assert_eq!(
            CommandError::backup_write_failed(),
            CommandError {
                code: "BACKUP_WRITE_FAILED".to_string(),
                message: "Gagal menulis berkas cadangan.".to_string(),
                retry_after_seconds: None,
            }
        );
        assert_eq!(
            CommandError::backup_target_not_empty(),
            CommandError {
                code: "BACKUP_TARGET_NOT_EMPTY".to_string(),
                message: "Berkas tujuan sudah berisi data. Pilih nama lain.".to_string(),
                retry_after_seconds: None,
            }
        );
        assert_eq!(
            CommandError::backup_read_failed(),
            CommandError {
                code: "BACKUP_READ_FAILED".to_string(),
                message: "Gagal membaca berkas cadangan.".to_string(),
                retry_after_seconds: None,
            }
        );
        assert_eq!(
            CommandError::internal(),
            CommandError {
                code: "INTERNAL".to_string(),
                message: "Terjadi kesalahan internal.".to_string(),
                retry_after_seconds: None,
            }
        );
    }

    #[test]
    fn from_import_memetakan_tiga_galat_impor() {
        use vault_core::ImportError;

        let cases = [
            (
                ImportError::Unsupported,
                "IMPORT_UNSUPPORTED",
                "Format berkas impor tidak didukung.",
            ),
            (
                ImportError::TooLarge,
                "IMPORT_TOO_LARGE",
                "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.",
            ),
            (
                ImportError::Empty,
                "IMPORT_EMPTY",
                "Berkas impor kosong.",
            ),
        ];
        for (error, code, message) in cases {
            let mapped = CommandError::from_import(error);
            assert_eq!(mapped.code, code);
            assert_eq!(mapped.message, message);
            assert_eq!(mapped.retry_after_seconds, None);
        }
    }

    #[test]
    fn helper_kode_baru_memakai_pesan_tabel_desain() {
        let cases = [
            (
                CommandError::import_read_failed(),
                "IMPORT_READ_FAILED",
                "Gagal membaca berkas impor.",
            ),
            (
                CommandError::import_session_expired(),
                "IMPORT_SESSION_EXPIRED",
                "Sesi impor sudah berakhir. Pilih ulang berkas.",
            ),
            (
                CommandError::site_open_failed(),
                "SITE_OPEN_FAILED",
                "Tidak bisa membuka situs.",
            ),
            (
                CommandError::autofill_settings_failed(),
                "AUTOFILL_SETTINGS_FAILED",
                "Tidak bisa membuka pengaturan isi otomatis.",
            ),
        ];
        for (error, code, message) in cases {
            assert_eq!(error.code, code);
            assert_eq!(error.message, message);
            assert_eq!(
                serde_json::to_value(&error).unwrap(),
                serde_json::json!({"code": code, "message": message})
            );
        }
    }

    #[test]
    fn helper_kode_sync_dan_from_sync_memakai_pesan_tabel_desain() {
        let cases = [
            (
                CommandError::sync_code_invalid(),
                "SYNC_CODE_INVALID",
                "Kode Penghubung tidak valid.",
            ),
            (
                CommandError::sync_unauthorized(),
                "SYNC_UNAUTHORIZED",
                "Kode Penghubung sudah tidak berlaku di cloud.",
            ),
            (
                CommandError::sync_offline(),
                "SYNC_OFFLINE",
                "Tidak bisa terhubung ke cloud. Periksa koneksi internet.",
            ),
            (
                CommandError::sync_rejected(),
                "SYNC_REJECTED",
                "Cloud menolak permintaan sinkronisasi.",
            ),
            (
                CommandError::sync_busy(),
                "SYNC_BUSY",
                "Sinkronisasi sedang berjalan.",
            ),
            (
                CommandError::sync_conflict(),
                "SYNC_CONFLICT",
                "Sinkronisasi tetap bentrok setelah beberapa percobaan.",
            ),
            (
                CommandError::sync_cloud_unreadable(),
                "SYNC_CLOUD_UNREADABLE",
                "Brankas di cloud tidak bisa dibuka dengan kunci ini.",
            ),
            (
                CommandError::sync_cloud_mismatch(),
                "SYNC_CLOUD_MISMATCH",
                "Brankas di cloud berasal dari brankas lain.",
            ),
            (
                CommandError::sync_active(),
                "SYNC_ACTIVE",
                "Matikan sinkronisasi sebelum mengganti isi brankas.",
            ),
            (
                CommandError::master_password_conflict(),
                "MASTER_PASSWORD_CONFLICT",
                "Kata sandi induk berubah di dua perangkat. Pilih yang dipertahankan.",
            ),
        ];
        for (error, code, message) in cases {
            assert_eq!(error.code, code);
            assert_eq!(error.message, message);
            assert_eq!(error.retry_after_seconds, None);
            assert_eq!(
                serde_json::to_value(&error).unwrap(),
                serde_json::json!({"code": code, "message": message})
            );
        }

        use vault_core::sync::SyncError;
        for error in [SyncError::CodeInvalid, SyncError::KeyInvalid] {
            assert_eq!(CommandError::from_sync(error), CommandError::sync_code_invalid());
        }
    }

    #[test]
    fn command_error_berserialisasi_dengan_field_code_dan_message() {
        let value = serde_json::to_value(CommandError::clipboard_failed()).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "code": "CLIPBOARD_FAILED",
                "message": "Gagal menulis ke papan klip.",
            })
        );

        let throttle = serde_json::to_value(CommandError::from_vault(
            VaultError::TooManyAttempts(8),
        ))
        .unwrap();
        assert_eq!(
            throttle,
            serde_json::json!({
                "code": "TOO_MANY_ATTEMPTS",
                "message": "Terlalu banyak percobaan. Coba lagi dalam 8 detik.",
                "retryAfterSeconds": 8,
            })
        );
    }
}
