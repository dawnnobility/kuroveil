use secrecy::SecretString;
use vault_core::VaultError;
use vault_core::envelope::Envelope;
use vault_core::key::Key;

use crate::engine::{Engine, PendingCommit};
use crate::error::CommandError;
use crate::types::{CoreStatus, HostState, Prepared, PreparedWrite, UnlockOutcome};

impl Engine {
    pub fn status(&mut self, has_vault: bool) -> CoreStatus {
        self.enforce();
        CoreStatus {
            has_vault,
            unlocked: self.session.is_unlocked(),
        }
    }

    pub fn create_vault(
        &mut self,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<Prepared<CoreStatus>, CommandError> {
        self.ensure_no_pending_write()?;
        if host.has_vault {
            return Err(CommandError::from_vault(VaultError::AlreadyExists));
        }
        let cost = self.resolve_kdf_cost();
        let (envelope, dek) = Envelope::create(master_password, cost, &mut *self.rng)
            .map_err(CommandError::from_vault)?;
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        self.pending_write = Some(PendingCommit::Create {
            tx_id,
            envelope,
            dek,
        });
        Ok(Prepared::Write(PreparedWrite {
            tx_id,
            result: CoreStatus {
                has_vault: true,
                unlocked: false,
            },
            envelope_json,
        }))
    }

    pub fn unlock(
        &mut self,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<UnlockOutcome, CommandError> {
        if host.candidates.is_empty() {
            let error = if host.has_vault {
                VaultError::InvalidCredentials
            } else {
                VaultError::NotFound
            };
            return Err(CommandError::from_vault(error));
        }
        let now = self.clock.now_ms();
        host.throttle.check(now).map_err(CommandError::from_vault)?;
        let mut last_error = None;
        let mut unlocked = None;
        for (index, candidate) in host.candidates.iter().enumerate() {
            match candidate.envelope.unlock_with_schema(master_password) {
                Ok((vault, dek, _schema)) => {
                    unlocked = Some((index, vault, dek));
                    break;
                }
                Err(error) => last_error = Some(error),
            }
        }
        let Some((index, vault, dek)) = unlocked else {
            host.throttle.register_failure(now);
            return Err(CommandError::from_vault(
                last_error.unwrap_or(VaultError::InvalidCredentials),
            ));
        };
        host.throttle.reset();
        let candidate = &host.candidates[index];
        let restored_from_backup = candidate.from_backup;
        let restore_envelope_json = if restored_from_backup {
            Some(
                candidate
                    .envelope
                    .to_json()
                    .map_err(CommandError::from_vault)?,
            )
        } else {
            None
        };
        self.session
            .install_restored(&candidate.envelope, dek, vault, now);
        Ok(UnlockOutcome {
            restored_from_backup,
            restore_envelope_json,
        })
    }

    pub fn unlock_with_dek(
        &mut self,
        vault_id: &str,
        dek: Key,
        host: &mut HostState<'_>,
    ) -> Result<UnlockOutcome, CommandError> {
        let now = self.clock.now_ms();
        for candidate in host.candidates {
            if candidate.envelope.vault_id != vault_id {
                continue;
            }
            if self
                .session
                .unlock_with_dek(&candidate.envelope, &dek, now)
                .is_ok()
            {
                host.throttle.reset();
                let restored_from_backup = candidate.from_backup;
                let restore_envelope_json = if restored_from_backup {
                    Some(
                        candidate
                            .envelope
                            .to_json()
                            .map_err(CommandError::from_vault)?,
                    )
                } else {
                    None
                };
                return Ok(UnlockOutcome {
                    restored_from_backup,
                    restore_envelope_json,
                });
            }
        }
        Err(CommandError::from_vault(VaultError::InvalidCredentials))
    }

    pub fn lock(&mut self) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let leased = self.session.lock(now);
        self.clear_pending_import();
        self.clear_pending_sync();
        if leased {
            self.clipboard_clear_requested = true;
        }
        Ok(())
    }

    pub fn touch(&mut self, has_vault: bool) -> CoreStatus {
        self.enforce();
        let now = self.clock.now_ms();
        self.session.touch(now);
        CoreStatus {
            has_vault,
            unlocked: self.session.is_unlocked(),
        }
    }

    pub fn on_background(&mut self) {
        let now = self.clock.now_ms();
        if let Some(outcome) = self.session.on_background(now) {
            self.clear_pending_import();
            self.clear_pending_sync();
            if outcome.clipboard_lease_was_active {
                self.clipboard_clear_requested = true;
            }
        } else if !self.session.is_unlocked() {
            self.clear_pending_import();
        }
    }

    pub fn on_foreground(&mut self) {
        let now = self.clock.now_ms();
        if let Some(outcome) = self.session.on_foreground(now) {
            self.clear_pending_import();
            self.clear_pending_sync();
            if outcome.clipboard_lease_was_active {
                self.clipboard_clear_requested = true;
            }
        } else if !self.session.is_unlocked() {
            self.clear_pending_import();
        }
    }

    pub fn housekeeping(&mut self) {
        self.enforce();
        let now = self.clock.now_ms();
        if self.session.take_due_clipboard_clear(now) {
            self.clipboard_clear_requested = true;
        }
    }

    pub fn export_dek_base64(&mut self) -> Result<SecretString, CommandError> {
        self.enforce();
        self.session
            .export_dek_base64()
            .map_err(CommandError::from_vault)
    }

    pub fn vault_id(&mut self) -> Result<String, CommandError> {
        self.enforce();
        self.session
            .vault_id()
            .map(str::to_string)
            .ok_or_else(|| CommandError::from_vault(VaultError::Locked))
    }

    pub fn pending_import_token(&self) -> Option<&str> {
        self.pending_import
            .as_ref()
            .map(|pending| pending.token.as_str())
    }
}
