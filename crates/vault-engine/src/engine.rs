use std::sync::Arc;
use std::time::Duration;

use vault_core::calibration::calibrate_kdf;
use vault_core::constants::SALT_LEN;
use vault_core::crypto::{KdfCost, KdfParams, derive_kek};
use vault_core::envelope::Envelope;
use vault_core::key::{Key, RandomSource};
use vault_core::model::{Entry, Vault};
use vault_core::session::Session;
use vault_core::throttle::UnlockThrottle;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::clock::Clock;
use crate::error::CommandError;
use crate::sync_flow::{PendingSyncWrite, SyncFlow};
use crate::types::{KdfChoice, Prepared, PreparedWrite};

#[derive(Zeroize, ZeroizeOnDrop)]
pub(crate) struct PendingImport {
    pub(crate) token: String,
    pub(crate) entries: Vec<Entry>,
}

pub(crate) enum PendingCommit {
    Create {
        tx_id: u64,
        envelope: Envelope,
        dek: Key,
    },
    Staged {
        tx_id: u64,
        staged: Vault,
        sealed: Envelope,
        import_token: Option<String>,
    },
    MasterPassword {
        tx_id: u64,
        wrapped: Envelope,
    },
    RestoreReplace {
        tx_id: u64,
        envelope: Envelope,
        dek: Key,
        vault: Vault,
    },
    RestoreMerge {
        tx_id: u64,
        merged: Vault,
        sealed: Envelope,
    },
}

impl PendingCommit {
    pub(crate) fn tx_id(&self) -> u64 {
        match self {
            Self::Create { tx_id, .. }
            | Self::Staged { tx_id, .. }
            | Self::MasterPassword { tx_id, .. }
            | Self::RestoreReplace { tx_id, .. }
            | Self::RestoreMerge { tx_id, .. } => *tx_id,
        }
    }
}

pub struct Engine {
    pub(crate) session: Session,
    pub(crate) pending_import: Option<PendingImport>,
    pub(crate) pending_write: Option<PendingCommit>,
    pub(crate) pending_sync_write: Option<PendingSyncWrite>,
    pub(crate) pending_sync: Option<SyncFlow>,
    pub(crate) clipboard_clear_requested: bool,
    pub(crate) kdf: KdfChoice,
    pub(crate) kdf_cost: Option<KdfCost>,
    pub(crate) next_tx_id: u64,
    pub(crate) clock: Arc<dyn Clock>,
    pub(crate) rng: Box<dyn RandomSource + Send>,
}

impl Engine {
    pub fn new(clock: Arc<dyn Clock>, rng: Box<dyn RandomSource + Send>, kdf: KdfChoice) -> Self {
        Self {
            session: Session::new(),
            pending_import: None,
            pending_write: None,
            pending_sync_write: None,
            pending_sync: None,
            clipboard_clear_requested: false,
            kdf,
            kdf_cost: None,
            next_tx_id: 1,
            clock,
            rng,
        }
    }

    pub(crate) fn allocate_tx_id(&mut self) -> u64 {
        let tx_id = self.next_tx_id;
        self.next_tx_id = self.next_tx_id.wrapping_add(1);
        tx_id
    }

    pub(crate) fn ensure_no_pending_write(&self) -> Result<(), CommandError> {
        if self.pending_write.is_some() {
            return Err(CommandError::internal());
        }
        if self.pending_sync.is_some() || self.pending_sync_write.is_some() {
            return Err(CommandError::sync_busy());
        }
        Ok(())
    }

    pub(crate) fn prepare_staged_write<T>(
        &mut self,
        staged: Vault,
        result: T,
        now: u64,
        import_token: Option<String>,
    ) -> Result<Prepared<T>, CommandError> {
        let sealed = self
            .session
            .seal_staged(&staged, now, &mut *self.rng)
            .map_err(CommandError::from_vault)?;
        let envelope_json = sealed.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        self.pending_write = Some(PendingCommit::Staged {
            tx_id,
            staged,
            sealed,
            import_token,
        });
        Ok(Prepared::Write(PreparedWrite {
            tx_id,
            result,
            envelope_json,
        }))
    }

