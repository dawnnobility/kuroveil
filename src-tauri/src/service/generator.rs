use vault_core::PasswordOptions;

use super::VaultService;
use crate::error::CommandError;

impl VaultService {
    pub fn generate_password(&self, options: PasswordOptions) -> Result<String, CommandError> {
        self.with_engine(|engine| engine.generate_password(options))
    }

    pub fn generate_passphrase(&self, words: usize) -> Result<String, CommandError> {
        self.with_engine(|engine| engine.generate_passphrase(words))
    }

    pub fn copy_generated(&self, text: &str) -> Result<(), CommandError> {
        self.copy_with(|engine| engine.prepare_copy_generated(text))
    }
}
