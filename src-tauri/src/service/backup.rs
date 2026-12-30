use super::{BackupCheck, RestoreMode, RestoreOutcome, SaveTarget, VaultService};
use crate::error::CommandError;
use crate::storage::remove_biometric;
use vault_engine::RestoreOutcome as EngineRestoreOutcome;

impl VaultService {
    pub fn export_backup(&self, master_password: &str) -> Result<String, CommandError> {
        self.with_host(|engine, host| engine.export_backup(master_password, host))
    }

    pub fn verify_backup(
        &self,
        backup_json: &str,
        master_password: &str,
    ) -> Result<BackupCheck, CommandError> {
        self.with_host(|engine, host| engine.verify_backup(backup_json, master_password, host))
    }

    pub fn restore_backup(
        &self,
        backup_json: &str,
        master_password: &str,
        mode: RestoreMode,
    ) -> Result<RestoreOutcome, CommandError> {
        self.with_host(|engine, host| {
            let prepared = engine.restore_backup(backup_json, master_password, mode, host)?;
            let outcome = match mode {
                RestoreMode::Replace => self.save_engine_write(
                    engine,
                    prepared,
                    SaveTarget::Everywhere,
                    host.throttle,
                    || {
                        remove_biometric(&self.dir);
                        self.autofill.cancel_active();
                    },
                )?,
                RestoreMode::Merge => {
                    let outcome = self.save_engine_write(
                        engine,
                        prepared,
                        SaveTarget::Primary,
                        host.throttle,
                        || {},
                    )?;
                    self.autofill.cancel_active();
                    outcome
                }
            };
            Ok(self.restore_outcome(outcome))
        })
    }

    fn restore_outcome(&self, outcome: EngineRestoreOutcome) -> RestoreOutcome {
        match outcome {
            EngineRestoreOutcome::Replace { status } => RestoreOutcome::Replace {
                status: self.status_view(status),
            },
            EngineRestoreOutcome::Merge {
                added,
                updated,
                unchanged,
            } => RestoreOutcome::Merge {
                added,
                updated,
                unchanged,
            },
        }
    }
}
