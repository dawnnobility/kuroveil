use std::collections::HashSet;

use thiserror::Error;

use crate::constants::IMPORT_MAX_BYTES;
use crate::key::RandomSource;
use crate::model::Entry;

mod bitwarden;
mod csv;
mod pipeline;

#[cfg(test)]
mod tests;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ImportError {
    #[error("Format berkas impor tidak didukung.")]
    Unsupported,
    #[error("Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.")]
    TooLarge,
    #[error("Berkas impor kosong.")]
    Empty,
}

impl ImportError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unsupported => "IMPORT_UNSUPPORTED",
            Self::TooLarge => "IMPORT_TOO_LARGE",
            Self::Empty => "IMPORT_EMPTY",
        }
    }

    pub fn message(&self) -> &'static str {
        match self {
            Self::Unsupported => "Format berkas impor tidak didukung.",
            Self::TooLarge => "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.",
            Self::Empty => "Berkas impor kosong.",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedImport {
    pub total_rows: usize,
    pub importable: Vec<Entry>,
    pub duplicates: usize,
    pub skipped: usize,
    pub totp_skipped: usize,
}

pub fn duplicate_key(title: &str, username: &str) -> (String, String) {
    (title.trim().to_lowercase(), username.trim().to_lowercase())
}

/// Mengurai berkas impor CSV atau JSON Bitwarden tanpa menyentuh vault.
pub fn parse_import(
    bytes: &[u8],
    existing_keys: &HashSet<(String, String)>,
    now_ms: u64,
    rng: &mut dyn RandomSource,
) -> Result<ParsedImport, ImportError> {
    if bytes.len() > IMPORT_MAX_BYTES {
        return Err(ImportError::TooLarge);
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    if bytes.iter().all(|byte| byte.is_ascii_whitespace()) {
        return Err(ImportError::Empty);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| ImportError::Unsupported)?;
    let trimmed = text.trim_start();
    if trimmed.is_empty() {
        return Err(ImportError::Empty);
    }
    if trimmed.starts_with('{') {
        bitwarden::parse_bitwarden_json(text, existing_keys, now_ms, rng)
    } else {
        csv::parse_csv_import(text, existing_keys, now_ms, rng)
    }
}
