use secrecy::ExposeSecret;
use vault_core::VaultError;
use vault_core::model::{
    EntryFilter, EntryInput, EntryMeta, EntrySort, PasswordHistoryItem, SecretField, TotpInput,
};

use crate::engine::Engine;
use crate::error::CommandError;
use crate::types::{HostState, Prepared, TotpView};

pub fn parse_otpauth(uri: &str) -> Result<TotpInput, CommandError> {
    vault_core::parse_otpauth(uri).map_err(CommandError::from_vault)
}

impl Engine {
    pub fn ensure_unlocked(&mut self) -> Result<(), CommandError> {
        self.enforce();
        if !self.session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        Ok(())
    }

    pub fn reveal(&mut self, entry_id: &str, field: SecretField) -> Result<String, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        let secret = self
            .session
            .reveal_secret(entry_id, field, now)
            .map_err(CommandError::from_vault)?;
        Ok(secret.expose_secret().to_string())
    }

    pub fn entry_history(
        &mut self,
        entry_id: &str,
    ) -> Result<Vec<PasswordHistoryItem>, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .password_history(entry_id, now)
            .map_err(CommandError::from_vault)
    }

    pub fn entry_totp(&mut self, entry_id: &str) -> Result<TotpView, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        let (code, seconds_remaining) = self
            .session
            .reveal_totp(entry_id, now)
            .map_err(CommandError::from_vault)?;
        Ok(TotpView {
            code,
            seconds_remaining,
        })
    }

    pub fn list_entries(
        &mut self,
        filter: EntryFilter,
        sort: EntrySort,
    ) -> Result<Vec<EntryMeta>, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .list_entries(filter, sort, now)
            .map_err(CommandError::from_vault)
    }

    pub fn search_entries(
        &mut self,
        query: &str,
        filter: EntryFilter,
        sort: EntrySort,
    ) -> Result<Vec<EntryMeta>, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .search_entries(query, filter, sort, now)
            .map_err(CommandError::from_vault)
    }

    pub fn prepare_open_site(&mut self, entry_id: &str) -> Result<String, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .site_url(entry_id, now)
            .map_err(CommandError::from_vault)
    }

    pub fn save_entry(
        &mut self,
        input: EntryInput,
    ) -> Result<Prepared<EntryMeta>, CommandError> {
        self.ensure_no_pending_write()?;
        self.enforce();
        let now = self.clock.now_ms();
        let (staged, meta) = self
            .session
            .stage_entry(input, now, &mut *self.rng)
            .map_err(CommandError::from_vault)?;
        self.prepare_staged_write(staged, meta, now, None)
    }

    pub fn set_favorite(
        &mut self,
        entry_id: &str,
        favorite: bool,
    ) -> Result<Prepared<EntryMeta>, CommandError> {
        self.ensure_no_pending_write()?;
        self.enforce();
        let now = self.clock.now_ms();
        let (staged, meta) = self
            .session
            .stage_favorite(entry_id, favorite, now)
            .map_err(CommandError::from_vault)?;
        self.prepare_staged_write(staged, meta, now, None)
    }

    pub fn delete_entry(&mut self, entry_id: &str) -> Result<Prepared<()>, CommandError> {
        self.ensure_no_pending_write()?;
        self.enforce();
        let now = self.clock.now_ms();
        let staged = self
            .session
            .stage_delete(entry_id, now)
            .map_err(CommandError::from_vault)?;
        self.prepare_staged_write(staged, (), now, None)
    }

    pub fn verify_master_password(
        &mut self,
        entry_id: &str,
        password: &str,
        host: &mut HostState<'_>,
    ) -> Result<(), CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .verify_master_password_and_grant(entry_id, password, now, host.throttle)
            .map_err(CommandError::from_vault)
    }

    pub fn prepare_secret_verification(&mut self, entry_id: &str) -> Result<(), CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .username(entry_id, now)
            .map(|_| ())
            .map_err(CommandError::from_vault)
    }

    pub fn grant_secret(&mut self, entry_id: &str) -> Result<(), CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .grant_secret(entry_id, now)
            .map_err(CommandError::from_vault)
    }
}
