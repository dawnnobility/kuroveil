use super::{ImportPreview, ImportResult, SaveTarget, VaultService};
use crate::error::CommandError;

impl VaultService {
    pub fn preview_import(&self, bytes: &[u8]) -> Result<ImportPreview, CommandError> {
        self.with_engine(|engine| engine.preview_import(bytes))
    }

    pub fn apply_import(
        &self,
        token: &str,
        master_password: &str,
    ) -> Result<ImportResult, CommandError> {
        self.with_host(|engine, host| {
            let prepared = engine.apply_import(token, master_password, host)?;
            self.save_engine_write(engine, prepared, SaveTarget::Primary, host.throttle, || {})
        })
    }

    pub fn cancel_import(&self, token: &str) {
        self.with_engine(|engine| engine.cancel_import(token));
    }
}
