use vault_core::VaultError;
use vault_core::key::OsRandom;

use super::{BackupCheck, RestoreMode, RestoreOutcome, VaultService};
use crate::error::CommandError;
use crate::storage::{
    parse_backup_envelope, remove_biometric, save_envelope, save_envelope_everywhere,
};
use crate::throttle::with_unlock_throttle;

impl VaultService {
    pub fn export_backup(&self, master_password: &str) -> Result<String, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        with_unlock_throttle(&self.dir, |throttle| {
            session.verify_master_password(master_password, now, throttle)
        })
        .map_err(CommandError::from_vault)?;
        session
            .current_envelope_json()
            .map_err(CommandError::from_vault)
    }

    pub fn verify_backup(
        &self,
        backup_json: &str,
        master_password: &str,
    ) -> Result<BackupCheck, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let envelope =
            parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        let (vault, schema) = with_unlock_throttle(&self.dir, |throttle| {
            throttle.check(now)?;
            let (vault, dek, schema) = match envelope.unlock_with_schema(master_password) {
                Ok(unlocked) => unlocked,
                Err(_) => {
                    throttle.register_failure(now);
                    return Err(VaultError::InvalidCredentials);
                }
            };
            drop(dek);
            throttle.reset();
            Ok((vault, schema))
        })
        .map_err(CommandError::from_vault)?;
        session.touch(now);
        let same_vault = session.vault_id() == Some(envelope.vault_id.as_str());
        Ok(BackupCheck {
            entries: vault.entries.len(),
            schema,
            same_vault,
        })
    }

    pub fn restore_backup(
        &self,
        backup_json: &str,
        master_password: &str,
        mode: RestoreMode,
    ) -> Result<RestoreOutcome, CommandError> {
        match mode {
            RestoreMode::Replace => self.restore_backup_replace(backup_json, master_password),
            RestoreMode::Merge => self.restore_backup_merge(backup_json, master_password),
        }
    }

    fn restore_backup_replace(
        &self,
        backup_json: &str,
        master_password: &str,
    ) -> Result<RestoreOutcome, CommandError> {
        let envelope =
            parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let (vault, dek) = with_unlock_throttle(&self.dir, |throttle| {
            throttle.check(now)?;
            match envelope.unlock_with_schema(master_password) {
                Ok((vault, dek, _schema)) => {
                    throttle.reset();
                    Ok((vault, dek))
                }
                Err(_) => {
                    throttle.register_failure(now);
                    Err(VaultError::InvalidCredentials)
                }
            }
        })
        .map_err(CommandError::from_vault)?;
        save_envelope_everywhere(&self.dir, &envelope).map_err(CommandError::from_vault)?;
        remove_biometric(&self.dir);
        let clipboard_lease_was_active = session.install_restored(&envelope, dek, vault, now);
        self.clear_pending_import();
        self.autofill.cancel_active();
        let status = self.status_view(&session);
        if clipboard_lease_was_active {
            self.clear_clipboard_if_owned();
        }
        Ok(RestoreOutcome::Replace { status })
    }

    fn restore_backup_merge(
        &self,
        backup_json: &str,
        master_password: &str,
    ) -> Result<RestoreOutcome, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let envelope =
            parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        let backup_vault = with_unlock_throttle(&self.dir, |throttle| {
            throttle.check(now)?;
            let (backup_vault, dek, _schema) = match envelope.unlock_with_schema(master_password) {
                Ok(unlocked) => unlocked,
                Err(_) => {
                    throttle.register_failure(now);
                    return Err(VaultError::InvalidCredentials);
                }
            };
            drop(dek);
            throttle.reset();
            Ok(backup_vault)
        })
        .map_err(CommandError::from_vault)?;
        let (merged, outcome) = session
            .merged_vault(&backup_vault, now)
            .map_err(CommandError::from_vault)?;
        drop(backup_vault);
        let clipboard_lease_was_active = if outcome.added + outcome.updated > 0 {
            let sealed = session
                .seal_staged(&merged, now, &mut OsRandom)
                .map_err(CommandError::from_vault)?;
            save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
            session
                .commit_merged(merged, sealed, now)
                .map_err(CommandError::from_vault)?
        } else {
            let leased = session.clear_grants_and_clipboard_lease();
            session.touch(now);
            leased
        };
        self.clear_pending_import();
        self.autofill.cancel_active();
        if clipboard_lease_was_active {
            self.clear_clipboard_if_owned();
        }
        Ok(RestoreOutcome::Merge {
            added: outcome.added,
            updated: outcome.updated,
            unchanged: outcome.unchanged,
        })
    }
}
