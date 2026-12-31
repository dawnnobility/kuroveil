#![forbid(unsafe_code)]

pub mod autofill;
pub mod calibration;
pub mod constants;
pub mod crypto;
pub mod envelope;
pub mod error;
pub mod generator;
pub mod health;
pub mod import;
pub mod key;
pub mod merge;
pub mod model;
pub mod otpauth;
pub mod search;
pub mod session;
pub mod sync;
pub mod throttle;
pub mod totp;
pub mod url;
mod validation;

pub use autofill::autofill_candidates;
pub use error::VaultError;
pub use generator::{
    PasswordOptions, eff_wordlist, generate_passphrase, generate_password, uniform_index,
};
pub use import::{ImportError, ParsedImport, duplicate_key, parse_import};
pub use merge::{MergeOutcome, merge_vaults};
pub use model::{CardFields, EntryKind, PasswordHistoryItem, SecretField};
pub use otpauth::parse_otpauth;
pub use session::{LockOutcome, LockReason, Session};
pub use url::{domains_match, host_from_url, normalize_open_url};

#[cfg(test)]
mod tests {
    #[test]
    fn crate_name_is_vault_core() {
        assert_eq!(env!("CARGO_PKG_NAME"), "vault-core");
    }
}
