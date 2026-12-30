use secrecy::ExposeSecret;
use vault_core::{PasswordOptions, VaultError, generate_passphrase, generate_password};

use crate::engine::Engine;
use crate::error::CommandError;

impl Engine {
    pub fn generate_password(&mut self, options: PasswordOptions) -> Result<String, CommandError> {
        self.enforce();
        if !self.session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let generated = generate_password(&options, &mut *self.rng)
            .map_err(CommandError::from_vault)?;
        Ok(generated.expose_secret().to_string())
    }

    pub fn generate_passphrase(&mut self, words: usize) -> Result<String, CommandError> {
        self.enforce();
        if !self.session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let generated =
            generate_passphrase(words, &mut *self.rng).map_err(CommandError::from_vault)?;
        Ok(generated.expose_secret().to_string())
    }
}
