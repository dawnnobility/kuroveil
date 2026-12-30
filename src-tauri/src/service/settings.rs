use vault_core::health::HealthReport;
use vault_core::model::VaultSettings;

use super::{SaveTarget, VaultService};
use crate::error::CommandError;

impl VaultService {
    pub fn health_report(&self) -> Result<HealthReport, CommandError> {
        self.with_engine(|engine| engine.health_report())
    }

    pub fn lock_settings(&self) -> Result<VaultSettings, CommandError> {
        self.with_engine(|engine| engine.lock_settings())
    }

    pub fn save_settings(&self, settings: VaultSettings) -> Result<VaultSettings, CommandError> {
        self.with_throttle_engine(|engine, throttle| {
            let prepared = engine.save_settings(settings)?;
            self.save_engine_write(engine, prepared, SaveTarget::Primary, throttle, || {})
        })
    }

    pub fn change_master_password(
        &self,
        current_password: &str,
        new_password: &str,
    ) -> Result<(), CommandError> {
        let outcome = self.with_host(|engine, host| {
            let prepared =
                engine.prepare_change_master_password(current_password, new_password, host)?;
            self.save_engine_write(
                engine,
                prepared,
                SaveTarget::Everywhere,
                host.throttle,
                || {},
            )
        })?;
        self.autofill.cancel_active();
        Ok(outcome)
    }
}
