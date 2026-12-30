use vault_core::health::HealthReport;
use vault_core::model::VaultSettings;

use crate::engine::Engine;
use crate::error::CommandError;
use crate::types::Prepared;

impl Engine {
    pub fn health_report(&mut self) -> Result<HealthReport, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .health_report(now)
            .map_err(CommandError::from_vault)
    }

    pub fn lock_settings(&mut self) -> Result<VaultSettings, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .lock_settings(now)
            .map_err(CommandError::from_vault)
    }

    pub fn save_settings(
        &mut self,
        settings: VaultSettings,
    ) -> Result<Prepared<VaultSettings>, CommandError> {
        self.ensure_no_pending_write()?;
        self.enforce();
        let now = self.clock.now_ms();
        let staged = self
            .session
            .stage_settings(settings, now)
            .map_err(CommandError::from_vault)?;
        self.prepare_staged_write(staged, settings, now, None)
    }
}
