use std::collections::{HashMap, HashSet};

use secrecy::SecretString;

use crate::constants::{
    CLIPBOARD_CLEAR_MS, REVEAL_GRACE_MS, THROTTLE_FREE_ATTEMPTS, THROTTLE_MAX_DELAY_MS,
};
use crate::crypto::{KdfCost, derive_kek, unwrap_key};
use crate::envelope::Envelope;
use crate::error::VaultError;
use crate::health::{HealthReport, analyze};
use crate::import::duplicate_key;
use crate::key::{Key, RandomSource};
use crate::merge::{MergeOutcome, merge_vaults};
use crate::model::{
    Entry, EntryFilter, EntryInput, EntryKind, EntryMeta, EntrySort, PasswordHistoryItem,
    SecretField, Vault, VaultSettings,
};
use crate::search::search_meta;
use crate::totp::generate_code;
use crate::url::normalize_open_url;

const SECRET_UNAVAILABLE: &str = "Rahasia ini tidak tersedia untuk entri tersebut.";
const FIELD_UNUSED: &str = "Field ini tidak dipakai oleh jenis entri tersebut.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LockReason {
    Idle,
    Background,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LockOutcome {
    pub reason: LockReason,
    pub clipboard_lease_was_active: bool,
}

#[derive(Default)]
pub struct Session {
    envelope: Option<Envelope>,
    dek: Option<Key>,
    vault: Option<Vault>,
    secret_grants: HashMap<String, u64>,
    clipboard_expires_at: Option<u64>,
    background_since: Option<u64>,
    last_activity_ms: u64,
    failed_attempts: u32,
    throttle_until_ms: u64,
}

impl Session {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_unlocked(&self) -> bool {
        self.vault.is_some()
    }

    pub fn vault_id(&self) -> Option<&str> {
        self.envelope
            .as_ref()
            .map(|envelope| envelope.vault_id.as_str())
    }

    pub fn unlock(
        &mut self,
        envelope: &Envelope,
        master_password: &str,
        now_ms: u64,
    ) -> Result<(), VaultError> {
        let (vault, dek) = envelope.unlock(master_password)?;
        self.install(envelope, dek, vault, now_ms);
        Ok(())
    }

    pub fn unlock_with_dek(
        &mut self,
        envelope: &Envelope,
        dek: &Key,
        now_ms: u64,
    ) -> Result<(), VaultError> {
        let vault = envelope.unlock_with_dek(dek)?;
        let stored_dek = Key::from_bytes(*dek.expose());
        self.install(envelope, stored_dek, vault, now_ms);
        Ok(())
    }

    /// Menolak percobaan baru selama jeda setelah salah berulang masih berjalan.
    pub fn check_unlock_throttle(&self, now_ms: u64) -> Result<(), VaultError> {
        if now_ms < self.throttle_until_ms {
            let remaining_ms = self.throttle_until_ms - now_ms;
            let seconds = remaining_ms.div_ceil(1000).max(1);
            return Err(VaultError::TooManyAttempts(seconds));
        }
        Ok(())
    }

    pub fn register_unlock_failure(&mut self, now_ms: u64) {
        self.failed_attempts = self.failed_attempts.saturating_add(1);
        if self.failed_attempts >= THROTTLE_FREE_ATTEMPTS {
            let exponent = (self.failed_attempts - THROTTLE_FREE_ATTEMPTS).min(5);
            let delay_ms = (2000u64 << exponent).min(THROTTLE_MAX_DELAY_MS);
            self.throttle_until_ms = now_ms.saturating_add(delay_ms);
        }
    }

    pub fn reset_unlock_failures(&mut self) {
        self.failed_attempts = 0;
        self.throttle_until_ms = 0;
    }

    pub fn lock(&mut self, _now_ms: u64) -> bool {
        self.clear_session()
    }

    pub fn enforce_lock(&mut self, now_ms: u64) -> Option<LockOutcome> {
        if !self.is_unlocked() {
            return None;
        }
        let settings = self.lock_policy();
        if let Some(since) = self.background_since {
            if now_ms.saturating_sub(since) >= settings.background_grace_ms {
                return Some(self.lock_with(LockReason::Background));
            }
            return None;
        }
        if now_ms.saturating_sub(self.last_activity_ms) >= settings.idle_lock_ms {
            return Some(self.lock_with(LockReason::Idle));
        }
        None
    }

    pub fn on_background(&mut self, now_ms: u64) -> Option<LockOutcome> {
        if let Some(outcome) = self.enforce_lock(now_ms) {
            return Some(outcome);
        }
        if self.is_unlocked() {
            self.secret_grants.clear();
            if self.background_since.is_none() {
                self.background_since = Some(now_ms);
            }
        }
        None
    }

    pub fn on_foreground(&mut self, now_ms: u64) -> Option<LockOutcome> {
        if !self.is_unlocked() {
            return None;
        }
        if let Some(since) = self.background_since {
            let grace = self.lock_policy().background_grace_ms;
            if now_ms.saturating_sub(since) >= grace {
                return Some(self.lock_with(LockReason::Background));
            }
            self.background_since = None;
        }
        None
    }

    pub fn touch(&mut self, now_ms: u64) {
        self.enforce_lock(now_ms);
        self.touch_activity(now_ms);
    }

    pub fn list_entries(
        &mut self,
        filter: EntryFilter,
        sort: EntrySort,
        now_ms: u64,
    ) -> Result<Vec<EntryMeta>, VaultError> {
        self.require_unlocked(now_ms)?;
        let metas = self
            .vault
            .as_ref()
            .ok_or(VaultError::Locked)?
            .sorted_meta_by(&filter, sort);
        self.touch_activity(now_ms);
        Ok(metas)
    }

    pub fn search_entries(
        &mut self,
        query: &str,
        filter: EntryFilter,
        sort: EntrySort,
        now_ms: u64,
    ) -> Result<Vec<EntryMeta>, VaultError> {
        self.require_unlocked(now_ms)?;
        let metas = {
            let vault = self.vault.as_ref().ok_or(VaultError::Locked)?;
            search_meta(&vault.sorted_meta_by(&filter, sort), query)
        };
        self.touch_activity(now_ms);
        Ok(metas)
    }

    pub fn grant_secret(&mut self, id: &str, now_ms: u64) -> Result<(), VaultError> {
        self.require_unlocked(now_ms)?;
        let exists = self
            .vault
            .as_ref()
            .ok_or(VaultError::Locked)?
            .entry(id)
            .is_some();
        if !exists {
            return Err(VaultError::EntryNotFound);
        }
        let expires_at = now_ms.saturating_add(REVEAL_GRACE_MS);
        self.secret_grants.insert(id.to_string(), expires_at);
        self.touch_activity(now_ms);
        Ok(())
    }

    pub fn verify_master_password_and_grant(
        &mut self,
        id: &str,
        password: &str,
        now_ms: u64,
    ) -> Result<(), VaultError> {
        self.require_unlocked(now_ms)?;
        self.check_unlock_throttle(now_ms)?;
        if !self.password_matches(password)? {
            self.register_unlock_failure(now_ms);
            return Err(VaultError::InvalidCredentials);
        }
        self.reset_unlock_failures();
        self.grant_secret(id, now_ms)
    }

    /// Memeriksa kata sandi induk tanpa memberi izin membuka rahasia entri.
    pub fn verify_master_password(&mut self, password: &str, now_ms: u64) -> Result<(), VaultError> {
        self.require_unlocked(now_ms)?;
        self.check_unlock_throttle(now_ms)?;
        if !self.password_matches(password)? {
            self.register_unlock_failure(now_ms);
            return Err(VaultError::InvalidCredentials);
        }
        self.reset_unlock_failures();
        self.touch_activity(now_ms);
        Ok(())
    }

    fn password_matches(&self, password: &str) -> Result<bool, VaultError> {
        let header = self.envelope.as_ref().ok_or(VaultError::Locked)?;
        let dek = self.dek.as_ref().ok_or(VaultError::Locked)?;
        let kek = derive_kek(password, &header.kdf)?;
        Ok(match unwrap_key(&kek, &header.key_wrap) {
            Ok(derived) => derived.expose() == dek.expose(),
            Err(_) => false,
        })
    }

    pub fn reveal_secret(
        &mut self,
        id: &str,
        field: SecretField,
        now_ms: u64,
    ) -> Result<SecretString, VaultError> {
        self.require_entry_and_secret(id, now_ms)?;
        let secret = {
            let entry = self
                .vault
                .as_ref()
                .and_then(|vault| vault.entry(id))
                .ok_or(VaultError::EntryNotFound)?;
            entry
                .secret(field)
                .ok_or_else(|| VaultError::InvalidEntry(SECRET_UNAVAILABLE.to_string()))?
                .to_string()
        };
        self.touch_activity(now_ms);
        Ok(SecretString::from(secret))
    }

    pub fn secret_for_copy(
        &mut self,
        id: &str,
        field: SecretField,
        now_ms: u64,
    ) -> Result<SecretString, VaultError> {
        self.reveal_secret(id, field, now_ms)
    }

    pub fn reveal_password(
        &mut self,
        id: &str,
        now_ms: u64,
    ) -> Result<SecretString, VaultError> {
        self.reveal_secret(id, SecretField::Password, now_ms)
    }

    pub fn reveal_notes(&mut self, id: &str, now_ms: u64) -> Result<SecretString, VaultError> {
        self.reveal_secret(id, SecretField::Notes, now_ms)
    }

