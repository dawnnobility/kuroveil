use vault_core::health::HealthReport;
use vault_core::model::VaultSettings;

use crate::engine::{Engine, PendingCommit};
use crate::error::CommandError;
use crate::types::{HostState, Prepared, PreparedWrite};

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

    pub fn prepare_change_master_password(
        &mut self,
        current_password: &str,
        new_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<Prepared<()>, CommandError> {
        self.ensure_no_pending_write()?;
        let cost = self.resolve_kdf_cost();
        self.enforce();
        let now = self.clock.now_ms();
        let wrapped = self
            .session
            .change_master_password(
                current_password,
                new_password,
                cost,
                now,
                &mut *self.rng,
                host.throttle,
            )
            .map_err(CommandError::from_vault)?;
        let envelope_json = wrapped.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        self.pending_write = Some(PendingCommit::MasterPassword { tx_id, wrapped });
        Ok(Prepared::Write(PreparedWrite {
            tx_id,
            result: (),
            envelope_json,
        }))
    }
}
