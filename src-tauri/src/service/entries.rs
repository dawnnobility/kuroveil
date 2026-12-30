use secrecy::ExposeSecret;
use vault_core::SecretField;
use vault_core::VaultError;
use vault_core::key::OsRandom;
use vault_core::model::{
    EntryFilter, EntryInput, EntryMeta, EntrySort, PasswordHistoryItem,
};

use super::{TotpView, VaultService};
use crate::error::CommandError;
use crate::storage::save_envelope;

impl VaultService {
    pub fn reveal(&self, entry_id: &str, field: SecretField) -> Result<String, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let secret = session
            .reveal_secret(entry_id, field, now)
            .map_err(CommandError::from_vault)?;
        Ok(secret.expose_secret().to_string())
    }

    pub fn copy_secret(&self, entry_id: &str, field: SecretField) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let secret = session
            .secret_for_copy(entry_id, field, now)
            .map_err(CommandError::from_vault)?;
        self.write_clipboard(secret.expose_secret())?;
        session.note_clipboard_write(now);
        Ok(())
    }

    pub fn entry_history(
        &self,
        entry_id: &str,
    ) -> Result<Vec<PasswordHistoryItem>, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .password_history(entry_id, now)
            .map_err(CommandError::from_vault)
    }

    pub fn copy_username(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let username = session
            .username(entry_id, now)
            .map_err(CommandError::from_vault)?;
        self.write_clipboard(&username)?;
        session.note_clipboard_write(now);
        Ok(())
    }

    pub fn copy_password(&self, entry_id: &str) -> Result<(), CommandError> {
        self.copy_secret(entry_id, SecretField::Password)
    }

    pub fn copy_url(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let url = session
            .url(entry_id, now)
            .map_err(CommandError::from_vault)?;
        if url.is_empty() {
            return Err(CommandError::from_vault(VaultError::InvalidEntry(
                "Entri ini belum memiliki URL.".into(),
            )));
        }
        self.write_clipboard(&url)?;
        session.note_clipboard_write(now);
        Ok(())
    }

    pub fn list_entries(
        &self,
        filter: EntryFilter,
        sort: EntrySort,
    ) -> Result<Vec<EntryMeta>, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .list_entries(filter, sort, now)
            .map_err(CommandError::from_vault)
    }

    pub fn search_entries(
        &self,
        query: &str,
        filter: EntryFilter,
        sort: EntrySort,
    ) -> Result<Vec<EntryMeta>, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .search_entries(query, filter, sort, now)
            .map_err(CommandError::from_vault)
    }

    pub fn entry_totp(&self, entry_id: &str) -> Result<TotpView, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let (code, seconds_remaining) = session
            .reveal_totp(entry_id, now)
            .map_err(CommandError::from_vault)?;
        Ok(TotpView {
            code,
            seconds_remaining,
        })
    }

    pub fn open_site(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let url = {
            let mut session = self.lock_session();
            self.enforce(&mut session, now);
            session
                .site_url(entry_id, now)
                .map_err(CommandError::from_vault)?
        };
        self.system
            .open_url(&url)
            .map_err(|_| CommandError::site_open_failed())
    }

    pub fn save_entry(&self, input: EntryInput) -> Result<EntryMeta, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let (staged, meta) = session
            .stage_entry(input, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)?;
        Ok(meta)
    }

    pub fn set_favorite(
        &self,
        entry_id: &str,
        favorite: bool,
    ) -> Result<EntryMeta, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let (staged, meta) = session
            .stage_favorite(entry_id, favorite, now)
            .map_err(CommandError::from_vault)?;
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)?;
        Ok(meta)
    }

    pub fn delete_entry(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let staged = session
            .stage_delete(entry_id, now)
            .map_err(CommandError::from_vault)?;
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)?;
        Ok(())
    }
}
