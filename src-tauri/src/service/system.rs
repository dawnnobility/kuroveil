use vault_core::VaultError;

use super::{AutofillStatus, VaultService};
use crate::error::CommandError;

impl VaultService {
    pub fn autofill_status(&self) -> AutofillStatus {
        self.system.autofill_status()
    }

    pub fn open_autofill_settings(&self) -> Result<(), CommandError> {
        self.system
            .open_autofill_settings()
            .map_err(|_| CommandError::autofill_settings_failed())
    }

    pub fn set_native_language(&self, language: &str) -> Result<(), CommandError> {
        if language != "id" && language != "en" {
            return Err(CommandError::from_vault(VaultError::InvalidEntry(
                "Bahasa tidak dikenal.".to_string(),
            )));
        }
        self.system
            .set_language(language)
            .map_err(|_| CommandError::internal())
    }
}
