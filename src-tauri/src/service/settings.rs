use vault_core::health::HealthReport;
use vault_core::key::OsRandom;
use vault_core::model::VaultSettings;

use super::VaultService;
use crate::error::CommandError;
use crate::storage::save_envelope_everywhere;
use crate::throttle::with_unlock_throttle;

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
        self.save_staged(&mut session, staged, now)?;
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
        let wrapped = with_unlock_throttle(&self.dir, |throttle| {
            session.change_master_password(
                current_password,
                new_password,
                cost,
                now,
                &mut OsRandom,
                throttle,
            )
        })
        .map_err(CommandError::from_vault)?;
        save_envelope_everywhere(&self.dir, &wrapped).map_err(CommandError::from_vault)?;
        session
            .commit_master_password(wrapped, now)
            .map_err(CommandError::from_vault)?;
        with_unlock_throttle(&self.dir, |throttle| throttle.reset());
        self.autofill.cancel_active();
        Ok(())
    }
}
