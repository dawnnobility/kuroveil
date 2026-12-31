use secrecy::{ExposeSecret, SecretString};
use vault_core::envelope::Envelope;
use vault_core::key::key_from_base64;
use zeroize::Zeroize;

use super::{SaveTarget, StatusView, UnlockResult, VaultService};
use crate::error::CommandError;
use crate::storage::{
    BiometricRecord, read_biometric, remove_biometric, restore_primary, vault_exists,
    write_biometric,
};
use vault_engine::{HostState, UnlockOutcome};

impl VaultService {
    pub fn status(&self) -> StatusView {
        self.with_engine(|engine| {
            let has_vault = vault_exists(&self.dir);
            let status = engine.status(has_vault);
            self.status_view(status)
        })
    }

    pub fn biometric_available(&self) -> bool {
        self.biometric.is_available()
    }

    pub fn create_vault(&self, master_password: &str) -> Result<StatusView, CommandError> {
        self.with_throttle_engine(|engine, throttle| {
            let prepared = {
                let has_vault = vault_exists(&self.dir);
                let mut host = HostState {
                    has_vault,
                    candidates: &[],
                    throttle,
                    sync_meta: None,
                };
                engine.create_vault(master_password, &mut host)?
            };
            self.save_engine_write(engine, prepared, SaveTarget::Primary, throttle, || {})?;
            Ok(self.status_view(engine.status(true)))
        })
    }

    pub fn unlock(&self, master_password: &str) -> Result<UnlockResult, CommandError> {
        let outcome = self.with_host(|engine, host| {
            let outcome = engine.unlock(master_password, host)?;
            self.restore_primary_if_needed(&outcome);
            Ok(outcome)
        })?;
        Ok(UnlockResult {
            restored_from_backup: outcome.restored_from_backup,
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

        let outcome = self.with_host(|engine, host| {
            let outcome = engine.unlock_with_dek(&record.vault_id, dek, host)?;
            self.restore_primary_if_needed(&outcome);
            Ok(outcome)
        })?;
        Ok(UnlockResult {
            restored_from_backup: outcome.restored_from_backup,
        })
    }

    fn restore_primary_if_needed(&self, outcome: &UnlockOutcome) {
        if let Some(json) = &outcome.restore_envelope_json {
            if let Some(envelope) = Envelope::from_json(json) {
                let _ = restore_primary(&self.dir, &envelope);
            }
        }
    }

    pub fn lock(&self) -> Result<(), CommandError> {
        let mut engine = self.lock_engine();
        let result = engine.lock();
        self.handle_clipboard_request(&mut engine);
        result
    }

    pub fn check_session(&self) -> StatusView {
        self.status()
    }

    pub fn touch(&self) -> StatusView {
        self.with_engine(|engine| {
            let has_vault = vault_exists(&self.dir);
            let status = engine.touch(has_vault);
            self.status_view(status)
        })
    }

    pub fn enable_biometric_unlock(&self) -> Result<(), CommandError> {
        let (vault_id, dek) = self.with_engine(|engine| -> Result<(String, SecretString), CommandError> {
            engine.ensure_unlocked()?;
            let vault_id = engine.vault_id()?;
            let dek = engine.export_dek_base64()?;
            Ok((vault_id, dek))
        })?;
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
        self.with_engine(|engine| engine.prepare_secret_verification(entry_id))?;
        self.biometric
            .verify_presence()
            .map_err(|_| CommandError::biometric_failed())?;
        self.with_engine(|engine| engine.grant_secret(entry_id))
    }

    pub fn verify_master_password(
        &self,
        entry_id: &str,
        password: &str,
    ) -> Result<(), CommandError> {
        self.with_host(|engine, host| engine.verify_master_password(entry_id, password, host))
    }

    pub fn ensure_unlocked(&self) -> Result<(), CommandError> {
        self.with_engine(|engine| engine.ensure_unlocked())
    }

    pub fn on_background(&self) {
        let mut engine = self.lock_engine();
        engine.on_background();
        self.handle_clipboard_request(&mut engine);
    }

    pub fn on_foreground(&self) {
        let mut engine = self.lock_engine();
        engine.on_foreground();
        self.handle_clipboard_request(&mut engine);
    }

    pub fn housekeeping(&self) {
        let mut engine = self.lock_engine();
        engine.housekeeping();
        self.handle_clipboard_request(&mut engine);
    }
}
