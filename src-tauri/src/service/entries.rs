use vault_core::SecretField;
use vault_core::model::{
    EntryFilter, EntryInput, EntryMeta, EntrySort, PasswordHistoryItem,
};

use super::{SaveTarget, TotpView, VaultService};
use crate::error::CommandError;

impl VaultService {
    pub fn reveal(&self, entry_id: &str, field: SecretField) -> Result<String, CommandError> {
        self.with_engine(|engine| engine.reveal(entry_id, field))
    }

    pub fn copy_secret(&self, entry_id: &str, field: SecretField) -> Result<(), CommandError> {
        self.copy_with(|engine| engine.prepare_copy_secret(entry_id, field))
    }

    pub fn entry_history(
        &self,
        entry_id: &str,
    ) -> Result<Vec<PasswordHistoryItem>, CommandError> {
        self.with_engine(|engine| engine.entry_history(entry_id))
    }

    pub fn copy_username(&self, entry_id: &str) -> Result<(), CommandError> {
        self.copy_with(|engine| engine.prepare_copy_username(entry_id))
    }

    pub fn copy_password(&self, entry_id: &str) -> Result<(), CommandError> {
        self.copy_secret(entry_id, SecretField::Password)
    }

    pub fn copy_url(&self, entry_id: &str) -> Result<(), CommandError> {
        self.copy_with(|engine| engine.prepare_copy_url(entry_id))
    }

    pub fn list_entries(
        &self,
        filter: EntryFilter,
        sort: EntrySort,
    ) -> Result<Vec<EntryMeta>, CommandError> {
        self.with_engine(|engine| engine.list_entries(filter, sort))
    }

    pub fn search_entries(
        &self,
        query: &str,
        filter: EntryFilter,
        sort: EntrySort,
    ) -> Result<Vec<EntryMeta>, CommandError> {
        self.with_engine(|engine| engine.search_entries(query, filter, sort))
    }

    pub fn entry_totp(&self, entry_id: &str) -> Result<TotpView, CommandError> {
        self.with_engine(|engine| engine.entry_totp(entry_id))
    }

    pub fn open_site(&self, entry_id: &str) -> Result<(), CommandError> {
        let url = self.with_engine(|engine| engine.prepare_open_site(entry_id))?;
        self.system
            .open_url(&url)
            .map_err(|_| CommandError::site_open_failed())
    }

    pub fn save_entry(&self, input: EntryInput) -> Result<EntryMeta, CommandError> {
        self.with_throttle_engine(|engine, throttle| {
            let prepared = engine.save_entry(input)?;
            self.save_engine_write(engine, prepared, SaveTarget::Primary, throttle, || {})
        })
    }

    pub fn set_favorite(
        &self,
        entry_id: &str,
        favorite: bool,
    ) -> Result<EntryMeta, CommandError> {
        self.with_throttle_engine(|engine, throttle| {
            let prepared = engine.set_favorite(entry_id, favorite)?;
            self.save_engine_write(engine, prepared, SaveTarget::Primary, throttle, || {})
        })
    }

    pub fn delete_entry(&self, entry_id: &str) -> Result<(), CommandError> {
        self.with_throttle_engine(|engine, throttle| {
            let prepared = engine.delete_entry(entry_id)?;
            self.save_engine_write(engine, prepared, SaveTarget::Primary, throttle, || {})
        })
    }
}