    pub fn password_history(
        &mut self,
        id: &str,
        now_ms: u64,
    ) -> Result<Vec<PasswordHistoryItem>, VaultError> {
        self.require_entry_and_secret(id, now_ms)?;
        let history = {
            let entry = self
                .vault
                .as_ref()
                .and_then(|vault| vault.entry(id))
                .ok_or(VaultError::EntryNotFound)?;
            if entry.kind != EntryKind::Login {
                return Err(VaultError::InvalidEntry(SECRET_UNAVAILABLE.to_string()));
            }
            entry.password_history.clone()
        };
        self.touch_activity(now_ms);
        Ok(history)
    }

    pub fn site_url(&mut self, id: &str, now_ms: u64) -> Result<String, VaultError> {
        self.require_unlocked(now_ms)?;
        let url = {
            let entry = self
                .vault
                .as_ref()
                .and_then(|vault| vault.entry(id))
                .ok_or(VaultError::EntryNotFound)?;
            if entry.kind != EntryKind::Login {
                return Err(VaultError::InvalidEntry(FIELD_UNUSED.to_string()));
            }
            normalize_open_url(&entry.url)?
        };
        self.touch_activity(now_ms);
        Ok(url)
    }

    pub fn username(&mut self, id: &str, now_ms: u64) -> Result<String, VaultError> {
        self.require_unlocked(now_ms)?;
        let username = self
            .vault
            .as_ref()
            .and_then(|vault| vault.entry(id))
            .map(|entry| entry.username.clone())
            .ok_or(VaultError::EntryNotFound)?;
        self.touch_activity(now_ms);
        Ok(username)
    }

    pub fn url(&mut self, id: &str, now_ms: u64) -> Result<String, VaultError> {
        self.require_unlocked(now_ms)?;
        let url = self
            .vault
            .as_ref()
            .and_then(|vault| vault.entry(id))
            .map(|entry| entry.url.clone())
            .ok_or(VaultError::EntryNotFound)?;
        self.touch_activity(now_ms);
        Ok(url)
    }

    pub fn password_for_copy(
        &mut self,
        id: &str,
        now_ms: u64,
    ) -> Result<SecretString, VaultError> {
        self.secret_for_copy(id, SecretField::Password, now_ms)
    }

    pub fn reveal_totp(&mut self, id: &str, now_ms: u64) -> Result<(String, u32), VaultError> {
        self.require_entry_and_secret(id, now_ms)?;
        let config = self
            .vault
            .as_ref()
            .and_then(|vault| vault.entry(id))
            .and_then(|entry| entry.totp.as_ref())
            .cloned()
            .ok_or_else(|| VaultError::InvalidEntry("Entri ini tidak memiliki kode 2FA.".into()))?;
        let result = generate_code(&config, now_ms)?;
        self.touch_activity(now_ms);
        Ok(result)
    }

    pub fn health_report(&mut self, now_ms: u64) -> Result<HealthReport, VaultError> {
        self.require_unlocked(now_ms)?;
        let report = analyze(self.vault.as_ref().ok_or(VaultError::Locked)?, now_ms);
        self.touch_activity(now_ms);
        Ok(report)
    }

    pub fn lock_settings(&mut self, now_ms: u64) -> Result<VaultSettings, VaultError> {
        self.require_unlocked(now_ms)?;
        let settings = self.vault.as_ref().ok_or(VaultError::Locked)?.settings;
        self.touch_activity(now_ms);
        Ok(settings)
    }

    pub fn stage_settings(
        &mut self,
        settings: VaultSettings,
        now_ms: u64,
    ) -> Result<Vault, VaultError> {
        self.require_unlocked(now_ms)?;
        settings.validate()?;
        let mut staged = self.vault.as_ref().ok_or(VaultError::Locked)?.clone();
        staged.settings = settings;
        self.touch_activity(now_ms);
        Ok(staged)
    }

    pub fn change_master_password(
        &mut self,
        current_password: &str,
        new_password: &str,
        cost: KdfCost,
        now_ms: u64,
        rng: &mut dyn RandomSource,
    ) -> Result<Envelope, VaultError> {
        self.require_unlocked(now_ms)?;
        self.check_unlock_throttle(now_ms)?;
        if !self.password_matches(current_password)? {
            self.register_unlock_failure(now_ms);
            return Err(VaultError::InvalidCredentials);
        }
        let wrapped = {
            let header = self.envelope.as_ref().ok_or(VaultError::Locked)?;
            let dek = self.dek.as_ref().ok_or(VaultError::Locked)?;
            header.rewrap_with_password(dek, new_password, cost, rng)?
        };
        self.touch_activity(now_ms);
        Ok(wrapped)
    }

    pub fn commit_master_password(
        &mut self,
        envelope: Envelope,
        now_ms: u64,
    ) -> Result<(), VaultError> {
        self.require_unlocked(now_ms)?;
        self.envelope = Some(envelope);
        self.reset_unlock_failures();
        self.touch_activity(now_ms);
        Ok(())
    }

    pub fn current_envelope_json(&self) -> Result<String, VaultError> {
        if !self.is_unlocked() {
            return Err(VaultError::Locked);
        }
        self.envelope
            .as_ref()
            .ok_or(VaultError::Locked)?
            .to_json()
    }

    /// Memasang brankas yang sudah dibuka dan diverifikasi, misalnya setelah memulihkan cadangan.
    /// Mengembalikan true bila sesi lama masih memegang sewa papan klip.
    pub fn install_restored(
        &mut self,
        envelope: &Envelope,
        dek: Key,
        vault: Vault,
        now_ms: u64,
    ) -> bool {
        let clipboard_lease_was_active = self.clipboard_expires_at.is_some();
        self.install(envelope, dek, vault, now_ms);
        clipboard_lease_was_active
    }

    pub fn stage_entry(
        &mut self,
        input: EntryInput,
        now_ms: u64,
        rng: &mut dyn RandomSource,
    ) -> Result<(Vault, EntryMeta), VaultError> {
        self.require_unlocked(now_ms)?;
        if let Some(id) = input.id.as_deref() {
            let vault = self.vault.as_ref().ok_or(VaultError::Locked)?;
            if vault.entry(id).is_none() {
                return Err(VaultError::EntryNotFound);
            }
            if !self.has_secret_grant(id, now_ms) {
                return Err(VaultError::VerificationRequired);
            }
        }
        let mut staged = self
            .vault
            .as_ref()
            .ok_or(VaultError::Locked)?
            .clone();
        let meta = staged.upsert(input, now_ms, rng)?;
        self.touch_activity(now_ms);
        Ok((staged, meta))
    }

    pub fn stage_favorite(
        &mut self,
        id: &str,
        favorite: bool,
        now_ms: u64,
    ) -> Result<(Vault, EntryMeta), VaultError> {
        self.require_unlocked(now_ms)?;
        let mut staged = self
            .vault
            .as_ref()
            .ok_or(VaultError::Locked)?
            .clone();
        let meta = staged.set_favorite(id, favorite, now_ms)?;
        self.touch_activity(now_ms);
        Ok((staged, meta))
    }

    pub fn stage_delete(&mut self, id: &str, now_ms: u64) -> Result<Vault, VaultError> {
        self.require_unlocked(now_ms)?;
        {
            let vault = self.vault.as_ref().ok_or(VaultError::Locked)?;
            if vault.entry(id).is_none() {
                return Err(VaultError::EntryNotFound);
            }
        }
        if !self.has_secret_grant(id, now_ms) {
            return Err(VaultError::VerificationRequired);
        }
        let mut staged = self
            .vault
            .as_ref()
            .ok_or(VaultError::Locked)?
            .clone();
        staged.remove(id)?;
        self.touch_activity(now_ms);
        Ok(staged)
    }

    pub fn seal_staged(
        &mut self,
        vault: &Vault,
        now_ms: u64,
        rng: &mut dyn RandomSource,
    ) -> Result<Envelope, VaultError> {
        self.require_unlocked(now_ms)?;
        let sealed = {
            let header = self.envelope.as_ref().ok_or(VaultError::Locked)?;
            let dek = self.dek.as_ref().ok_or(VaultError::Locked)?;
            header.seal_payload(dek, vault, rng)?
        };
        self.touch_activity(now_ms);
        Ok(sealed)
    }

    pub fn commit_staged(
        &mut self,
        vault: Vault,
        envelope: Envelope,
        now_ms: u64,
    ) -> Result<(), VaultError> {
        self.require_unlocked(now_ms)?;
        self.vault = Some(vault);
        self.envelope = Some(envelope);
        self.touch_activity(now_ms);
        Ok(())
    }

    pub fn stage_import(
        &mut self,
        entries: Vec<Entry>,
        now_ms: u64,
    ) -> Result<(Vault, usize), VaultError> {
        self.require_unlocked(now_ms)?;
        let mut staged = self.vault.as_ref().ok_or(VaultError::Locked)?.clone();
        let mut seen: HashSet<(String, String)> = staged
            .entries
            .iter()
            .filter(|entry| entry.kind == EntryKind::Login)
            .map(|entry| duplicate_key(&entry.title, &entry.username))
            .collect();
        let mut skipped_duplicates = 0usize;
        for entry in entries {
            if entry.kind == EntryKind::Login {
                let key = duplicate_key(&entry.title, &entry.username);
                if !seen.insert(key) {
                    skipped_duplicates += 1;
                    continue;
                }
            }
            staged.entries.push(entry);
        }
        self.touch_activity(now_ms);
        Ok((staged, skipped_duplicates))
    }

    pub fn merged_vault(
        &mut self,
        backup: &Vault,
        now_ms: u64,
    ) -> Result<(Vault, MergeOutcome), VaultError> {
        self.require_unlocked(now_ms)?;
        let current = self.vault.as_ref().ok_or(VaultError::Locked)?;
        Ok(merge_vaults(current, backup))
    }

