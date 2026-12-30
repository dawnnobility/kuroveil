use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use vault_core::Session;
use vault_core::calibration::calibrate_kdf;
use vault_core::crypto::{KdfCost, KdfParams, derive_kek};
use vault_core::key::OsRandom;
use vault_core::model::{Entry, Vault};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::autofill::{AutofillControl, global_autofill};
use crate::clock::Clock;
use crate::error::CommandError;
use crate::storage::{load_candidates, read_biometric, save_envelope, vault_exists};
pub use crate::system::AutofillStatus;
use crate::system::{HostSystem, SystemGateway};
pub use vault_core::SecretField;

pub trait BiometricGate: Send + Sync {
    // Perangkat tanpa sensor atau tanpa sidik jari terdaftar memakai default ini.
    fn is_available(&self) -> bool {
        false
    }
    fn verify_presence(&self) -> Result<(), ()>;
    fn encrypt_dek(&self, plaintext: &str) -> Result<String, ()>;
    fn decrypt_dek(&self, ciphertext: &str) -> Result<String, ()>;
}

pub trait ClipboardWriter: Send + Sync {
    fn write_secret(&self, text: &str) -> Result<(), ()>;
    fn read_text(&self) -> Result<String, ()>;
    fn clear(&self);
}

pub enum KdfChoice {
    Calibrate,
    Fixed(KdfCost),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RestoreMode {
    Replace,
    Merge,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum RestoreOutcome {
    Replace { status: StatusView },
    Merge {
        added: usize,
        updated: usize,
        unchanged: usize,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupCheck {
    pub entries: usize,
    pub schema: u32,
    pub same_vault: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub token: String,
    pub total_rows: usize,
    pub importable: usize,
    pub duplicates: usize,
    pub skipped: usize,
    pub totp_skipped: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub imported: usize,
    pub skipped_duplicates: usize,
}

#[derive(Zeroize, ZeroizeOnDrop)]
struct PendingImport {
    token: String,
    entries: Vec<Entry>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusView {
    pub has_vault: bool,
    pub unlocked: bool,
    pub biometric_unlock: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockResult {
    pub restored_from_backup: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TotpView {
    pub code: String,
    pub seconds_remaining: u32,
}

pub struct VaultService {
    dir: PathBuf,
    clock: Arc<dyn Clock>,
    biometric: Arc<dyn BiometricGate>,
    clipboard: Arc<dyn ClipboardWriter>,
    clipboard_value: Mutex<Option<Zeroizing<String>>>,
    clipboard_clear_pending: AtomicBool,
    kdf: KdfChoice,
    session: Mutex<Session>,
    kdf_cost: Mutex<Option<KdfCost>>,
    system: Arc<dyn SystemGateway>,
    autofill: Arc<dyn AutofillControl>,
    pending_import: Mutex<Option<PendingImport>>,
}

impl VaultService {
    pub fn new(
        dir: PathBuf,
        clock: Arc<dyn Clock>,
        biometric: Arc<dyn BiometricGate>,
        clipboard: Arc<dyn ClipboardWriter>,
        kdf: KdfChoice,
    ) -> Self {
        Self {
            dir,
            clock,
            biometric,
            clipboard,
            clipboard_value: Mutex::new(None),
            clipboard_clear_pending: AtomicBool::new(false),
            kdf,
            session: Mutex::new(Session::new()),
            kdf_cost: Mutex::new(None),
            system: Arc::new(HostSystem::new()),
            autofill: global_autofill(),
            pending_import: Mutex::new(None),
        }
    }

    pub fn with_system(mut self, system: Arc<dyn SystemGateway>) -> Self {
        self.system = system;
        self
    }

    pub fn with_autofill(mut self, autofill: Arc<dyn AutofillControl>) -> Self {
        self.autofill = autofill;
        self
    }

    fn enforce(&self, session: &mut Session, now: u64) {
        if let Some(outcome) = session.enforce_lock(now) {
            self.clear_pending_import();
            if outcome.clipboard_lease_was_active {
                self.request_clipboard_clear();
            }
        } else if !session.is_unlocked() {
            self.clear_pending_import();
        }
    }

    fn clear_pending_import(&self) {
        *self.lock_pending_import() = None;
    }

    fn lock_pending_import(&self) -> MutexGuard<'_, Option<PendingImport>> {
        self.pending_import
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    fn write_clipboard(&self, text: &str) -> Result<(), CommandError> {
        self.clipboard
            .write_secret(text)
            .map_err(|_| CommandError::clipboard_failed())?;
        *self
            .clipboard_value
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = Some(Zeroizing::new(text.to_string()));
        self.clipboard_clear_pending.store(false, Ordering::SeqCst);
        Ok(())
    }

    fn request_clipboard_clear(&self) {
        self.clipboard_clear_pending.store(true, Ordering::SeqCst);
        self.clear_clipboard_if_owned();
    }

    fn retry_pending_clipboard_clear(&self) {
        if self.clipboard_clear_pending.load(Ordering::SeqCst) {
            self.clear_clipboard_if_owned();
        }
    }

    fn clear_clipboard_if_owned(&self) {
        let expected = self
            .clipboard_value
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take();
        let Some(expected) = expected else {
            self.clipboard_clear_pending.store(false, Ordering::SeqCst);
            return;
        };
        match self.clipboard.read_text() {
            Ok(current) => {
                let current = Zeroizing::new(current);
                if current.as_str() == expected.as_str() {
                    self.clipboard.clear();
                }
                self.clipboard_clear_pending.store(false, Ordering::SeqCst);
            }
            // Isi papan klip tidak bisa dipastikan milik Kuroveil, jadi jangan dihapus.
            // Simpan lagi teks yang diharapkan agar pembersihan dicoba ulang.
            Err(()) => {
                let mut guard = self
                    .clipboard_value
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                if guard.is_none() {
                    *guard = Some(expected);
                }
            }
        }
    }

    /// Menyegel perubahan yang sudah disiapkan, menyimpannya ke disk, lalu memasangnya di sesi.
    fn save_staged(
        &self,
        session: &mut Session,
        staged: Vault,
        now: u64,
    ) -> Result<(), CommandError> {
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)
    }

    fn status_view(&self, session: &Session) -> StatusView {
        let has_vault = vault_exists(&self.dir);
        let biometric_unlock = has_vault
            && read_biometric(&self.dir).is_some_and(|record| {
                load_candidates(&self.dir)
                    .into_iter()
                    .next()
                    .is_some_and(|first| first.envelope.vault_id == record.vault_id)
            });
        StatusView {
            has_vault,
            unlocked: session.is_unlocked(),
            biometric_unlock,
        }
    }

    fn resolve_kdf_cost(&self) -> KdfCost {
        match &self.kdf {
            KdfChoice::Fixed(cost) => *cost,
            KdfChoice::Calibrate => {
                let mut cached = self
                    .kdf_cost
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                if let Some(cost) = *cached {
                    return cost;
                }
                let cost = calibrate_kdf(|candidate| {
                    let params = KdfParams::new(*candidate, [0u8; 16]);
                    let started = Instant::now();
                    match derive_kek("", &params) {
                        Ok(_) => started.elapsed(),
                        Err(_) => Duration::from_secs(10),
                    }
                });
                *cached = Some(cost);
                cost
            }
        }
    }

    fn lock_session(&self) -> MutexGuard<'_, Session> {
        self.session
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }
}

mod backup;
mod entries;
mod generator;
mod import;
mod settings;
mod system;
mod vault;

#[cfg(test)]
mod tests;