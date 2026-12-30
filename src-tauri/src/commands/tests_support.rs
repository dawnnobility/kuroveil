use std::sync::Arc;

use vault_core::constants::{KDF_FLOOR_M_KIB, KDF_FLOOR_T};
use vault_core::crypto::KdfCost;

use crate::clock::SystemClock;
use crate::service::{BiometricGate, ClipboardWriter, KdfChoice, VaultService};

pub(super) const MASTER: &str = "kata-sandi-induk-uji";

pub(super) struct NoBiometric;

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

pub(super) struct NoClipboard;

impl ClipboardWriter for NoClipboard {
    fn write_secret(&self, _text: &str) -> Result<(), ()> {
        Ok(())
    }

    fn read_text(&self) -> Result<String, ()> {
        Ok(String::new())
    }

    fn clear(&self) {}
}

pub(super) fn service_in(dir: &tempfile::TempDir) -> VaultService {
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