    pub fn commit_merged(
        &mut self,
        vault: Vault,
        envelope: Envelope,
        now_ms: u64,
    ) -> Result<bool, VaultError> {
        self.require_unlocked(now_ms)?;
        self.vault = Some(vault);
        self.envelope = Some(envelope);
        let clipboard_lease_was_active = self.clear_grants_and_clipboard_lease();
        self.touch_activity(now_ms);
        Ok(clipboard_lease_was_active)
    }

    pub fn clear_grants_and_clipboard_lease(&mut self) -> bool {
        let clipboard_lease_was_active = self.clipboard_expires_at.is_some();
        self.secret_grants.clear();
        self.clipboard_expires_at = None;
        clipboard_lease_was_active
    }

    pub fn note_clipboard_write(&mut self, now_ms: u64) {
        self.enforce_lock(now_ms);
        if self.is_unlocked() {
            self.clipboard_expires_at = Some(now_ms.saturating_add(CLIPBOARD_CLEAR_MS));
            self.touch_activity(now_ms);
        }
    }

    pub fn take_due_clipboard_clear(&mut self, now_ms: u64) -> bool {
        match self.clipboard_expires_at {
            Some(expires_at) if now_ms >= expires_at => {
                self.clipboard_expires_at = None;
                true
            }
            _ => false,
        }
    }

    pub fn export_dek_base64(&self) -> Result<SecretString, VaultError> {
        self.dek
            .as_ref()
            .map(Key::to_base64)
            .ok_or(VaultError::Locked)
    }

    fn lock_policy(&self) -> VaultSettings {
        self.vault
            .as_ref()
            .map(|vault| vault.settings)
            .unwrap_or_default()
    }

    fn install(&mut self, envelope: &Envelope, dek: Key, vault: Vault, now_ms: u64) {
        self.envelope = Some(envelope.clone());
        self.dek = Some(dek);
        self.vault = Some(vault);
        self.secret_grants.clear();
        self.clipboard_expires_at = None;
        self.background_since = None;
        self.last_activity_ms = now_ms;
        self.failed_attempts = 0;
        self.throttle_until_ms = 0;
    }

    fn require_unlocked(&mut self, now_ms: u64) -> Result<(), VaultError> {
        self.enforce_lock(now_ms);
        if self.is_unlocked() {
            Ok(())
        } else {
            Err(VaultError::Locked)
        }
    }

    fn require_entry_and_secret(&mut self, id: &str, now_ms: u64) -> Result<(), VaultError> {
        self.require_unlocked(now_ms)?;
        let exists = self
            .vault
            .as_ref()
            .ok_or(VaultError::Locked)?
            .entry(id)
            .is_some();
        if !exists {
            return Err(VaultError::EntryNotFound);
        }
        if !self.has_secret_grant(id, now_ms) {
            return Err(VaultError::VerificationRequired);
        }
        Ok(())
    }

    fn has_secret_grant(&self, id: &str, now_ms: u64) -> bool {
        match self.secret_grants.get(id) {
            Some(&expires_at) => now_ms < expires_at,
            None => false,
        }
    }

    fn touch_activity(&mut self, now_ms: u64) {
        if self.is_unlocked() && self.background_since.is_none() {
            self.last_activity_ms = now_ms;
        }
    }

    fn lock_with(&mut self, reason: LockReason) -> LockOutcome {
        let clipboard_lease_was_active = self.clear_session();
        LockOutcome {
            reason,
            clipboard_lease_was_active,
        }
    }

    fn clear_session(&mut self) -> bool {
        let clipboard_lease_was_active = self.clipboard_expires_at.is_some();
        self.vault = None;
        self.dek = None;
        self.envelope = None;
        self.secret_grants.clear();
        self.clipboard_expires_at = None;
        self.background_since = None;
        self.last_activity_ms = 0;
        clipboard_lease_was_active
    }
}

#[cfg(test)]
mod tests {
    use secrecy::ExposeSecret;

    use super::{LockOutcome, LockReason, Session};
    use crate::constants::{
        BACKGROUND_GRACE_MS, CLIPBOARD_CLEAR_MS, IDLE_LOCK_MS, KDF_FLOOR_M_KIB, KDF_FLOOR_T,
        KEY_LEN, NONCE_LEN, REVEAL_GRACE_MS, SCHEMA_VERSION,
    };
    use crate::crypto::KdfCost;
    use crate::envelope::Envelope;
    use crate::error::VaultError;
    use crate::key::{FakeRng, Key, key_from_base64};
    use crate::merge::MergeOutcome;
    use crate::model::{
        CardFields, Entry, EntryFilter, EntryInput, EntryKind, EntryMeta, EntrySort,
        PasswordHistoryItem, SecretField, TotpChange, Vault, VaultSettings,
    };

    const MASTER: &str = "frasa induk yang benar";
    const WRONG_MASTER: &str = "frasa induk yang salah";

    fn fast_cost() -> KdfCost {
        KdfCost {
            m_cost_kib: KDF_FLOOR_M_KIB,
            t_cost: KDF_FLOOR_T,
            p_cost: 1,
        }
    }

    fn sample_entries() -> Vec<Entry> {
        vec![
            Entry {
                id: "b".to_string(),
                title: "Surel".to_string(),
                username: "sari".to_string(),
                password: "sandi-surel".to_string(),
                notes: String::new(),
                url: "https://surel.contoh.id".to_string(),
                favorite: false,
                created_at: None,
                updated_at: None,
                password_changed_at: None,
                totp: None,
                kind: Default::default(),
                tags: Vec::new(),
                card: None,
                password_history: Vec::new(),
            },
            Entry {
                id: "a".to_string(),
                title: "Bank".to_string(),
                username: "budi".to_string(),
                password: "sandi-bank".to_string(),
                notes: "catatan-bank".to_string(),
                url: "https://bank.contoh.id".to_string(),
                favorite: false,
                created_at: None,
                updated_at: None,
                password_changed_at: None,
                totp: None,
                kind: Default::default(),
                tags: Vec::new(),
                card: None,
                password_history: Vec::new(),
            },
            Entry {
                id: "c".to_string(),
                title: "alpha".to_string(),
                username: "citra".to_string(),
                password: "sandi-alpha".to_string(),
                notes: "catatan alpha".to_string(),
                url: "https://alpha.contoh.id".to_string(),
                favorite: false,
                created_at: None,
                updated_at: None,
                password_changed_at: None,
                totp: None,
                kind: Default::default(),
                tags: Vec::new(),
                card: None,
                password_history: Vec::new(),
            },
        ]
    }

    fn envelope_with_entries() -> Envelope {
        let (base, dek) =
            Envelope::create(MASTER, fast_cost(), &mut FakeRng::zeros()).unwrap();
        let vault = Vault {
            schema: SCHEMA_VERSION,
            entries: sample_entries(),
            settings: VaultSettings::default(),
        };
        base.seal_payload(&dek, &vault, &mut FakeRng::new([0x5au8; NONCE_LEN]))
            .unwrap()
    }

    fn unlocked_session(now_ms: u64) -> Session {
        let envelope = envelope_with_entries();
        let mut session = Session::new();
        session.unlock(&envelope, MASTER, now_ms).unwrap();
        session
    }

    fn input(
        id: Option<&str>,
        title: &str,
        username: &str,
        password: &str,
        notes: &str,
    ) -> EntryInput {
        input_lengkap(id, title, username, password, notes, "", false)
    }

    fn input_lengkap(
        id: Option<&str>,
        title: &str,
        username: &str,
        password: &str,
        notes: &str,
        url: &str,
        favorite: bool,
    ) -> EntryInput {
        EntryInput {
            id: id.map(str::to_string),
            kind: Default::default(),
            title: title.to_string(),
            username: username.to_string(),
            password: password.to_string(),
            notes: notes.to_string(),
            url: url.to_string(),
            favorite,
            totp: TotpChange::Keep,
            tags: Vec::new(),
            card: None,
        }
    }

    fn ids(metas: &[EntryMeta]) -> Vec<&str> {
        metas.iter().map(|meta| meta.id.as_str()).collect()
    }

    fn outcome(reason: LockReason, clipboard_lease_was_active: bool) -> LockOutcome {
        LockOutcome {
            reason,
            clipboard_lease_was_active,
        }
    }

    #[test]
    fn buka_dengan_kata_sandi_benar_dan_salah() {
        let envelope = envelope_with_entries();
        let mut session = Session::new();
        assert!(!session.is_unlocked());
        assert_eq!(session.vault_id(), None);
        assert!(matches!(
            session.unlock(&envelope, WRONG_MASTER, 0),
            Err(VaultError::InvalidCredentials)
        ));
        assert!(!session.is_unlocked());
        assert_eq!(session.vault_id(), None);
        assert_eq!(session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 0), Err(VaultError::Locked));

