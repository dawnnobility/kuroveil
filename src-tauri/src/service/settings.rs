use vault_core::health::HealthReport;
use vault_core::key::OsRandom;
use vault_core::model::VaultSettings;

use super::VaultService;
use crate::error::CommandError;
use crate::storage::{save_envelope, save_envelope_everywhere};

impl VaultService {
    pub fn health_report(&self) -> Result<HealthReport, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .health_report(now)
            .map_err(CommandError::from_vault)
    }

    pub fn lock_settings(&self) -> Result<VaultSettings, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session.lock_settings(now).map_err(CommandError::from_vault)
    }

    pub fn save_settings(&self, settings: VaultSettings) -> Result<VaultSettings, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let staged = session
            .stage_settings(settings, now)
            .map_err(CommandError::from_vault)?;
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)?;
        Ok(settings)
    }

    pub fn change_master_password(
        &self,
        current_password: &str,
        new_password: &str,
    ) -> Result<(), CommandError> {
        let cost = self.resolve_kdf_cost();
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let wrapped = session
            .change_master_password(current_password, new_password, cost, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope_everywhere(&self.dir, &wrapped).map_err(CommandError::from_vault)?;
        session
            .commit_master_password(wrapped, now)
            .map_err(CommandError::from_vault)?;
        self.autofill.cancel_active();
        Ok(())
    }
}
