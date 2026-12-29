#![forbid(unsafe_code)]

pub mod calibration;
pub mod constants;
pub mod crypto;
pub mod envelope;
pub mod error;
pub mod key;
pub mod model;
pub mod search;
pub mod session;

pub use error::VaultError;
pub use session::{LockOutcome, LockReason, Session};

#[cfg(test)]
mod tests {
    #[test]
    fn crate_name_is_vault_core() {
        assert_eq!(env!("CARGO_PKG_NAME"), "vault-core");
    }
}