        session.unlock(&envelope, MASTER, 1_000).unwrap();
        assert!(session.is_unlocked());
        assert_eq!(session.vault_id(), Some(envelope.vault_id.as_str()));
        assert_eq!(ids(&session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 1_000).unwrap()), ["c", "a", "b"]);
    }

    #[test]
    fn buka_dengan_dek_dan_tolak_dek_salah() {
        let (envelope, dek) =
            Envelope::create(MASTER, fast_cost(), &mut FakeRng::zeros()).unwrap();
        let mut session = Session::new();
        let wrong = Key::from_bytes([0x99u8; KEY_LEN]);
        assert_eq!(
            session.unlock_with_dek(&envelope, &wrong, 0).unwrap_err(),
            VaultError::InvalidCredentials
        );
        assert!(!session.is_unlocked());

        session.unlock_with_dek(&envelope, &dek, 500).unwrap();
        assert!(session.is_unlocked());
        assert_eq!(session.vault_id(), Some(envelope.vault_id.as_str()));
        assert_eq!(
            session.export_dek_base64().unwrap().expose_secret().len(),
            44
        );
        assert_eq!(session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 500).unwrap(), Vec::<EntryMeta>::new());
    }

    #[test]
    fn unlock_gagal_tidak_mengubah_sesi_yang_sudah_terbuka() {
        let envelope = envelope_with_entries();
        let mut session = Session::new();
        session.unlock(&envelope, MASTER, 0).unwrap();
        assert_eq!(
            session.unlock(&envelope, WRONG_MASTER, 100).unwrap_err(),
            VaultError::InvalidCredentials
        );
        assert!(session.is_unlocked());
        assert_eq!(session.vault_id(), Some(envelope.vault_id.as_str()));
        assert_eq!(ids(&session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 100).unwrap()), ["c", "a", "b"]);
    }

    #[test]
    fn semua_metode_entri_saat_terkunci_mengembalikan_locked() {
        let mut session = Session::new();
        let empty = Vault::empty();
        let envelope = envelope_with_entries();
        let mut rng = FakeRng::zeros();

        assert!(!session.is_unlocked());
        assert_eq!(session.vault_id(), None);
        assert_eq!(session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 0), Err(VaultError::Locked));
        assert_eq!(session.search_entries("bank", EntryFilter::All, EntrySort::TitleAsc, 0), Err(VaultError::Locked));
        assert_eq!(session.grant_secret("a", 0), Err(VaultError::Locked));
        assert_eq!(
            session.verify_master_password_and_grant("a", MASTER, 0),
            Err(VaultError::Locked)
        );
        assert!(matches!(
            session.reveal_password("a", 0),
            Err(VaultError::Locked)
        ));
        assert!(matches!(
            session.reveal_notes("a", 0),
            Err(VaultError::Locked)
        ));
        assert_eq!(session.username("a", 0), Err(VaultError::Locked));
        assert_eq!(session.url("a", 0), Err(VaultError::Locked));
        assert!(matches!(
            session.password_for_copy("a", 0),
            Err(VaultError::Locked)
        ));
        assert_eq!(
            session.stage_entry(
                input(None, "Baru", "u", "p", ""),
                0,
                &mut rng
            ),
            Err(VaultError::Locked)
        );
        assert_eq!(
            session.stage_delete("a", 0),
            Err(VaultError::Locked)
        );
        assert_eq!(
            session.seal_staged(&empty, 0, &mut rng),
            Err(VaultError::Locked)
        );
        assert_eq!(
            session.commit_staged(Vault::empty(), envelope.clone(), 0),
            Err(VaultError::Locked)
        );
        assert!(matches!(
            session.export_dek_base64(),
            Err(VaultError::Locked)
        ));

        session.touch(1_000);
        session.note_clipboard_write(1_000);
        assert!(!session.take_due_clipboard_clear(1_000 + CLIPBOARD_CLEAR_MS));
        assert!(!session.lock(2_000));
        assert_eq!(session.enforce_lock(2_000), None);
        assert_eq!(session.on_foreground(2_000), None);
        assert_eq!(session.on_background(2_000), None);
        assert!(!session.is_unlocked());
    }

    #[test]
    fn daftar_terurut_dan_cari_hanya_metadata() {
        let mut session = unlocked_session(0);
        let all = session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 1).unwrap();
        assert_eq!(ids(&all), ["c", "a", "b"]);
        assert_eq!(all[0].title, "alpha");
        assert!(all[0].has_notes);
        assert_eq!(all[1].username, "budi");
        assert!(all[1].has_notes);
        assert_eq!(all[2].title, "Surel");
        assert!(!all[2].has_notes);

        assert_eq!(
            ids(&session.search_entries("", EntryFilter::All, EntrySort::TitleAsc, 2).unwrap()),
            ["c", "a", "b"]
        );
        assert_eq!(ids(&session.search_entries("bank", EntryFilter::All, EntrySort::TitleAsc, 3).unwrap()), ["a"]);
        assert_eq!(ids(&session.search_entries("surel", EntryFilter::All, EntrySort::TitleAsc, 4).unwrap()), ["b"]);
        assert_eq!(ids(&session.search_entries("citra", EntryFilter::All, EntrySort::TitleAsc, 5).unwrap()), ["c"]);
        assert_eq!(
            ids(&session.search_entries("alpha.contoh", EntryFilter::All, EntrySort::TitleAsc, 5).unwrap()),
            ["c"]
        );
        assert_eq!(
            session.search_entries("sandi", EntryFilter::All, EntrySort::TitleAsc, 6).unwrap(),
            Vec::<EntryMeta>::new()
        );
        assert_eq!(
            session.search_entries("catatan", EntryFilter::All, EntrySort::TitleAsc, 7).unwrap(),
            Vec::<EntryMeta>::new()
        );
    }

    #[test]
    fn url_tanpa_izin_dan_entry_tak_ada() {
        let mut session = unlocked_session(0);
        assert_eq!(session.url("a", 1_000).unwrap(), "https://bank.contoh.id");
        assert_eq!(session.url("tidak-ada", 1_000), Err(VaultError::EntryNotFound));
        assert!(matches!(
            session.reveal_password("a", 1_000),
            Err(VaultError::VerificationRequired)
        ));
    }

    #[test]
    fn favorit_di_stage_entry_naik_ke_atas_dan_bisa_dimatikan() {
        let mut session = unlocked_session(0);
        let mut rng = FakeRng::new(vec![0x11u8; 16]);
        let (staged, meta) = session
            .stage_entry(
                input_lengkap(
                    None,
                    "Zebra",
                    "zoe",
                    "sandi-zebra",
                    "",
                    "https://zebra.contoh.id",
                    true,
                ),
                1_000,
                &mut rng,
            )
            .unwrap();
        assert!(meta.favorite);
        assert_eq!(meta.url, "https://zebra.contoh.id");
        assert_eq!(
            ids(&staged.sorted_meta()),
            [meta.id.as_str(), "c", "a", "b"]
        );

        session.grant_secret("a", 1_500).unwrap();
        let (staged, updated) = session
            .stage_entry(
                input_lengkap(
                    Some("a"),
                    "Bank",
                    "budi",
                    "sandi-bank",
                    "catatan-bank",
                    "https://bank.contoh.id",
                    true,
                ),
                2_000,
                &mut FakeRng::zeros(),
            )
            .unwrap();
        assert!(updated.favorite);
        assert_eq!(ids(&staged.sorted_meta()), ["a", "c", "b"]);

        let (staged, updated) = session
            .stage_entry(
                input_lengkap(
                    Some("a"),
                    "Bank",
                    "budi",
                    "sandi-bank",
                    "catatan-bank",
                    "https://bank.contoh.id",
                    false,
                ),
                3_000,
                &mut FakeRng::zeros(),
            )
            .unwrap();
        assert!(!updated.favorite);
        assert_eq!(ids(&staged.sorted_meta()), ["c", "a", "b"]);
    }

    #[test]
    fn izin_rahasia_60_detik_tetap_tanpa_perpanjangan() {
        assert_eq!(REVEAL_GRACE_MS, 60_000);
        let mut session = unlocked_session(0);
        session.grant_secret("a", 1_000).unwrap();

        assert_eq!(
            session.reveal_password("a", 30_000).unwrap().expose_secret(),
            "sandi-bank"
        );
        assert_eq!(
            session.reveal_notes("a", 30_000).unwrap().expose_secret(),
            "catatan-bank"
        );
        assert_eq!(
            session.password_for_copy("a", 30_000).unwrap().expose_secret(),
            "sandi-bank"
        );
        assert_eq!(
            session.reveal_password("a", 60_999).unwrap().expose_secret(),
            "sandi-bank"
        );
        assert!(matches!(
            session.reveal_password("a", 61_000),
            Err(VaultError::VerificationRequired)
        ));
        assert!(matches!(
            session.reveal_notes("a", 61_000),
            Err(VaultError::VerificationRequired)
        ));
        assert!(matches!(
            session.password_for_copy("a", 61_000),
            Err(VaultError::VerificationRequired)
        ));
        assert_eq!(session.username("a", 61_000).unwrap(), "budi");
    }

    #[test]
    fn izin_per_entri_tidak_membuka_entri_lain() {
        let mut session = unlocked_session(0);
        session.grant_secret("b", 0).unwrap();
        assert!(matches!(
            session.reveal_password("a", 1_000),
            Err(VaultError::VerificationRequired)
        ));
        assert_eq!(
            session.reveal_password("b", 1_000).unwrap().expose_secret(),
            "sandi-surel"
        );
        assert_eq!(
            session.reveal_notes("b", 1_000).unwrap().expose_secret(),
            ""
        );
        assert_eq!(
            session.grant_secret("tidak-ada", 2_000),
            Err(VaultError::EntryNotFound)
        );
        assert!(matches!(
            session.reveal_password("a", 2_000),
            Err(VaultError::VerificationRequired)
        ));
    }

    #[test]
    fn username_tanpa_izin_dan_password_for_copy_butuh_izin() {
        let mut session = unlocked_session(0);
        assert_eq!(session.username("a", 1_000).unwrap(), "budi");
        assert!(matches!(
            session.password_for_copy("a", 1_000),
            Err(VaultError::VerificationRequired)
        ));
        assert!(matches!(
            session.reveal_password("a", 1_000),
            Err(VaultError::VerificationRequired)
        ));
        assert!(matches!(
            session.reveal_notes("a", 1_000),
            Err(VaultError::VerificationRequired)
        ));
        assert_eq!(
            session.username("tidak-ada", 1_000),
            Err(VaultError::EntryNotFound)
        );
        assert_eq!(
            session.grant_secret("tidak-ada", 1_000),
            Err(VaultError::EntryNotFound)
        );

        session.grant_secret("a", 1_000).unwrap();
        assert_eq!(
            session.password_for_copy("a", 2_000).unwrap().expose_secret(),
            "sandi-bank"
        );
    }

    #[test]
    fn reveal_entri_tak_ada_mengembalikan_entry_not_found() {
        let mut session = unlocked_session(0);
        assert!(matches!(
            session.reveal_password("tidak-ada", 1_000),
            Err(VaultError::EntryNotFound)
        ));
        assert!(matches!(
            session.reveal_notes("tidak-ada", 1_000),
            Err(VaultError::EntryNotFound)
        ));
        assert!(matches!(
            session.password_for_copy("tidak-ada", 1_000),
            Err(VaultError::EntryNotFound)
        ));
        assert!(matches!(
            session.reveal_password("a", 1_000),
            Err(VaultError::VerificationRequired)
        ));
    }

    #[test]
    fn verifikasi_kata_sandi_induk_salah_ditolak_tanpa_izin() {
        let mut session = unlocked_session(0);
        assert_eq!(
            session.verify_master_password_and_grant("a", WRONG_MASTER, 1_000),
            Err(VaultError::InvalidCredentials)
        );
        assert_eq!(
            session.verify_master_password_and_grant("tidak-ada", WRONG_MASTER, 1_000),
            Err(VaultError::InvalidCredentials)
        );
        assert!(matches!(
            session.reveal_password("a", 2_000),
            Err(VaultError::VerificationRequired)
        ));
        // Kegagalan tidak menggeser aktivitas terakhir.
        assert_eq!(session.enforce_lock(119_999), None);
        assert_eq!(
            session.enforce_lock(120_000),
            Some(outcome(LockReason::Idle, false))
        );
    }

    #[test]
    fn verifikasi_kata_sandi_induk_benar_memberi_izin_60_detik() {
        let mut session = unlocked_session(0);
        assert_eq!(
            session.verify_master_password_and_grant("tidak-ada", MASTER, 1_000),
            Err(VaultError::EntryNotFound)
        );
        assert!(matches!(
            session.reveal_password("a", 2_000),
            Err(VaultError::VerificationRequired)
        ));

        session
            .verify_master_password_and_grant("a", MASTER, 3_000)
            .unwrap();
        assert_eq!(
            session.reveal_password("a", 62_999).unwrap().expose_secret(),
            "sandi-bank"
        );
        assert!(matches!(
            session.reveal_password("a", 63_000),
            Err(VaultError::VerificationRequired)
        ));
    }

    #[test]
    fn kunci_diam_pada_tepat_120_detik() {
        assert_eq!(IDLE_LOCK_MS, 120_000);
        let mut session = unlocked_session(0);
        assert_eq!(session.enforce_lock(119_999), None);
        assert_eq!(
            session.enforce_lock(120_000),
            Some(outcome(LockReason::Idle, false))
        );
        assert_eq!(session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 120_000), Err(VaultError::Locked));
        assert!(!session.is_unlocked());
        assert_eq!(session.vault_id(), None);
        assert!(matches!(
            session.export_dek_base64(),
            Err(VaultError::Locked)
        ));
    }

    #[test]
    fn metode_sukses_menggeser_batas_diam() {
        let mut session = unlocked_session(0);
        assert!(session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 119_999).is_ok());
        assert_eq!(session.enforce_lock(239_998), None);
        assert_eq!(
            session.enforce_lock(239_999),
            Some(outcome(LockReason::Idle, false))
        );
    }

    #[test]
    fn touch_menggeser_batas_diam() {
        let mut session = unlocked_session(0);
        session.touch(100_000);
        assert_eq!(session.enforce_lock(219_999), None);
        assert_eq!(
            session.enforce_lock(220_000),
            Some(outcome(LockReason::Idle, false))
        );
    }

    #[test]
    fn latar_menghapus_izin_dan_kembali_sebelum_30_detik_tetap_terbuka() {
        assert_eq!(BACKGROUND_GRACE_MS, 30_000);
        let mut session = unlocked_session(0);
        session.grant_secret("a", 1_000).unwrap();
        assert_eq!(session.on_background(10_000), None);
        assert!(matches!(
            session.reveal_password("a", 20_000),
            Err(VaultError::VerificationRequired)
        ));
        assert_eq!(session.enforce_lock(39_999), None);
        assert_eq!(session.on_foreground(39_999), None);
        assert!(session.is_unlocked());
        assert!(matches!(
            session.reveal_password("a", 39_999),
            Err(VaultError::VerificationRequired)
        ));
    }

    #[test]
    fn latar_tepat_30_detik_mengunci_saat_kembali() {
        let mut session = unlocked_session(0);
        assert_eq!(session.on_background(10_000), None);
        assert_eq!(
            session.on_foreground(40_000),
            Some(outcome(LockReason::Background, false))
        );
        assert!(!session.is_unlocked());
        assert_eq!(session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 40_000), Err(VaultError::Locked));
        assert_eq!(session.on_foreground(41_000), None);
    }

    #[test]
    fn on_background_tidak_mereset_timer_latar() {
        let mut session = unlocked_session(0);
        assert_eq!(session.on_background(10_000), None);
        assert_eq!(session.on_background(20_000), None);
        assert_eq!(
            session.on_foreground(40_000),
            Some(outcome(LockReason::Background, false))
        );
        assert!(!session.is_unlocked());
    }

    #[test]
    fn on_foreground_membawa_status_sewa_papan_klip() {
        let mut session = unlocked_session(0);
        session.note_clipboard_write(5_000);
        assert_eq!(session.on_background(10_000), None);
        assert_eq!(
            session.on_foreground(40_000),
            Some(outcome(LockReason::Background, true))
        );
        assert!(!session.take_due_clipboard_clear(40_000));
    }

    #[test]
    fn on_background_saat_diam_sudah_lewat_mengembalikan_idle() {
        let mut session = unlocked_session(0);
        assert_eq!(
            session.on_background(120_000),
            Some(outcome(LockReason::Idle, false))
        );
        assert!(!session.is_unlocked());

        let mut with_lease = unlocked_session(0);
        with_lease.note_clipboard_write(1_000);
        assert_eq!(
            with_lease.on_background(121_000),
            Some(outcome(LockReason::Idle, true))
        );
        assert!(!with_lease.is_unlocked());
        assert!(!with_lease.take_due_clipboard_clear(121_000));
    }

    #[test]
    fn jam_mundur_tidak_mengunci() {
        let mut session = unlocked_session(1_000_000);
        assert_eq!(session.enforce_lock(500_000), None);
        assert!(session.is_unlocked());
        assert_eq!(session.enforce_lock(999_999), None);
        assert!(session.is_unlocked());
    }

    #[test]
    fn sewa_papan_klip_20_detik_dan_penggeseran_kedaluwarsa() {
        assert_eq!(CLIPBOARD_CLEAR_MS, 20_000);
        let mut session = unlocked_session(0);
        session.note_clipboard_write(1_000);
        assert!(!session.take_due_clipboard_clear(20_999));
        assert!(session.take_due_clipboard_clear(21_000));
        assert!(!session.take_due_clipboard_clear(21_001));

        let mut shifted = unlocked_session(0);
        shifted.note_clipboard_write(1_000);
        shifted.note_clipboard_write(5_000);
        assert!(!shifted.take_due_clipboard_clear(24_999));
        assert!(shifted.take_due_clipboard_clear(25_000));
        assert!(!shifted.take_due_clipboard_clear(25_000));
    }

    #[test]
    fn note_papan_klip_memperbarui_aktivitas_dan_kunci_idle_membawa_sewa() {
        let mut session = unlocked_session(0);
        session.note_clipboard_write(100_000);
        assert_eq!(session.enforce_lock(219_999), None);
        assert_eq!(
            session.enforce_lock(220_000),
            Some(outcome(LockReason::Idle, true))
        );
        assert!(!session.take_due_clipboard_clear(220_000));
        assert!(matches!(
            session.export_dek_base64(),
            Err(VaultError::Locked)
        ));
    }

    #[test]
    fn note_papan_klip_di_latar_tidak_menggeser_aktivitas() {
        let mut session = unlocked_session(0);
        assert_eq!(session.on_background(10_000), None);
        session.note_clipboard_write(20_000);
        assert_eq!(session.on_foreground(30_000), None);
        assert_eq!(
            session.enforce_lock(120_000),
            Some(outcome(LockReason::Idle, true))
        );
    }

    #[test]
    fn lock_mengembalikan_status_sewa_dan_membuang_sesi() {
        let mut session = unlocked_session(0);
        session.note_clipboard_write(1_000);
        assert!(session.lock(2_000));
        assert!(!session.is_unlocked());
        assert!(!session.take_due_clipboard_clear(u64::MAX));
        assert!(!session.lock(3_000));

        let mut session = unlocked_session(0);
        session.note_clipboard_write(1_000);
        assert!(session.take_due_clipboard_clear(21_000));
        assert!(!session.lock(22_000));

        let mut session = unlocked_session(0);
        assert!(!session.lock(0));
    }

    #[test]
    fn export_dek_base64_cocok_dengan_dek_envelope_lalu_locked_setelah_lock() {
        let (envelope, dek) =
            Envelope::create(MASTER, fast_cost(), &mut FakeRng::zeros()).unwrap();
        let mut session = Session::new();
        assert!(matches!(
            session.export_dek_base64(),
            Err(VaultError::Locked)
        ));
        session.unlock(&envelope, MASTER, 0).unwrap();

        let exported = session.export_dek_base64().unwrap();
        assert_eq!(exported.expose_secret().len(), 44);
        assert!(exported.expose_secret().is_ascii());
        let decoded = key_from_base64(exported.expose_secret()).unwrap();
        assert_eq!(decoded.expose(), dek.expose());
        let expected = dek.to_base64();
        assert_eq!(exported.expose_secret(), expected.expose_secret());

        assert!(!session.lock(1_000));
        assert!(matches!(
            session.export_dek_base64(),
            Err(VaultError::Locked)
        ));
        assert_eq!(session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 1_000), Err(VaultError::Locked));
    }

    #[test]
    fn unlock_ulang_mereset_izin_sewa_dan_timer_latar() {
        let envelope = envelope_with_entries();
        let mut session = Session::new();
        session.unlock(&envelope, MASTER, 0).unwrap();
        session.grant_secret("a", 1_000).unwrap();
        session.note_clipboard_write(2_000);
        assert_eq!(session.on_background(10_000), None);

        session.unlock(&envelope, MASTER, 20_000).unwrap();
        assert!(session.is_unlocked());
        assert!(matches!(
            session.reveal_password("a", 20_001),
            Err(VaultError::VerificationRequired)
        ));
        assert_eq!(session.enforce_lock(49_999), None);
        assert!(session.is_unlocked());
        assert!(!session.take_due_clipboard_clear(100_000));
        assert_eq!(
            session.enforce_lock(140_000),
            Some(outcome(LockReason::Idle, false))
        );
    }

    #[test]
    fn stage_entry_id_baru_tanpa_izin() {
        let mut session = unlocked_session(0);
        let mut rng = FakeRng::new(vec![0x11u8; 16]);
        let (staged, meta) = session
            .stage_entry(
                input(None, "  Baru  ", " anu ", "sandi-baru", "catatan"),
                1_000,
                &mut rng,
            )
            .unwrap();
        assert_eq!(meta.id, "11".repeat(16));
        assert_eq!(meta.title, "Baru");
        assert_eq!(meta.username, "anu");
        assert!(meta.has_notes);
        assert_eq!(staged.entry(&meta.id).unwrap().title, "Baru");
        assert_eq!(staged.entries.len(), 4);
        assert_eq!(staged.entry("a").unwrap().title, "Bank");
        assert_eq!(ids(&session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 1_000).unwrap()), ["c", "a", "b"]);
    }

    #[test]
    fn stage_entry_id_lama_cek_tak_ada_lalu_izin() {
        let mut session = unlocked_session(0);
        let mut rng = FakeRng::zeros();

        assert_eq!(
            session.stage_entry(
                input(Some("tidak-ada"), "Baru", "u", "p", ""),
                1_000,
                &mut rng,
            ),
            Err(VaultError::EntryNotFound)
        );
        assert_eq!(
            session.stage_entry(
                input(Some("a"), "Bank Baru", "budi2", "sandi2", "catatan2"),
                1_000,
                &mut rng,
            ),
            Err(VaultError::VerificationRequired)
        );
        assert_eq!(ids(&session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 1_000).unwrap()), ["c", "a", "b"]);

        session.grant_secret("a", 2_000).unwrap();
        let (staged, meta) = session
            .stage_entry(
                input(Some("a"), "Bank Baru", "budi2", "sandi2", "catatan2"),
                3_000,
                &mut rng,
            )
            .unwrap();
        assert_eq!(meta.id, "a");
        assert_eq!(meta.title, "Bank Baru");
        assert_eq!(meta.username, "budi2");
        assert_eq!(staged.entry("a").unwrap().password, "sandi2");
        assert_eq!(staged.entries.len(), 3);
        assert_eq!(session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 3_000).unwrap()[1].title, "Bank");
    }

    #[test]
    fn stage_delete_cek_tak_ada_lalu_izin() {
        let mut session = unlocked_session(0);
        assert_eq!(
            session.stage_delete("tidak-ada", 1_000),
            Err(VaultError::EntryNotFound)
        );
        assert_eq!(
            session.stage_delete("a", 1_000),
            Err(VaultError::VerificationRequired)
        );
        assert_eq!(ids(&session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 1_000).unwrap()), ["c", "a", "b"]);

        session.grant_secret("a", 2_000).unwrap();
        let staged = session.stage_delete("a", 3_000).unwrap();
        assert!(staged.entry("a").is_none());
        assert_eq!(staged.entries.len(), 2);
        assert!(staged.entry("b").is_some());
        assert!(staged.entry("c").is_some());
        assert_eq!(ids(&session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 3_000).unwrap()), ["c", "a", "b"]);
    }

    #[test]
    fn seal_staged_menghasilkan_envelope_baru_lalu_commit_mengganti_daftar() {
        let envelope = envelope_with_entries();
        let mut session = Session::new();
        session.unlock(&envelope, MASTER, 0).unwrap();

        let mut id_rng = FakeRng::new(vec![0x22u8; 16]);
        let (staged, meta) = session
            .stage_entry(
                input(None, "Baru", "ani", "sandi-ani", "catatan ani"),
                1_000,
                &mut id_rng,
            )
            .unwrap();

        let mut seal_rng = FakeRng::new([0x77u8; NONCE_LEN]);
        let sealed = session.seal_staged(&staged, 2_000, &mut seal_rng).unwrap();
        assert_ne!(sealed, envelope);
        assert_eq!(sealed.format, envelope.format);
        assert_eq!(sealed.vault_id, envelope.vault_id);
        assert_eq!(sealed.kdf, envelope.kdf);
        assert_eq!(sealed.key_wrap, envelope.key_wrap);
        assert_ne!(sealed.payload, envelope.payload);

        let exported = session.export_dek_base64().unwrap();
        let dek = key_from_base64(exported.expose_secret()).unwrap();
        assert_eq!(sealed.unlock_with_dek(&dek).unwrap(), staged);
        assert_eq!(sealed.unlock(MASTER).unwrap().0, staged);
        assert_eq!(envelope.unlock(MASTER).unwrap().0.entries.len(), 3);

        assert_eq!(ids(&session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 2_000).unwrap()), ["c", "a", "b"]);
        assert_eq!(session.vault_id(), Some(envelope.vault_id.as_str()));

        session
            .commit_staged(staged.clone(), sealed.clone(), 3_000)
            .unwrap();
        let list = session.list_entries(EntryFilter::All, EntrySort::TitleAsc, 3_000).unwrap();
        assert_eq!(list.len(), 4);
        assert!(list.iter().any(|item| item.id == meta.id && item.title == "Baru"));
        assert_eq!(session.vault_id(), Some(envelope.vault_id.as_str()));

        let mut reopened = Session::new();
        reopened.unlock(&sealed, MASTER, 0).unwrap();
        let reopened_list = reopened.list_entries(EntryFilter::All, EntrySort::TitleAsc, 0).unwrap();
        assert_eq!(reopened_list.len(), 4);
        assert!(
            reopened_list
                .iter()
                .any(|item| item.id == meta.id && item.title == "Baru")
        );
    }

    #[test]
    fn commit_staged_saat_terkunci_atau_diam_lewat_mengembalikan_locked() {
        let envelope = envelope_with_entries();
        let mut session = Session::new();
        assert_eq!(
            session.commit_staged(Vault::empty(), envelope.clone(), 0),
            Err(VaultError::Locked)
        );

        let mut session = unlocked_session(0);
        assert_eq!(
            session.commit_staged(Vault::empty(), envelope.clone(), 120_000),
            Err(VaultError::Locked)
        );
        assert!(!session.is_unlocked());

        let mut session = unlocked_session(0);
        session.lock(1_000);
        assert_eq!(
            session.commit_staged(Vault::empty(), envelope, 2_000),
            Err(VaultError::Locked)
        );
    }

    const RAHASIA_TIDAK_TERSEDIA: &str =
        "Rahasia ini tidak tersedia untuk entri tersebut.";
    const FIELD_TIDAK_DIPAKAI: &str = "Field ini tidak dipakai oleh jenis entri tersebut.";

    fn entry_dari(
        id: &str,
        kind: EntryKind,
        title: &str,
        username: &str,
        password: &str,
        notes: &str,
        url: &str,
    ) -> Entry {
        let mut input = EntryInput {
            id: None,
            kind,
            title: title.to_string(),
            username: username.to_string(),
            password: password.to_string(),
            notes: notes.to_string(),
            url: url.to_string(),
            favorite: false,
            totp: TotpChange::Keep,
            tags: Vec::new(),
            card: None,
        };
        if kind == EntryKind::Card {
            input.username.clear();
            input.password.clear();
            input.url.clear();
            input.card = Some(CardFields {
                holder: "Budi Santoso".to_string(),
                number: "4111 1111 1111 1111".to_string(),
                expiry: "01/30".to_string(),
                security_code: "123".to_string(),
            });
        }
        if kind == EntryKind::Note {
            input.username.clear();
            input.password.clear();
            input.url.clear();
        }
        let mut fresh = Vault::empty();
        fresh
            .upsert(input, 0, &mut FakeRng::new(vec![0x42u8; 16]))
            .unwrap();
        let mut entry = fresh.entries.remove(0);
        entry.id = id.to_string();
        entry.created_at = None;
        entry.updated_at = None;
        entry.password_changed_at = None;
        entry
    }

    fn session_dengan(entries: Vec<Entry>, now_ms: u64) -> Session {
        let (base, dek) = Envelope::create(MASTER, fast_cost(), &mut FakeRng::zeros()).unwrap();
        let vault = Vault {
            schema: SCHEMA_VERSION,
            entries,
            settings: VaultSettings::default(),
        };
        let sealed = base
            .seal_payload(&dek, &vault, &mut FakeRng::new([0x5au8; NONCE_LEN]))
            .unwrap();
        let mut session = Session::new();
        session.unlock(&sealed, MASTER, now_ms).unwrap();
        session
    }

    fn semua_jenis() -> Vec<Entry> {
        let mut login = entry_dari(
            "login",
            EntryKind::Login,
            "Bank",
            "budi",
            "sandi-login",
            "catatan login",
            "contoh.id/masuk",
        );
        login.password_history = vec![
            PasswordHistoryItem {
                password: "sandi-baru".to_string(),
                replaced_at: 3_000,
            },
            PasswordHistoryItem {
                password: "sandi-lama".to_string(),
                replaced_at: 1_000,
            },
        ];
        vec![
            login,
            entry_dari("card", EntryKind::Card, "Kartu", "", "", "catatan kartu", ""),
            entry_dari("note", EntryKind::Note, "Catatan", "", "", "isi catatan rahasia", ""),
        ]
    }

    #[test]
    fn reveal_secret_mengembalikan_nilai_per_jenis_dan_menolak_field_salah() {
        let mut session = session_dengan(semua_jenis(), 0);
        for id in ["login", "card", "note"] {
            session.grant_secret(id, 0).unwrap();
        }
        let tidak_tersedia =
            || VaultError::InvalidEntry(RAHASIA_TIDAK_TERSEDIA.to_string());
        let kartu = [
            SecretField::CardNumber,
            SecretField::CardExpiry,
            SecretField::CardSecurityCode,
            SecretField::CardHolder,
        ];

        assert_eq!(
            session
                .reveal_secret("login", SecretField::Password, 1)
                .unwrap()
                .expose_secret(),
            "sandi-login"
        );
        assert_eq!(
            session
                .reveal_secret("login", SecretField::Notes, 1)
                .unwrap()
                .expose_secret(),
            "catatan login"
        );
        for field in kartu {
            assert_eq!(
                session.reveal_secret("login", field, 1).unwrap_err(),
                tidak_tersedia()
            );
        }

        assert_eq!(
            session
                .reveal_secret("card", SecretField::CardNumber, 1)
                .unwrap()
                .expose_secret(),
            "4111111111111111"
        );
        assert_eq!(
            session
                .reveal_secret("card", SecretField::CardExpiry, 1)
                .unwrap()
                .expose_secret(),
            "01/30"
        );
        assert_eq!(
            session
                .reveal_secret("card", SecretField::CardSecurityCode, 1)
                .unwrap()
                .expose_secret(),
            "123"
        );
        assert_eq!(
            session
                .reveal_secret("card", SecretField::CardHolder, 1)
                .unwrap()
                .expose_secret(),
            "Budi Santoso"
        );
        assert_eq!(
            session
                .reveal_secret("card", SecretField::Notes, 1)
                .unwrap()
                .expose_secret(),
            "catatan kartu"
        );
        assert_eq!(
            session
                .reveal_secret("card", SecretField::Password, 1)
                .unwrap_err(),
            tidak_tersedia()
        );

        assert_eq!(
            session
                .reveal_secret("note", SecretField::Notes, 1)
                .unwrap()
                .expose_secret(),
            "isi catatan rahasia"
        );
        for field in [SecretField::Password]
            .into_iter()
            .chain(kartu)
        {
            assert_eq!(
                session.reveal_secret("note", field, 1).unwrap_err(),
                tidak_tersedia(),
                "{field:?}"
            );
        }
    }

    #[test]
    fn secret_for_copy_mengikuti_aturan_field_dan_izin() {
        let mut session = session_dengan(semua_jenis(), 0);
        assert!(matches!(
            session.secret_for_copy("login", SecretField::Password, 1),
            Err(VaultError::VerificationRequired)
        ));
        assert!(matches!(
            session.secret_for_copy("tidak-ada", SecretField::Password, 1),
            Err(VaultError::EntryNotFound)
        ));
        session.grant_secret("card", 1).unwrap();
        assert_eq!(
            session
                .secret_for_copy("card", SecretField::CardNumber, 2)
                .unwrap()
                .expose_secret(),
            "4111111111111111"
        );
        assert_eq!(
            session
                .secret_for_copy("card", SecretField::CardSecurityCode, 2)
                .unwrap()
                .expose_secret(),
            "123"
        );
        assert_eq!(
            session
                .secret_for_copy("card", SecretField::Password, 2)
                .unwrap_err(),
            VaultError::InvalidEntry(RAHASIA_TIDAK_TERSEDIA.to_string())
        );
        session.grant_secret("login", 2).unwrap();
        assert_eq!(
            session
                .secret_for_copy("login", SecretField::Password, 3)
                .unwrap()
                .expose_secret(),
            "sandi-login"
        );
        session.grant_secret("note", 3).unwrap();
        assert_eq!(
            session
                .secret_for_copy("note", SecretField::Notes, 4)
                .unwrap()
                .expose_secret(),
            "isi catatan rahasia"
        );
    }

    #[test]
    fn kartu_tanpa_data_kartu_menolak_field_kartu_tetapi_catatan_tetap_ada() {
        let mut card = entry_dari("card", EntryKind::Card, "Kartu", "", "", "catatan", "");
        card.card = None;
        let mut session = session_dengan(vec![card], 0);
        session.grant_secret("card", 0).unwrap();
        for field in [
            SecretField::CardNumber,
            SecretField::CardExpiry,
            SecretField::CardSecurityCode,
            SecretField::CardHolder,
        ] {
            assert_eq!(
                session.reveal_secret("card", field, 1).unwrap_err(),
                VaultError::InvalidEntry(RAHASIA_TIDAK_TERSEDIA.to_string())
            );
        }
        assert_eq!(
            session
                .reveal_secret("card", SecretField::Notes, 1)
                .unwrap()
                .expose_secret(),
            "catatan"
        );
    }

    #[test]
    fn reveal_dan_salin_secret_butuh_izin_lalu_menggeser_batas_diam() {
        let mut session = session_dengan(semua_jenis(), 0);
        assert!(matches!(
            session.reveal_secret("login", SecretField::Password, 1_000),
            Err(VaultError::VerificationRequired)
        ));
        assert!(matches!(
            session.secret_for_copy("card", SecretField::CardNumber, 1_000),
            Err(VaultError::VerificationRequired)
        ));
        assert_eq!(session.enforce_lock(119_999), None);

        session.grant_secret("login", 2_000).unwrap();
        assert_eq!(
            session
                .reveal_secret("login", SecretField::Password, 50_000)
                .unwrap()
                .expose_secret(),
            "sandi-login"
        );
        assert_eq!(session.enforce_lock(169_999), None);
        assert_eq!(
            session.enforce_lock(170_000),
            Some(outcome(LockReason::Idle, false))
        );

        let mut session = session_dengan(semua_jenis(), 0);
        session.grant_secret("card", 2_000).unwrap();
        assert_eq!(
            session
                .secret_for_copy("card", SecretField::CardHolder, 50_000)
                .unwrap()
                .expose_secret(),
            "Budi Santoso"
        );
        assert_eq!(session.enforce_lock(169_999), None);
        assert_eq!(
            session.enforce_lock(170_000),
            Some(outcome(LockReason::Idle, false))
        );
    }

    #[test]
    fn metode_rahasia_baru_entri_hilang_mengembalikan_entry_not_found() {
        let mut session = session_dengan(semua_jenis(), 0);
        for field in [
            SecretField::Password,
            SecretField::Notes,
            SecretField::CardNumber,
        ] {
            assert_eq!(
                session.reveal_secret("tidak-ada", field, 1).unwrap_err(),
                VaultError::EntryNotFound
            );
            assert_eq!(
                session.secret_for_copy("tidak-ada", field, 1).unwrap_err(),
                VaultError::EntryNotFound
            );
        }
        assert_eq!(
            session.password_history("tidak-ada", 1).unwrap_err(),
            VaultError::EntryNotFound
        );
        assert_eq!(
            session.site_url("tidak-ada", 1).unwrap_err(),
            VaultError::EntryNotFound
        );
    }

    #[test]
    fn password_history_login_terbaru_dulu_dan_khusus_login() {
        let mut entries = semua_jenis();
        entries.push(entry_dari("kosong", EntryKind::Login, "Kosong", "u", "p", "", ""));
        let mut session = session_dengan(entries, 0);
        assert!(matches!(
            session.password_history("login", 1_000),
            Err(VaultError::VerificationRequired)
        ));
        for id in ["login", "card", "note", "kosong"] {
            session.grant_secret(id, 1_000).unwrap();
        }
        assert!(session.password_history("kosong", 1_000).unwrap().is_empty());
        assert_eq!(
            session.password_history("login", 50_000).unwrap(),
            vec![
                PasswordHistoryItem {
                    password: "sandi-baru".to_string(),
                    replaced_at: 3_000,
                },
                PasswordHistoryItem {
                    password: "sandi-lama".to_string(),
                    replaced_at: 1_000,
                },
            ]
        );
        assert_eq!(session.enforce_lock(169_999), None);
        assert_eq!(
            session.enforce_lock(170_000),
            Some(outcome(LockReason::Idle, false))
        );

        let mut session = session_dengan(semua_jenis(), 0);
        session.grant_secret("card", 0).unwrap();
        session.grant_secret("note", 0).unwrap();
        for id in ["card", "note"] {
            assert_eq!(
                session.password_history(id, 1).unwrap_err(),
                VaultError::InvalidEntry(RAHASIA_TIDAK_TERSEDIA.to_string())
            );
        }
    }

    #[test]
    fn site_url_menormalkan_url_login_dan_menolak_jenis_lain() {
        let mut session = session_dengan(
            vec![entry_dari(
                "login",
                EntryKind::Login,
                "Bank",
                "budi",
                "sandi",
                "",
                "contoh.id/masuk",
            )],
            0,
        );
        assert_eq!(
            session.site_url("login", 50_000).unwrap(),
            "https://contoh.id/masuk"
        );
        assert_eq!(session.enforce_lock(169_999), None);
        assert_eq!(
            session.enforce_lock(170_000),
            Some(outcome(LockReason::Idle, false))
        );

        let mut session = session_dengan(
            vec![
                entry_dari("kosong", EntryKind::Login, "Kosong", "u", "p", "", ""),
                entry_dari(
                    "skema",
                    EntryKind::Login,
                    "Skema",
                    "u",
                    "p",
                    "",
                    "javascript:alert(1)",
                ),
                entry_dari("rusak", EntryKind::Login, "Rusak", "u", "p", "", "https://"),
                entry_dari("card", EntryKind::Card, "Kartu", "", "", "", ""),
                entry_dari("note", EntryKind::Note, "Catatan", "", "", "isi", ""),
            ],
            0,
        );
        assert_eq!(
            session.site_url("kosong", 1).unwrap_err(),
            VaultError::InvalidEntry("URL belum diisi.".to_string())
        );
        assert_eq!(
            session.site_url("skema", 1).unwrap_err(),
            VaultError::InvalidEntry("URL hanya boleh http atau https.".to_string())
        );
        assert_eq!(
            session.site_url("rusak", 1).unwrap_err(),
            VaultError::InvalidEntry("URL tidak valid.".to_string())
        );
        for id in ["card", "note"] {
            assert_eq!(
                session.site_url(id, 1).unwrap_err(),
                VaultError::InvalidEntry(FIELD_TIDAK_DIPAKAI.to_string())
            );
        }
        assert_eq!(
            session.enforce_lock(120_000),
            Some(outcome(LockReason::Idle, false))
        );
    }

    #[test]
    fn stage_import_melewati_duplikat_existing_dan_internal_dan_menggeser_aktivitas() {
        let mut session = unlocked_session(0);
        let before = session.vault.clone();
        let incoming = vec![
            entry_dari("tolak-1", EntryKind::Login, " surel ", " SARI ", "x", "", ""),
            entry_dari("terima-1", EntryKind::Login, "Baru", "budi", "sandi1", "", ""),
            entry_dari("tolak-2", EntryKind::Login, "baru", "BUDI", "sandi2", "", ""),
            entry_dari("terima-2", EntryKind::Login, "BARU", "citra", "sandi3", "", ""),
            entry_dari("baru-card", EntryKind::Card, "Kartu", "", "", "catatan", ""),
        ];
        let (staged, skipped) = session.stage_import(incoming, 50_000).unwrap();
        assert_eq!(skipped, 2);
        let ids: Vec<&str> = staged.entries.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(ids, ["b", "a", "c", "terima-1", "terima-2", "baru-card"]);
        assert_eq!(staged.schema, SCHEMA_VERSION);
        assert_eq!(session.vault, before);
        assert_eq!(session.enforce_lock(169_999), None);
        assert_eq!(
            session.enforce_lock(170_000),
            Some(outcome(LockReason::Idle, false))
        );
    }

    #[test]
    fn merged_vault_tidak_menyentuh_aktivitas_atau_vault_sesi() {
        let mut session = unlocked_session(1_000);
        let before = session.vault.clone();
        let mut sample = sample_entries();
        let mut backup_b = sample.remove(0);
        backup_b.updated_at = None;
        let mut backup_a = sample.remove(0);
        backup_a.title = "Bank Baru".to_string();
        backup_a.updated_at = Some(500);
        let mut backup_c = sample.remove(0);
        backup_c.updated_at = Some(0);
        let mut backup_new = entry_dari("baru", EntryKind::Login, "Baru", "u", "p", "", "");
        backup_new.updated_at = Some(1);
        let backup = Vault {
            schema: SCHEMA_VERSION,
            entries: vec![backup_a, backup_new, backup_b, backup_c],
            settings: VaultSettings::default(),
        };

        let (merged, merge) = session.merged_vault(&backup, 50_000).unwrap();
        assert_eq!(
            merge,
            MergeOutcome {
                added: 1,
                updated: 1,
                unchanged: 2,
            }
        );
        let ids: Vec<&str> = merged.entries.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(ids, ["b", "a", "c", "baru"]);
        assert_eq!(merged.entry("a").unwrap().title, "Bank Baru");
        assert_eq!(merged.entry("b").unwrap().title, "Surel");
        assert_eq!(merged.entry("c").unwrap().title, "alpha");
        assert_eq!(merged.entry("baru").unwrap().title, "Baru");
        assert_eq!(session.vault, before);
        assert_eq!(session.last_activity_ms, 1_000);
        assert_eq!(session.enforce_lock(120_999), None);
        assert_eq!(
            session.enforce_lock(121_000),
            Some(outcome(LockReason::Idle, false))
        );
    }

    #[test]
    fn commit_merged_mengganti_isi_membersihkan_hibah_dan_sewa_lalu_menggeser_aktivitas() {
        let mut session = unlocked_session(0);
        session.grant_secret("a", 1_000).unwrap();
        session.note_clipboard_write(2_000);
        let merged = Vault {
            schema: SCHEMA_VERSION,
            entries: vec![
                entry_dari("a", EntryKind::Login, "Bank", "budi", "sandi-bank", "", ""),
                entry_dari("cartu", EntryKind::Card, "Kartu", "", "", "catatan", ""),
            ],
            settings: VaultSettings::default(),
        };
        let sealed = session
            .seal_staged(&merged, 3_000, &mut FakeRng::new([0x33u8; NONCE_LEN]))
            .unwrap();
        let lease_was_active = session
            .commit_merged(merged.clone(), sealed, 50_000)
            .unwrap();
        assert!(lease_was_active);
        assert!(matches!(
            session.reveal_secret("a", SecretField::Password, 50_000),
            Err(VaultError::VerificationRequired)
        ));
        assert!(!session.take_due_clipboard_clear(u64::MAX));
        assert!(!session.clear_grants_and_clipboard_lease());
        assert_eq!(session.last_activity_ms, 50_000);
        let list = session
            .list_entries(EntryFilter::All, EntrySort::TitleAsc, 50_000)
            .unwrap();
        assert_eq!(ids(&list), ["a", "cartu"]);
        assert_eq!(session.enforce_lock(169_999), None);
        assert_eq!(
            session.enforce_lock(170_000),
            Some(outcome(LockReason::Idle, false))
        );

        let mut session = unlocked_session(0);
        let merged = Vault::empty();
        let sealed = session
            .seal_staged(&merged, 3_000, &mut FakeRng::new([0x34u8; NONCE_LEN]))
            .unwrap();
        assert!(!session.commit_merged(merged, sealed, 4_000).unwrap());

        let mut session = unlocked_session(0);
        let locked = session.commit_merged(Vault::empty(), envelope_with_entries(), 120_000);
        assert_eq!(locked.unwrap_err(), VaultError::Locked);
        assert!(!session.is_unlocked());
    }

    #[test]
    fn clear_grants_dan_sewa_selalu_bisa_dipanggil() {
        let mut session = Session::new();
        assert!(!session.clear_grants_and_clipboard_lease());

        let mut session = unlocked_session(0);
        session.grant_secret("a", 1_000).unwrap();
        assert!(!session.clear_grants_and_clipboard_lease());
        assert!(matches!(
            session.reveal_secret("a", SecretField::Password, 1_001),
            Err(VaultError::VerificationRequired)
        ));

        session.grant_secret("a", 1_002).unwrap();
        session.note_clipboard_write(1_003);
        assert!(session.clear_grants_and_clipboard_lease());
        assert!(!session.clear_grants_and_clipboard_lease());
        assert!(matches!(
            session.reveal_secret("a", SecretField::Password, 1_004),
            Err(VaultError::VerificationRequired)
        ));
        assert!(!session.take_due_clipboard_clear(u64::MAX));
    }

    #[test]
    fn metode_sesi_baru_saat_terkunci_mengembalikan_locked() {
        let mut session = Session::new();
        let entry = entry_dari("x", EntryKind::Login, "X", "u", "p", "", "");
        let envelope = envelope_with_entries();
        let empty = Vault::empty();
        assert!(matches!(
            session.reveal_secret("a", SecretField::Password, 0),
            Err(VaultError::Locked)
        ));
        assert!(matches!(
            session.secret_for_copy("a", SecretField::Notes, 0),
            Err(VaultError::Locked)
        ));
        assert_eq!(session.password_history("a", 0), Err(VaultError::Locked));
        assert_eq!(session.site_url("a", 0), Err(VaultError::Locked));
        assert_eq!(
            session.stage_import(vec![entry], 0).unwrap_err(),
            VaultError::Locked
        );
        assert_eq!(
            session.merged_vault(&empty, 0).unwrap_err(),
            VaultError::Locked
        );
        assert_eq!(
            session.commit_merged(empty, envelope, 0).unwrap_err(),
            VaultError::Locked
        );
        assert!(!session.clear_grants_and_clipboard_lease());
    }
}
