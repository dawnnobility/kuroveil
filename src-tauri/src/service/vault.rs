use secrecy::ExposeSecret;
use vault_core::VaultError;
use vault_core::envelope::Envelope;
use vault_core::key::{OsRandom, key_from_base64};
use zeroize::Zeroize;

use super::{StatusView, UnlockResult, VaultService};
use crate::error::CommandError;
use crate::storage::{
    BiometricRecord, EnvelopeSource, load_candidates, read_biometric, remove_biometric,
    restore_primary, save_envelope, unlock_candidate, vault_exists, write_biometric,
};
use crate::throttle::with_unlock_throttle;

impl VaultService {
    pub fn status(&self) -> StatusView {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        self.status_view(&session)
    }

    pub fn biometric_available(&self) -> bool {
        self.biometric.is_available()
    }

    pub fn create_vault(&self, master_password: &str) -> Result<StatusView, CommandError> {
        if vault_exists(&self.dir) {
            return Err(CommandError::from_vault(VaultError::AlreadyExists));
        }
        let cost = self.resolve_kdf_cost();
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        if vault_exists(&self.dir) {
            return Err(CommandError::from_vault(VaultError::AlreadyExists));
        }
        let (envelope, dek) = Envelope::create(master_password, cost, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        session
            .unlock_with_dek(&envelope, &dek, now)
            .map_err(CommandError::from_vault)?;
        if save_envelope(&self.dir, &envelope).is_err() {
            let _ = session.lock(now);
            return Err(CommandError::storage());
        }
        with_unlock_throttle(&self.dir, |throttle| throttle.reset());
        Ok(self.status_view(&session))
    }

    pub fn unlock(&self, master_password: &str) -> Result<UnlockResult, CommandError> {
        let candidates = load_candidates(&self.dir);
        if candidates.is_empty() {
            return Err(if vault_exists(&self.dir) {
                CommandError::from_vault(VaultError::InvalidCredentials)
            } else {
                CommandError::from_vault(VaultError::NotFound)
            });
        }
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        let (index, vault, dek) = with_unlock_throttle(&self.dir, |throttle| {
            throttle.check(now)?;
            match unlock_candidate(&candidates, master_password) {
                Ok(unlocked) => {
                    throttle.reset();
                    Ok(unlocked)
                }
                Err(error) => {
                    throttle.register_failure(now);
                    Err(error)
                }
            }
        })
        .map_err(CommandError::from_vault)?;
        let candidate = &candidates[index];
        let restored_from_backup = candidate.source == EnvelopeSource::Backup;
        if restored_from_backup {
            let _ = restore_primary(&self.dir, &candidate.envelope);
        }
        session.install_restored(&candidate.envelope, dek, vault, now);
        Ok(UnlockResult {
            restored_from_backup,
        })
    }

    pub fn unlock_biometric(&self) -> Result<UnlockResult, CommandError> {
        let record = read_biometric(&self.dir).ok_or_else(CommandError::biometric_not_enabled)?;
        let mut plaintext = self
            .biometric
            .decrypt_dek(&record.wrapped_dek)
            .map_err(|_| CommandError::biometric_failed())?;
        let parsed = key_from_base64(&plaintext);
        plaintext.zeroize();
        let dek = parsed.ok_or_else(CommandError::biometric_failed)?;

        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        for candidate in load_candidates(&self.dir) {
            if candidate.envelope.vault_id != record.vault_id {
                continue;
            }
            if session
                .unlock_with_dek(&candidate.envelope, &dek, now)
                .is_ok()
            {
                with_unlock_throttle(&self.dir, |throttle| throttle.reset());
                let restored_from_backup = candidate.source == EnvelopeSource::Backup;
                if restored_from_backup {
                    let _ = restore_primary(&self.dir, &candidate.envelope);
                }
                return Ok(UnlockResult {
                    restored_from_backup,
                });
            }
        }
        Err(CommandError::from_vault(VaultError::InvalidCredentials))
    }

    pub fn lock(&self) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let leased = {
            let mut session = self.lock_session();
            let leased = session.lock(now);
            self.clear_pending_import();
            leased
        };
        if leased {
            self.request_clipboard_clear();
        }
        Ok(())
    }

    pub fn check_session(&self) -> StatusView {
        self.status()
    }

    pub fn touch(&self) -> StatusView {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session.touch(now);
        self.status_view(&session)
    }

    pub fn enable_biometric_unlock(&self) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let (vault_id, dek) = {
            let mut session = self.lock_session();
            self.enforce(&mut session, now);
            if !session.is_unlocked() {
                return Err(CommandError::from_vault(VaultError::Locked));
            }
            let vault_id = session
                .vault_id()
                .ok_or_else(|| CommandError::from_vault(VaultError::Locked))?
                .to_string();
            let dek = session
                .export_dek_base64()
                .map_err(CommandError::from_vault)?;
            (vault_id, dek)
        };
        let wrapped_dek = self
            .biometric
            .encrypt_dek(dek.expose_secret())
            .map_err(|_| CommandError::biometric_failed())?;
        write_biometric(
            &self.dir,
            &BiometricRecord {
                vault_id,
                wrapped_dek,
            },
        )
        .map_err(CommandError::from_vault)?;
        Ok(())
    }

    pub fn disable_biometric_unlock(&self) {
        remove_biometric(&self.dir);
    }

    pub fn verify_biometric(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        {
            let mut session = self.lock_session();
            self.enforce(&mut session, now);
            session
                .username(entry_id, now)
                .map_err(CommandError::from_vault)?;
        }
        self.biometric
            .verify_presence()
            .map_err(|_| CommandError::biometric_failed())?;
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .grant_secret(entry_id, now)
            .map_err(CommandError::from_vault)
    }

    pub fn verify_master_password(
        &self,
        entry_id: &str,
        password: &str,
    ) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        with_unlock_throttle(&self.dir, |throttle| {
            session.verify_master_password_and_grant(entry_id, password, now, throttle)
        })
        .map_err(CommandError::from_vault)
    }

    pub fn ensure_unlocked(&self) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        Ok(())
    }

    pub fn on_background(&self) {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        if let Some(outcome) = session.on_background(now) {
            self.clear_pending_import();
            if outcome.clipboard_lease_was_active {
                self.request_clipboard_clear();
            }
        } else if !session.is_unlocked() {
            self.clear_pending_import();
        }
    }

    pub fn on_foreground(&self) {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        let mut clear_clipboard = false;
        if let Some(outcome) = session.on_foreground(now) {
            self.clear_pending_import();
            if outcome.clipboard_lease_was_active {
                clear_clipboard = true;
            }
        } else if !session.is_unlocked() {
            self.clear_pending_import();
        }
        drop(session);
        if clear_clipboard {
            self.request_clipboard_clear();
        } else {
            self.retry_pending_clipboard_clear();
        }
    }

    pub fn housekeeping(&self) {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let due = session.take_due_clipboard_clear(now);
        drop(session);
        if due {
            self.request_clipboard_clear();
        } else {
            self.retry_pending_clipboard_clear();
        }
    }
}
