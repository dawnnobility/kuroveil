use secrecy::ExposeSecret;
use vault_core::key::OsRandom;
use vault_core::{PasswordOptions, VaultError, generate_passphrase, generate_password};

use super::VaultService;
use crate::error::CommandError;

impl VaultService {
    pub fn generate_password(&self, options: PasswordOptions) -> Result<String, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let generated =
            generate_password(&options, &mut OsRandom).map_err(CommandError::from_vault)?;
        Ok(generated.expose_secret().to_string())
    }

    pub fn generate_passphrase(&self, words: usize) -> Result<String, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let generated =
            generate_passphrase(words, &mut OsRandom).map_err(CommandError::from_vault)?;
        Ok(generated.expose_secret().to_string())
    }

    pub fn copy_generated(&self, text: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let length = text.chars().count();
        if length == 0 || length > 1024 {
            return Err(CommandError::from_vault(VaultError::InvalidEntry(
                "Teks yang disalin kosong atau terlalu panjang.".into(),
            )));
        }
        self.write_clipboard(text)?;
        session.note_clipboard_write(now);
        Ok(())
    }
}
