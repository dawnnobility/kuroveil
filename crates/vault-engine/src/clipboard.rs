use std::fmt;

use secrecy::ExposeSecret;
use vault_core::VaultError;
use vault_core::model::SecretField;
use zeroize::Zeroizing;

use crate::engine::Engine;
use crate::error::CommandError;

pub struct ClipboardPayload {
    text: Zeroizing<String>,
}

impl ClipboardPayload {
    fn new(text: String) -> Self {
        Self {
            text: Zeroizing::new(text),
        }
    }

    pub fn as_str(&self) -> &str {
        self.text.as_str()
    }
}

impl fmt::Debug for ClipboardPayload {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ClipboardPayload").finish_non_exhaustive()
    }
}

impl Engine {
    pub fn prepare_copy_secret(
        &mut self,
        entry_id: &str,
        field: SecretField,
    ) -> Result<ClipboardPayload, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        let secret = self
            .session
            .reveal_secret(entry_id, field, now)
            .map_err(CommandError::from_vault)?;
        Ok(ClipboardPayload::new(secret.expose_secret().to_string()))
    }

    pub fn prepare_copy_username(
        &mut self,
        entry_id: &str,
    ) -> Result<ClipboardPayload, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        let username = self
            .session
            .username(entry_id, now)
            .map_err(CommandError::from_vault)?;
        Ok(ClipboardPayload::new(username))
    }

    pub fn prepare_copy_url(&mut self, entry_id: &str) -> Result<ClipboardPayload, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        let url = self
            .session
            .url(entry_id, now)
            .map_err(CommandError::from_vault)?;
        if url.is_empty() {
            return Err(CommandError::from_vault(VaultError::InvalidEntry(
                "Entri ini belum memiliki URL.".into(),
            )));
        }
        Ok(ClipboardPayload::new(url))
    }

    pub fn prepare_copy_generated(&mut self, text: &str) -> Result<ClipboardPayload, CommandError> {
        self.enforce();
        if !self.session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let length = text.chars().count();
        if length == 0 || length > 1024 {
            return Err(CommandError::from_vault(VaultError::InvalidEntry(
                "Teks yang disalin kosong atau terlalu panjang.".into(),
            )));
        }
        Ok(ClipboardPayload::new(text.to_string()))
    }

    pub fn confirm_clipboard_write(&mut self) {
        self.enforce();
        let now = self.clock.now_ms();
        if self.session.is_unlocked() {
            self.session.note_clipboard_write(now);
        }
        if !self.session.is_unlocked() {
            self.clipboard_clear_requested = true;
        }
    }
}