    pub(crate) fn clear_pending_import(&mut self) {
        self.pending_import = None;
    }

    pub(crate) fn clear_pending_import_if_token(&mut self, token: &str) {
        if self
            .pending_import
            .as_ref()
            .is_some_and(|pending| pending.token == token)
        {
            self.pending_import = None;
        }
    }

    pub(crate) fn resolve_kdf_cost(&mut self) -> KdfCost {
        match self.kdf {
            KdfChoice::Fixed(cost) => cost,
            KdfChoice::Calibrate => {
                if let Some(cost) = self.kdf_cost {
                    return cost;
                }
                let clock = Arc::clone(&self.clock);
                let cost = calibrate_kdf(|candidate| {
                    let params = KdfParams::new(*candidate, [0u8; SALT_LEN]);
                    let started = clock.monotonic_ms();
                    match derive_kek("", &params) {
                        Ok(_) => Duration::from_millis(
                            clock.monotonic_ms().saturating_sub(started),
                        ),
                        Err(_) => Duration::from_secs(10),
                    }
                });
                self.kdf_cost = Some(cost);
                cost
            }
        }
    }

    pub fn enforce(&mut self) {
        let now = self.clock.now_ms();
        if let Some(outcome) = self.session.enforce_lock(now) {
            self.clear_pending_import();
            self.clear_pending_sync();
            if outcome.clipboard_lease_was_active {
                self.clipboard_clear_requested = true;
            }
        } else if !self.session.is_unlocked() {
            self.clear_pending_import();
        }
    }

    pub fn take_clipboard_clear_request(&mut self) -> bool {
        std::mem::replace(&mut self.clipboard_clear_requested, false)
    }

    pub fn commit_write(
        &mut self,
        tx_id: u64,
        throttle: &mut UnlockThrottle,
    ) -> Result<(), CommandError> {
        let pending = match self.pending_write.take() {
            Some(pending) if pending.tx_id() == tx_id => pending,
            Some(pending) => {
                self.pending_write = Some(pending);
                return Err(CommandError::internal());
            }
            None => return Err(CommandError::internal()),
        };
        let now = self.clock.now_ms();
        match pending {
            PendingCommit::Create { envelope, dek, .. } => {
                self.session
                    .unlock_with_dek(&envelope, &dek, now)
                    .map_err(CommandError::from_vault)?;
                throttle.reset();
                Ok(())
            }
            PendingCommit::Staged {
                staged,
                sealed,
                import_token,
                ..
            } => {
                self.session
                    .commit_staged(staged, sealed, now)
                    .map_err(CommandError::from_vault)?;
                if let Some(token) = import_token {
                    self.clear_pending_import_if_token(&token);
                }
                Ok(())
            }
            PendingCommit::MasterPassword { wrapped, .. } => {
                self.session
                    .commit_master_password(wrapped, now)
                    .map_err(CommandError::from_vault)?;
                throttle.reset();
                Ok(())
            }
            PendingCommit::RestoreReplace {
                envelope,
                dek,
                vault,
                ..
            } => {
                let leased = self.session.install_restored(&envelope, dek, vault, now);
                self.clear_pending_import();
                if leased {
                    self.clipboard_clear_requested = true;
                }
                Ok(())
            }
            PendingCommit::RestoreMerge { merged, sealed, .. } => {
                let leased = self
                    .session
                    .commit_merged(merged, sealed, now)
                    .map_err(CommandError::from_vault)?;
                self.clear_pending_import();
                if leased {
                    self.clipboard_clear_requested = true;
                }
                Ok(())
            }
        }
    }

    pub fn abort_write(&mut self, tx_id: u64) {
        if self
            .pending_write
            .as_ref()
            .is_some_and(|pending| pending.tx_id() == tx_id)
        {
            self.pending_write = None;
        }
    }
}
