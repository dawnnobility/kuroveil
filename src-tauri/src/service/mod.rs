use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;
use vault_core::VaultError;
use vault_core::key::OsRandom;
use vault_core::throttle::UnlockThrottle;
use zeroize::Zeroizing;

use crate::autofill::{AutofillControl, global_autofill};
use crate::clock::Clock;
use crate::error::CommandError;
use crate::storage::{
    EnvelopeSource, load_candidates, read_biometric, save_envelope_everywhere_json,
    save_envelope_json, vault_exists,
};
pub use crate::system::AutofillStatus;
use crate::system::{HostSystem, SystemGateway};
use crate::throttle::with_unlock_throttle;
pub use vault_core::SecretField;
pub use vault_engine::{
    BackupCheck, ImportPreview, ImportResult, KdfChoice, RestoreMode, TotpView,
};
use vault_engine::{
    ClipboardPayload, CoreStatus, Engine as VaultEngine, EnvelopeCandidate, HostState, Prepared,
};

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

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum RestoreOutcome {
    Replace { status: StatusView },
    Merge {
        added: usize,
        updated: usize,
        unchanged: usize,
        removed: usize,
    },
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

enum SaveTarget {
    Primary,
    Everywhere,
}

pub struct VaultService {
    dir: PathBuf,
    biometric: Arc<dyn BiometricGate>,
    clipboard: Arc<dyn ClipboardWriter>,
    clipboard_value: Mutex<Option<Zeroizing<String>>>,
    clipboard_clear_pending: AtomicBool,
    system: Arc<dyn SystemGateway>,
    autofill: Arc<dyn AutofillControl>,
    engine: Mutex<VaultEngine>,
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
            biometric,
            clipboard,
            clipboard_value: Mutex::new(None),
            clipboard_clear_pending: AtomicBool::new(false),
            system: Arc::new(HostSystem::new()),
            autofill: global_autofill(),
            engine: Mutex::new(VaultEngine::new(clock, Box::new(OsRandom), kdf)),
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

    fn lock_engine(&self) -> MutexGuard<'_, VaultEngine> {
        self.engine
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    fn with_engine<T>(&self, f: impl FnOnce(&mut VaultEngine) -> T) -> T {
        let (result, clear_requested) = {
            let mut engine = self.lock_engine();
            let result = f(&mut engine);
            (result, engine.take_clipboard_clear_request())
        };
        if clear_requested {
            self.request_clipboard_clear();
        }
        result
    }

    fn with_throttle_engine<T>(
        &self,
        f: impl FnOnce(&mut VaultEngine, &mut UnlockThrottle) -> Result<T, CommandError>,
    ) -> Result<T, CommandError> {
        let (result, clear_requested) = with_unlock_throttle(&self.dir, |throttle| {
            let mut engine = self.lock_engine();
            let result = f(&mut engine, throttle);
            (result, engine.take_clipboard_clear_request())
        });
        if clear_requested {
            self.request_clipboard_clear();
        }
        result
    }

    fn with_host<T>(
        &self,
        f: impl FnOnce(&mut VaultEngine, &mut HostState<'_>) -> Result<T, CommandError>,
    ) -> Result<T, CommandError> {
        self.with_throttle_engine(|engine, throttle| {
            // Kandidat dimuat setelah kunci dipegang agar penulisan bersamaan
            // (misalnya dua create_vault) melihat keadaan disk terbaru.
            let candidates: Vec<EnvelopeCandidate> = load_candidates(&self.dir)
                .into_iter()
                .map(|loaded| EnvelopeCandidate {
                    envelope: loaded.envelope,
                    from_backup: loaded.source == EnvelopeSource::Backup,
                })
                .collect();
            let has_vault = vault_exists(&self.dir);
            let mut host = HostState {
                has_vault,
                candidates: &candidates,
                throttle,
                sync_meta: None,
            };
            f(engine, &mut host)
        })
    }

    fn apply_write<T>(
        &self,
        engine: &mut VaultEngine,
        prepared: Prepared<T>,
        save: impl FnOnce(&str) -> Result<(), VaultError>,
        throttle: &mut UnlockThrottle,
        after: impl FnOnce(),
    ) -> Result<T, CommandError> {
        match prepared {
            Prepared::Unchanged(value) => Ok(value),
            Prepared::Write(write) => {
                if save(&write.envelope_json).is_err() {
                    engine.abort_write(write.tx_id);
                    return Err(CommandError::storage());
                }
                engine.commit_write(write.tx_id, throttle)?;
                after();
                Ok(write.result)
            }
        }
    }

    fn save_engine_write<T>(
        &self,
        engine: &mut VaultEngine,
        prepared: Prepared<T>,
        target: SaveTarget,
        throttle: &mut UnlockThrottle,
        after: impl FnOnce(),
    ) -> Result<T, CommandError> {
        self.apply_write(
            engine,
            prepared,
            |json| match target {
                SaveTarget::Primary => save_envelope_json(&self.dir, json),
                SaveTarget::Everywhere => save_envelope_everywhere_json(&self.dir, json),
            },
            throttle,
            after,
        )
    }

    fn copy_with(
        &self,
        prepare: impl FnOnce(&mut VaultEngine) -> Result<ClipboardPayload, CommandError>,
    ) -> Result<(), CommandError> {
        let (payload, clear_requested) = {
            let mut engine = self.lock_engine();
            let payload = prepare(&mut engine);
            (payload, engine.take_clipboard_clear_request())
        };
        if clear_requested {
            self.request_clipboard_clear();
        }
        let payload = payload?;
        self.write_clipboard(payload.as_str())?;
        let clear_requested = {
            let mut engine = self.lock_engine();
            engine.confirm_clipboard_write();
            engine.take_clipboard_clear_request()
        };
        if clear_requested {
            self.request_clipboard_clear();
        }
        Ok(())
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

    fn handle_clipboard_request(&self, engine: &mut VaultEngine) {
        if engine.take_clipboard_clear_request() {
            self.request_clipboard_clear();
        } else if self.clipboard_clear_pending.load(Ordering::SeqCst) {
            self.retry_pending_clipboard_clear();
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

    fn status_view(&self, status: CoreStatus) -> StatusView {
        StatusView {
            has_vault: status.has_vault,
            unlocked: status.unlocked,
            biometric_unlock: status.has_vault && self.biometric_unlock_enabled(),
        }
    }

    fn biometric_unlock_enabled(&self) -> bool {
        read_biometric(&self.dir).is_some_and(|record| {
            load_candidates(&self.dir)
                .into_iter()
                .next()
                .is_some_and(|first| first.envelope.vault_id == record.vault_id)
        })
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
