use thiserror::Error;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum VaultError {
    #[error("Kata sandi induk salah atau berkas rusak.")]
    InvalidCredentials,
    #[error("Brankas terkunci.")]
    Locked,
    #[error("Verifikasi sidik jari diperlukan.")]
    VerificationRequired,
    #[error("Brankas sudah ada.")]
    AlreadyExists,
    #[error("Brankas belum dibuat.")]
    NotFound,
    #[error("Entri tidak ditemukan.")]
    EntryNotFound,
    #[error("{0}")]
    InvalidEntry(String),
    #[error("Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi.")]
    InvalidMasterPassword,
    #[error("Parameter kunci tidak didukung.")]
    UnsupportedKdf,
    #[error("Versi skema brankas tidak didukung.")]
    UnsupportedSchema,
    #[error("Gagal menyimpan brankas.")]
    StorageFailed,
    #[error("Berkas cadangan tidak valid.")]
    InvalidBackup,
    #[error("Terlalu banyak percobaan. Coba lagi dalam {0} detik.")]
    TooManyAttempts(u64),
    #[error("Terjadi kesalahan internal.")]
    Internal,
}

impl VaultError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidCredentials => "INVALID_CREDENTIALS",
            Self::Locked => "LOCKED",
            Self::VerificationRequired => "VERIFICATION_REQUIRED",
            Self::AlreadyExists => "ALREADY_EXISTS",
            Self::NotFound => "NOT_FOUND",
            Self::EntryNotFound => "ENTRY_NOT_FOUND",
            Self::InvalidEntry(_) => "INVALID_ENTRY",
            Self::InvalidMasterPassword => "INVALID_MASTER_PASSWORD",
            Self::UnsupportedKdf => "UNSUPPORTED_KDF",
            Self::UnsupportedSchema => "UNSUPPORTED_SCHEMA",
            Self::StorageFailed => "STORAGE_FAILED",
            Self::InvalidBackup => "INVALID_BACKUP",
            Self::TooManyAttempts(_) => "TOO_MANY_ATTEMPTS",
            Self::Internal => "INTERNAL",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::VaultError;

    #[test]
    fn kode_dan_pesan_galat_sesuai_kontrak() {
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
            assert_eq!(err.code(), code);
            assert_eq!(err.to_string(), message);
        }

        let entry = VaultError::InvalidEntry("Judul wajib diisi.".to_string());
        assert_eq!(entry.code(), "INVALID_ENTRY");
        assert_eq!(entry.to_string(), "Judul wajib diisi.");
    }
}
