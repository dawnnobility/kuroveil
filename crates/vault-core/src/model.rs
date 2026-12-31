use std::cmp::Reverse;
use std::fmt;

use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::constants::{
    BACKGROUND_GRACE_CHOICES_MS, BACKGROUND_GRACE_MS, IDLE_LOCK_CHOICES_MS, IDLE_LOCK_MS,
    PASSWORD_HISTORY_MAX_ITEMS, SCHEMA_VERSION,
};
use crate::error::VaultError;
use crate::key::{random_hex, RandomSource};
use crate::totp::normalize_config;
use crate::validation::{KIND_CHANGE_ERROR, invalid, validate_entry};

const ID_MAX_ATTEMPTS: usize = 32;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    #[default]
    Login,
    Card,
    Note,
}

impl Zeroize for EntryKind {
    fn zeroize(&mut self) {}
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CardFields {
    pub holder: String,
    pub number: String,
    pub expiry: String,
    pub security_code: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PasswordHistoryItem {
    pub password: String,
    pub replaced_at: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SecretField {
    Password,
    Notes,
    CardNumber,
    CardExpiry,
    CardSecurityCode,
    CardHolder,
}

pub use crate::totp::{TotpChange, TotpConfig, TotpInput};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Zeroize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VaultSettings {
    pub idle_lock_ms: u64,
    pub background_grace_ms: u64,
}

impl Default for VaultSettings {
    fn default() -> Self {
        Self {
            idle_lock_ms: IDLE_LOCK_MS,
            background_grace_ms: BACKGROUND_GRACE_MS,
        }
    }
}

impl VaultSettings {
    pub fn validate(&self) -> Result<(), VaultError> {
        if !IDLE_LOCK_CHOICES_MS.contains(&self.idle_lock_ms)
            || !BACKGROUND_GRACE_CHOICES_MS.contains(&self.background_grace_ms)
        {
            return Err(VaultError::InvalidEntry(
                "Pilihan kunci otomatis tidak didukung.".to_string(),
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    pub id: String,
    #[serde(default)]
    pub kind: EntryKind,
    pub title: String,
    pub username: String,
    pub password: String,
    pub notes: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub created_at: Option<u64>,
    #[serde(default)]
    pub updated_at: Option<u64>,
    #[serde(default)]
    pub password_changed_at: Option<u64>,
    #[serde(default)]
    pub totp: Option<TotpConfig>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub card: Option<CardFields>,
    #[serde(default)]
    pub password_history: Vec<PasswordHistoryItem>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tombstone {
    pub id: String,
    pub deleted_at: u64,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SyncConfig {
    pub room_id: String,
    pub key: Zeroizing<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_key: Option<Zeroizing<String>>,
}

impl fmt::Debug for SyncConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SyncConfig")
            .field("room_id", &self.room_id)
            .field("key", &"<disamarkan>")
            .field(
                "pending_key",
                &self.pending_key.as_ref().map(|_| "<disamarkan>"),
            )
            .finish()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Vault {
    pub schema: u32,
    pub entries: Vec<Entry>,
    #[serde(default)]
    pub settings: VaultSettings,
    #[serde(default)]
    pub tombstones: Vec<Tombstone>,
    #[serde(default)]
    pub sync: Option<SyncConfig>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryMeta {
    pub id: String,
    pub kind: EntryKind,
    pub title: String,
    pub username: String,
    pub has_notes: bool,
    pub url: String,
    pub favorite: bool,
    pub has_totp: bool,
    pub tags: Vec<String>,
    pub history_count: usize,
    pub created_at: Option<u64>,
    pub updated_at: Option<u64>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryInput {
    pub id: Option<String>,
    #[serde(default)]
    pub kind: EntryKind,
    pub title: String,
    pub username: String,
    pub password: String,
    pub notes: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub totp: TotpChange,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub card: Option<CardFields>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryFilter {
    #[default]
    All,
    Favorite,
    Tag(String),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EntrySort {
    #[default]
    TitleAsc,
    TitleDesc,
    UpdatedDesc,
}

impl Entry {
    fn meta(&self) -> EntryMeta {
        EntryMeta {
            id: self.id.clone(),
            kind: self.kind,
            title: self.title.clone(),
            username: self.username.clone(),
            has_notes: !self.notes.is_empty(),
            url: self.url.clone(),
            favorite: self.favorite,
            has_totp: self.totp.is_some(),
            tags: self.tags.clone(),
            history_count: if self.kind == EntryKind::Login {
                self.password_history.len()
            } else {
                0
            },
            created_at: self.created_at,
            updated_at: self.updated_at,
        }
    }

    fn card_fields(&self) -> Option<&CardFields> {
        if self.kind == EntryKind::Card {
            self.card.as_ref()
        } else {
            None
        }
    }

    /// Nilai rahasia untuk field yang tersedia pada jenis entri ini.
    pub fn secret(&self, field: SecretField) -> Option<&str> {
        match field {
            SecretField::Password => {
                (self.kind == EntryKind::Login).then_some(self.password.as_str())
            }
            SecretField::Notes => Some(self.notes.as_str()),
            SecretField::CardNumber => self.card_fields().map(|card| card.number.as_str()),
            SecretField::CardExpiry => self.card_fields().map(|card| card.expiry.as_str()),
            SecretField::CardSecurityCode => self
                .card_fields()
                .map(|card| card.security_code.as_str()),
            SecretField::CardHolder => self.card_fields().map(|card| card.holder.as_str()),
        }
    }
}

impl Vault {
    pub fn empty() -> Self {
        Self {
            schema: SCHEMA_VERSION,
            entries: Vec::new(),
            settings: VaultSettings::default(),
            tombstones: Vec::new(),
            sync: None,
        }
    }

    pub fn migrate(mut self) -> Result<Self, VaultError> {
        if self.schema == 0 || self.schema > SCHEMA_VERSION {
            return Err(VaultError::UnsupportedSchema);
        }
        if self.schema < SCHEMA_VERSION {
            self.schema = SCHEMA_VERSION;
        }
        Ok(self)
    }

    pub fn validate(&self) -> Result<(), VaultError> {
        if self.schema == 0 || self.schema > SCHEMA_VERSION {
            return Err(VaultError::UnsupportedSchema);
        }
        if self
            .tombstones
            .iter()
            .any(|tombstone| tombstone.id.is_empty() || tombstone.deleted_at == 0)
        {
            return Err(VaultError::InvalidEntry(
                "Penanda hapus tidak valid.".to_string(),
            ));
        }
        if let Some(sync) = &self.sync {
            crate::sync::validate_sync_config(sync).map_err(|_| {
                VaultError::InvalidEntry("Konfigurasi sinkronisasi tidak valid.".to_string())
            })?;
        }
        Ok(())
    }

    pub fn entry(&self, id: &str) -> Option<&Entry> {
        self.entries.iter().find(|entry| entry.id == id)
    }

    pub fn sorted_meta(&self) -> Vec<EntryMeta> {
        self.sorted_meta_by(&EntryFilter::All, EntrySort::TitleAsc)
    }

    pub fn sorted_meta_by(&self, filter: &EntryFilter, sort: EntrySort) -> Vec<EntryMeta> {
        let mut metas: Vec<EntryMeta> = self
            .entries
            .iter()
            .filter(|entry| match filter {
                EntryFilter::All => true,
                EntryFilter::Favorite => entry.favorite,
                EntryFilter::Tag(tag) => {
                    let needle = tag.trim().to_lowercase();
                    !needle.is_empty()
                        && entry
                            .tags
                            .iter()
                            .any(|item| item.trim().to_lowercase() == needle)
                }
            })
            .map(Entry::meta)
            .collect();
        match sort {
            EntrySort::TitleAsc => metas.sort_by_cached_key(|meta| {
                (
                    !meta.favorite,
                    meta.title.to_lowercase(),
                    meta.username.to_lowercase(),
                    meta.id.clone(),
                )
            }),
            EntrySort::TitleDesc => metas.sort_by_cached_key(|meta| {
                (
                    !meta.favorite,
                    Reverse(meta.title.to_lowercase()),
                    meta.username.to_lowercase(),
                    meta.id.clone(),
                )
            }),
            EntrySort::UpdatedDesc => metas.sort_by_cached_key(|meta| {
                (
                    Reverse(meta.updated_at.unwrap_or(0)),
                    meta.title.to_lowercase(),
                    meta.id.clone(),
                )
            }),
        }
        metas
    }

    pub fn upsert(
        &mut self,
        input: EntryInput,
        now_ms: u64,
        rng: &mut dyn RandomSource,
    ) -> Result<EntryMeta, VaultError> {
        let id = input.id.clone();
        let fields = validate_entry(input)?;

        if let Some(id) = id {
            let index = self
                .entries
                .iter()
                .position(|entry| entry.id == id)
                .ok_or(VaultError::EntryNotFound)?;
            if self.entries[index].kind != fields.kind {
                return Err(invalid(KIND_CHANGE_ERROR));
            }
            let totp_config = match fields.totp {
                TotpChange::Keep => self.entries[index].totp.clone(),
                TotpChange::Remove => None,
                TotpChange::Set(ref input) => Some(normalize_config(input)?),
            };
            let entry = &mut self.entries[index];
            let password_changed =
                fields.kind == EntryKind::Login && entry.password != fields.password;
            entry.title.zeroize();
            entry.username.zeroize();
            entry.notes.zeroize();
            entry.url.zeroize();
            entry.favorite.zeroize();
            entry.tags.zeroize();
            let old_password = std::mem::replace(&mut entry.password, fields.password);
            if fields.kind == EntryKind::Login && password_changed {
                entry.password_history.insert(
                    0,
                    PasswordHistoryItem {
                        password: old_password,
                        replaced_at: now_ms,
                    },
                );
                entry.password_history.truncate(PASSWORD_HISTORY_MAX_ITEMS);
                entry.password_changed_at = Some(now_ms);
            } else {
                let mut discarded = old_password;
                discarded.zeroize();
            }
            if fields.kind != EntryKind::Login {
                entry.password_history.clear();
                entry.password_changed_at = None;
            }
            if let Some(mut old_card) = entry.card.take() {
                old_card.zeroize();
            }
            entry.kind = fields.kind;
            entry.title = fields.title;
            entry.username = fields.username;
            entry.notes = fields.notes;
            entry.url = fields.url;
            entry.favorite = fields.favorite;
            entry.tags = fields.tags;
            entry.card = fields.card;
            entry.totp = totp_config;
            entry.updated_at = Some(now_ms);
            if entry.created_at.is_none() {
                entry.created_at = Some(now_ms);
            }
            return Ok(entry.meta());
        }

        let totp_config = match fields.totp {
            TotpChange::Keep | TotpChange::Remove => None,
            TotpChange::Set(ref input) => Some(normalize_config(input)?),
        };
        let mut fresh_id = None;
        for _ in 0..ID_MAX_ATTEMPTS {
            let candidate = random_hex(16, rng)?;
            if self.entry(&candidate).is_none() {
                fresh_id = Some(candidate);
                break;
            }
        }
        let id = fresh_id.ok_or(VaultError::Internal)?;

        let entry = Entry {
            id,
            kind: fields.kind,
            title: fields.title,
            username: fields.username,
            password: fields.password,
            notes: fields.notes,
            url: fields.url,
            favorite: fields.favorite,
            created_at: Some(now_ms),
            updated_at: Some(now_ms),
            password_changed_at: if fields.kind == EntryKind::Login {
                Some(now_ms)
            } else {
                None
            },
            totp: totp_config,
            tags: fields.tags,
            card: fields.card,
            password_history: Vec::new(),
        };
        let meta = entry.meta();
        self.entries.push(entry);
        Ok(meta)
    }

    pub fn set_favorite(
        &mut self,
        id: &str,
        favorite: bool,
        now_ms: u64,
    ) -> Result<EntryMeta, VaultError> {
        let entry = self
            .entries
            .iter_mut()
            .find(|entry| entry.id == id)
            .ok_or(VaultError::EntryNotFound)?;
        entry.favorite = favorite;
        entry.updated_at = Some(now_ms);
        Ok(entry.meta())
    }

    pub fn remove(&mut self, id: &str, now_ms: u64) -> Result<(), VaultError> {
        // Jam sebelum epoch bisa menghasilkan 0, padahal tombstone 0 ditolak validasi.
        let now_ms = now_ms.max(1);
        let index = self
            .entries
            .iter()
            .position(|entry| entry.id == id)
            .ok_or(VaultError::EntryNotFound)?;
        match self
            .tombstones
            .iter_mut()
            .find(|tombstone| tombstone.id == id)
        {
            Some(tombstone) => tombstone.deleted_at = tombstone.deleted_at.max(now_ms),
            None => self.tombstones.push(Tombstone {
                id: id.to_string(),
                deleted_at: now_ms,
            }),
        }
        self.entries.remove(index);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use zeroize::{Zeroize, ZeroizeOnDrop};

    use super::{
        CardFields, Entry, EntryFilter, EntryInput, EntryKind, EntryMeta, EntrySort, SecretField,
        SyncConfig, Tombstone, TotpChange, TotpInput, Vault, VaultSettings,
    };
    use crate::constants::{
        NOTES_MAX_CHARS, PASSWORD_MAX_CHARS, SCHEMA_VERSION, TITLE_MAX_CHARS, URL_MAX_CHARS,
        USERNAME_MAX_CHARS,
    };
    use crate::error::VaultError;
    use crate::key::FakeRng;

    const TITLE_ERR: &str = "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
    const USERNAME_ERR: &str = "Nama pengguna maks. 200 karakter tanpa karakter kontrol.";
    const PASSWORD_ERR: &str = "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.";
    const NOTES_ERR: &str = "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.";
    const URL_ERR: &str = "URL maks. 2048 karakter tanpa karakter kontrol.";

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
            kind: EntryKind::Login,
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

    fn invalid(result: Result<EntryMeta, VaultError>, message: &str) {
        assert_eq!(result, Err(VaultError::InvalidEntry(message.to_string())));
    }

    fn entry(id: &str, title: &str, username: &str, password: &str, notes: &str) -> Entry {
        entry_lengkap(id, title, username, password, notes, "", false)
    }

    fn entry_lengkap(
        id: &str,
        title: &str,
        username: &str,
        password: &str,
        notes: &str,
        url: &str,
        favorite: bool,
    ) -> Entry {
        Entry {
            id: id.to_string(),
            kind: EntryKind::Login,
            title: title.to_string(),
            username: username.to_string(),
            password: password.to_string(),
            notes: notes.to_string(),
            url: url.to_string(),
            favorite,
            created_at: None,
            updated_at: None,
            password_changed_at: None,
            totp: None,
            tags: Vec::new(),
            card: None,
            password_history: Vec::new(),
        }
    }

    fn id_rng(byte: u8) -> FakeRng {
        FakeRng::new(vec![byte; 16])
    }

    #[test]
    fn vault_empty_memakai_schema_version_dan_tanpa_entri() {
        let vault = Vault::empty();
        assert_eq!(vault.schema, SCHEMA_VERSION);
        assert!(vault.entries.is_empty());
        assert_eq!(
            serde_json::to_value(&vault).unwrap(),
            json!({
                "schema": 4,
                "entries": [],
                "settings": {"idleLockMs": 120000, "backgroundGraceMs": 30000},
                "tombstones": [],
                "sync": null
            })
        );
    }

    #[test]
    fn judul_di_trim_lalu_divalidasi() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(input(None, "  Bank  ", "budi", "rahasia", ""), 0, &mut id_rng(1))
            .unwrap();
        assert_eq!(meta.title, "Bank");
        assert_eq!(vault.entry(&meta.id).unwrap().title, "Bank");

        invalid(
            vault.upsert(input(None, "   ", "budi", "rahasia", ""), 0, &mut FakeRng::zeros()),
            TITLE_ERR,
        );
        invalid(
            vault.upsert(input(None, "", "budi", "rahasia", ""), 0, &mut FakeRng::zeros()),
            TITLE_ERR,
        );
        for bad in ["Ba\nnk", "Ba\tnk", "Ba\u{0007}nk", "Bank\u{0000}"] {
            invalid(
                vault.upsert(input(None, bad, "budi", "rahasia", ""), 0, &mut FakeRng::zeros()),
                TITLE_ERR,
            );
        }
        assert_eq!(vault.entries.len(), 1);
    }

    #[test]
    fn judul_batas_120_dan_121_karakter_memakai_chars() {
        let mut vault = Vault::empty();
        let ok = "a".repeat(TITLE_MAX_CHARS);
        let padded = format!("  {ok}  ");
        let meta = vault
            .upsert(input(None, &padded, "", "rahasia", ""), 0, &mut id_rng(1))
            .unwrap();
        assert_eq!(meta.title, ok);

        let too_long = "a".repeat(TITLE_MAX_CHARS + 1);
        invalid(
            vault.upsert(input(None, &too_long, "", "rahasia", ""), 0, &mut FakeRng::zeros()),
            TITLE_ERR,
        );

        let emoji = "🏦".repeat(TITLE_MAX_CHARS);
        let meta_emoji = vault
            .upsert(input(None, &emoji, "", "rahasia", ""), 0, &mut id_rng(2))
            .unwrap();
        assert_eq!(meta_emoji.title, emoji);
        assert_eq!(meta_emoji.title.chars().count(), TITLE_MAX_CHARS);
        let emoji_too_long = "🏦".repeat(TITLE_MAX_CHARS + 1);
        invalid(
            vault.upsert(
                input(None, &emoji_too_long, "", "rahasia", ""), 0,
                &mut FakeRng::zeros(),
            ),
            TITLE_ERR,
        );
    }

    #[test]
    fn nama_pengguna_di_trim_dan_divalidasi() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(input(None, "Bank", "  budi  ", "rahasia", ""), 0, &mut id_rng(1))
            .unwrap();
        assert_eq!(meta.username, "budi");
        assert_eq!(vault.entry(&meta.id).unwrap().username, "budi");

        let meta_kosong = vault
            .upsert(input(None, "Kosong", "   ", "rahasia", ""), 0, &mut id_rng(2))
            .unwrap();
        assert_eq!(meta_kosong.username, "");

        let ok = "u".repeat(USERNAME_MAX_CHARS);
        let padded = format!("  {ok}  ");
        let meta_200 = vault
            .upsert(input(None, "Batas", &padded, "rahasia", ""), 0, &mut id_rng(3))
            .unwrap();
        assert_eq!(meta_200.username, ok);

        let too_long = "u".repeat(USERNAME_MAX_CHARS + 1);
        invalid(
            vault.upsert(
                input(None, "Batas", &too_long, "rahasia", ""), 0,
                &mut FakeRng::zeros(),
            ),
            USERNAME_ERR,
        );

        let multibyte = "é".repeat(USERNAME_MAX_CHARS);
        let meta_multibyte = vault
            .upsert(
                input(None, "Batas", &multibyte, "rahasia", ""), 0,
                &mut id_rng(4),
            )
            .unwrap();
        assert_eq!(meta_multibyte.username, multibyte);

        let multibyte_too_long = "é".repeat(USERNAME_MAX_CHARS + 1);
        invalid(
            vault.upsert(
                input(None, "Batas", &multibyte_too_long, "rahasia", ""), 0,
                &mut FakeRng::zeros(),
            ),
            USERNAME_ERR,
        );

        for bad in ["bu\ndi", "bu\tdi", "bu\u{0007}di"] {
            invalid(
                vault.upsert(input(None, "Bank", bad, "rahasia", ""), 0, &mut FakeRng::zeros()),
                USERNAME_ERR,
            );
        }
    }

    #[test]
    fn kata_sandi_tidak_di_trim_dan_divalidasi() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(input(None, "Bank", "budi", "  spasi  ", ""), 0, &mut id_rng(1))
            .unwrap();
        assert_eq!(vault.entry(&meta.id).unwrap().password, "  spasi  ");

        let meta_spasi = vault
            .upsert(input(None, "Spasi", "", "   ", ""), 0, &mut id_rng(2))
            .unwrap();
        assert_eq!(vault.entry(&meta_spasi.id).unwrap().password, "   ");

        invalid(
            vault.upsert(input(None, "Bank", "", "", ""), 0, &mut FakeRng::zeros()),
            PASSWORD_ERR,
        );
        for bad in ["a\nb", "a\tb", "a\u{0007}b", "a\rb"] {
            invalid(
                vault.upsert(input(None, "Bank", "", bad, ""), 0, &mut FakeRng::zeros()),
                PASSWORD_ERR,
            );
        }

        let ok = "p".repeat(PASSWORD_MAX_CHARS);
        let meta_512 = vault
            .upsert(input(None, "Batas", "", &ok, ""), 0, &mut id_rng(3))
            .unwrap();
        assert_eq!(vault.entry(&meta_512.id).unwrap().password, ok);

        let too_long = "p".repeat(PASSWORD_MAX_CHARS + 1);
        invalid(
            vault.upsert(input(None, "Batas", "", &too_long, ""), 0, &mut FakeRng::zeros()),
            PASSWORD_ERR,
        );

        let emoji = "🔐".repeat(PASSWORD_MAX_CHARS);
        let meta_emoji = vault
            .upsert(input(None, "Batas", "", &emoji, ""), 0, &mut id_rng(4))
            .unwrap();
        assert_eq!(vault.entry(&meta_emoji.id).unwrap().password, emoji);

        let emoji_too_long = "🔐".repeat(PASSWORD_MAX_CHARS + 1);
        invalid(
            vault.upsert(
                input(None, "Batas", "", &emoji_too_long, ""), 0,
                &mut FakeRng::zeros(),
            ),
            PASSWORD_ERR,
        );
    }

    #[test]
    fn catatan_divalidasi() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(
                input(None, "Bank", "budi", "rahasia", "baris1\nbaris2\tx"), 0,
                &mut id_rng(1),
            )
            .unwrap();
        assert_eq!(vault.entry(&meta.id).unwrap().notes, "baris1\nbaris2\tx");
        assert!(meta.has_notes);

        let meta_kosong = vault
            .upsert(input(None, "Tanpa catatan", "", "rahasia", ""), 0, &mut id_rng(2))
            .unwrap();
        assert!(!meta_kosong.has_notes);

        let ok = "n".repeat(NOTES_MAX_CHARS);
        let meta_10k = vault
            .upsert(input(None, "Batas", "", "rahasia", &ok), 0, &mut id_rng(3))
            .unwrap();
        assert_eq!(vault.entry(&meta_10k.id).unwrap().notes, ok);

        let too_long = "n".repeat(NOTES_MAX_CHARS + 1);
        invalid(
            vault.upsert(
                input(None, "Batas", "", "rahasia", &too_long), 0,
                &mut FakeRng::zeros(),
            ),
            NOTES_ERR,
        );

        let multibyte = "é".repeat(NOTES_MAX_CHARS);
        let meta_multibyte = vault
            .upsert(
                input(None, "Batas", "", "rahasia", &multibyte), 0,
                &mut id_rng(4),
            )
            .unwrap();
        assert_eq!(
            vault.entry(&meta_multibyte.id).unwrap().notes.chars().count(),
            NOTES_MAX_CHARS
        );

        let multibyte_too_long = "é".repeat(NOTES_MAX_CHARS + 1);
        invalid(
            vault.upsert(
                input(None, "Batas", "", "rahasia", &multibyte_too_long), 0,
                &mut FakeRng::zeros(),
            ),
            NOTES_ERR,
        );

        for bad in ["\u{0007}", "a\rb", "a\u{001b}b", "a\u{0000}b"] {
            invalid(
                vault.upsert(input(None, "Bank", "", "rahasia", bad), 0, &mut FakeRng::zeros()),
                NOTES_ERR,
            );
        }
    }

    #[test]
    fn teks_emoji_dan_aksen_lolos_di_semua_field() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(
                input(None, "🏦 Bank Émirats", "josé🙂", "kata🔐sandi", "catatan 🏦"), 0,
                &mut id_rng(1),
            )
            .unwrap();
        let saved = vault.entry(&meta.id).unwrap();
        assert_eq!(saved.title, "🏦 Bank Émirats");
        assert_eq!(saved.username, "josé🙂");
        assert_eq!(saved.password, "kata🔐sandi");
        assert_eq!(saved.notes, "catatan 🏦");
        assert_eq!(meta.title, "🏦 Bank Émirats");
        assert!(meta.has_notes);
    }

    #[test]
    fn upsert_tanpa_id_memberi_id_hex_32_yang_belum_dipakai() {
        let mut vault = Vault::empty();
        let mut rng = FakeRng::new([vec![0x00u8; 16], vec![0xab; 16], vec![0x00; 16], vec![0xcd; 16]].concat());
        let first = vault
            .upsert(input(None, "Satu", "a", "rahasia", ""), 0, &mut rng)
            .unwrap();
        let second = vault
            .upsert(input(None, "Dua", "b", "rahasia", ""), 0, &mut rng)
            .unwrap();
        let third = vault
            .upsert(input(None, "Tiga", "c", "rahasia", ""), 0, &mut rng)
            .unwrap();

        assert_eq!(first.id, "0".repeat(32));
        assert_eq!(second.id, "ab".repeat(16));
        assert_eq!(third.id, "cd".repeat(16));

        for meta in [&first, &second, &third] {
            assert_eq!(meta.id.len(), 32);
            assert!(
                meta.id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            );
        }
        assert_eq!(vault.entries.len(), 3);
        assert!(vault.entry(&first.id).is_some());
        assert!(vault.entry(&second.id).is_some());
        assert!(vault.entry(&third.id).is_some());

        let existing = vault.entry(&first.id).unwrap().clone();
        let updated = vault
            .upsert(
                input(Some(&existing.id), "Baru", "baru", "sandi baru", "catatan"), 0,
                &mut FakeRng::zeros(),
            )
            .unwrap();
        assert_eq!(updated.id, existing.id);
        assert_eq!(updated.title, "Baru");
        assert_eq!(updated.username, "baru");
        assert!(updated.has_notes);
        assert_eq!(vault.entries.len(), 3);
        let saved = vault.entry(&existing.id).unwrap();
        assert_eq!(saved.password, "sandi baru");
        assert_eq!(saved.notes, "catatan");
        assert_eq!(saved.title, "Baru");
    }

    #[test]
    fn upsert_yang_gagal_validasi_tidak_mengubah_vault() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(input(None, "Bank", "budi", "rahasia", ""), 0, &mut id_rng(1))
            .unwrap();
        let before = vault.clone();
        invalid(
            vault.upsert(
                input(Some(&meta.id), "   ", "baru", "sandi baru", "catatan"), 0,
                &mut FakeRng::zeros(),
            ),
            TITLE_ERR,
        );
        invalid(
            vault.upsert(
                input(Some(&meta.id), "Baru", "baru", "a\nb", "catatan"), 0,
                &mut FakeRng::zeros(),
            ),
            PASSWORD_ERR,
        );
        assert_eq!(vault, before);
    }

    #[test]
    fn upsert_dengan_id_tak_dikenal_mengembalikan_entry_not_found_setelah_validasi() {
        let mut vault = Vault::empty();
        let result = vault.upsert(
            input(Some("tidak-ada"), "Bank", "budi", "rahasia", ""), 0,
            &mut FakeRng::zeros(),
        );
        assert_eq!(result, Err(VaultError::EntryNotFound));
        assert!(vault.entries.is_empty());

        let invalid_result = vault.upsert(
            input(Some("tidak-ada"), "   ", "budi", "rahasia", ""), 0,
            &mut FakeRng::zeros(),
        );
        invalid(invalid_result, TITLE_ERR);
        assert!(vault.entries.is_empty());
    }

    #[test]
    fn remove_menghapus_entri_atau_mengembalikan_entry_not_found() {
        let mut vault = Vault::empty();
        let a = vault
            .upsert(input(None, "Satu", "", "rahasia", ""), 0, &mut id_rng(1))
            .unwrap();
        let b = vault
            .upsert(input(None, "Dua", "", "rahasia", ""), 0, &mut id_rng(2))
            .unwrap();

        assert_eq!(vault.remove(&a.id, 1_000), Ok(()));
        assert!(vault.entry(&a.id).is_none());
        assert!(vault.entry(&b.id).is_some());
        assert_eq!(vault.remove(&a.id, 2_000), Err(VaultError::EntryNotFound));
        assert_eq!(
            vault.remove("tidak-ada", 2_000),
            Err(VaultError::EntryNotFound)
        );
        assert_eq!(vault.entries.len(), 1);
        assert_eq!(
            vault.tombstones,
            vec![Tombstone {
                id: a.id.clone(),
                deleted_at: 1_000,
            }]
        );
    }

    #[test]
    fn sorted_meta_mengurutkan_judul_lalu_nama_pengguna_lalu_id_tanpa_peduli_huruf_besar() {
        let vault = Vault {
            schema: SCHEMA_VERSION,
            entries: vec![
                entry("c", "alpha", "budi", "p", ""),
                entry("b", "Alpha", "ana", "p", "ada catatan"),
                entry("d", "beta", "aaron", "p", ""),
                entry("a", "ALPHA", "Ana", "p", ""),
                entry("e", "Alpha", "Budi", "p", ""),
            ],
            settings: VaultSettings::default(),
            tombstones: Vec::new(),
            sync: None,
        };
        let metas = vault.sorted_meta();
        let ids: Vec<&str> = metas.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["a", "b", "c", "e", "d"]);
        assert_eq!(metas[0].title, "ALPHA");
        assert_eq!(metas[1].title, "Alpha");
        assert_eq!(metas[1].username, "ana");
        assert!(metas[1].has_notes);
        assert!(!metas[0].has_notes);

        let original: Vec<&str> = vault.entries.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(original, ["c", "b", "d", "a", "e"]);
    }

    #[test]
    fn entry_meta_has_notes_dan_entry_input_bersunyi_camel_case() {
        let meta = EntryMeta {
            id: "0".repeat(32),
            kind: EntryKind::Login,
            title: "Bank".to_string(),
            username: "budi".to_string(),
            has_notes: true,
            url: "https://bank.example".to_string(),
            favorite: true,
            has_totp: false,
            tags: vec!["kerja".to_string()],
            history_count: 0,
            created_at: None,
            updated_at: Some(1_000),
        };
        let value = serde_json::to_value(&meta).unwrap();
        assert_eq!(
            value,
            json!({
                "id": "0".repeat(32),
                "kind": "login",
                "title": "Bank",
                "username": "budi",
                "hasNotes": true,
                "url": "https://bank.example",
                "favorite": true,
                "hasTotp": false,
                "tags": ["kerja"],
                "historyCount": 0,
                "createdAt": null,
                "updatedAt": 1_000
            })
        );
        assert!(value.get("has_notes").is_none());
        let back: EntryMeta = serde_json::from_value(value).unwrap();
        assert_eq!(back, meta);

        let input_value = json!({
            "id": null,
            "kind": "login",
            "title": "Bank",
            "username": "budi",
            "password": "rahasia",
            "notes": "",
            "url": "https://bank.example",
            "favorite": true,
            "totp": {"action": "keep"},
            "tags": [],
            "card": null
        });
        let parsed: EntryInput = serde_json::from_value(input_value.clone()).unwrap();
        assert_eq!(parsed.id, None);
        assert_eq!(parsed.title, "Bank");
        assert_eq!(parsed.password, "rahasia");
        assert_eq!(parsed.url, "https://bank.example");
        assert!(parsed.favorite);
        assert_eq!(serde_json::to_value(&parsed).unwrap(), input_value);

        let with_id: EntryInput = serde_json::from_value(json!({
            "id": "abc",
            "title": "Bank",
            "username": "",
            "password": "p",
            "notes": "n"
        }))
        .unwrap();
        assert_eq!(with_id.id.as_deref(), Some("abc"));
        assert_eq!(with_id.url, "");
        assert!(!with_id.favorite);
        assert_eq!(with_id.totp, TotpChange::Keep);
    }

    #[test]
    fn entry_di_payload_tidak_memuat_has_notes_dan_vault_menolak_field_asing() {
        let vault = Vault {
            schema: SCHEMA_VERSION,
            entries: vec![entry("a", "Bank", "budi", "rahasia", "catatan")],
            settings: VaultSettings::default(),
            tombstones: Vec::new(),
            sync: None,
        };
        let value = serde_json::to_value(&vault).unwrap();
        assert_eq!(value.as_object().unwrap().len(), 5);
        assert!(value.get("schema").is_some());
        assert!(value.get("entries").is_some());
        assert!(value.get("settings").is_some());
        assert_eq!(value["tombstones"], json!([]));
        assert_eq!(value["sync"], json!(null));
        let entry_value = &value["entries"][0];
        let mut keys: Vec<&str> = entry_value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "card",
                "createdAt",
                "favorite",
                "id",
                "kind",
                "notes",
                "password",
                "passwordChangedAt",
                "passwordHistory",
                "tags",
                "title",
                "totp",
                "updatedAt",
                "url",
                "username"
            ]
        );
        assert!(entry_value.get("hasNotes").is_none());
        assert!(entry_value.get("has_notes").is_none());

        let back: Vault = serde_json::from_value(value).unwrap();
        assert_eq!(back, vault);

        let extra_top: Result<Vault, _> =
            serde_json::from_str(r#"{"schema":1,"entries":[],"asing":true}"#);
        assert!(extra_top.is_err());

        let extra_entry: Result<Vault, _> = serde_json::from_str(
            r#"{"schema":1,"entries":[{"id":"a","title":"T","username":"u","password":"p","notes":"","hasNotes":true}]}"#,
        );
        assert!(extra_entry.is_err());

        let extra_entry_other: Result<Vault, _> = serde_json::from_str(
            r#"{"schema":1,"entries":[{"id":"a","title":"T","username":"u","password":"p","notes":"","asing":1}]}"#,
        );
        assert!(extra_entry_other.is_err());

        let valid: Vault = serde_json::from_str(
            r#"{"schema":1,"entries":[{"id":"a","title":"T","username":"u","password":"p","notes":""}]}"#,
        )
        .unwrap();
        assert_eq!(valid.entries.len(), 1);
        assert_eq!(valid.entries[0].url, "");
        assert!(!valid.entries[0].favorite);

        let valid_with_new_fields: Vault = serde_json::from_str(
            r#"{"schema":1,"entries":[{"id":"a","title":"T","username":"u","password":"p","notes":"","url":"https://contoh.id","favorite":true}]}"#,
        )
        .unwrap();
        assert_eq!(valid_with_new_fields.entries[0].url, "https://contoh.id");
        assert!(valid_with_new_fields.entries[0].favorite);
    }

    #[test]
    fn url_di_trim_dan_divalidasi() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(
                input_lengkap(None, "Bank", "budi", "rahasia", "", "  https://bank.contoh.id/masuk  ", false), 0,
                &mut id_rng(1),
            )
            .unwrap();
        assert_eq!(meta.url, "https://bank.contoh.id/masuk");
        assert_eq!(
            vault.entry(&meta.id).unwrap().url,
            "https://bank.contoh.id/masuk"
        );

        let kosong = vault
            .upsert(input_lengkap(None, "Kosong", "", "rahasia", "", "   ", false), 0, &mut id_rng(2))
            .unwrap();
        assert_eq!(kosong.url, "");

        let ok = "a".repeat(URL_MAX_CHARS);
        let meta_batas = vault
            .upsert(input_lengkap(None, "Batas", "", "rahasia", "", &ok, false), 0, &mut id_rng(3))
            .unwrap();
        assert_eq!(meta_batas.url, ok);

        let too_long = "a".repeat(URL_MAX_CHARS + 1);
        invalid(
            vault.upsert(
                input_lengkap(None, "Batas", "", "rahasia", "", &too_long, false), 0,
                &mut FakeRng::zeros(),
            ),
            URL_ERR,
        );

        let emoji = "🏦".repeat(URL_MAX_CHARS);
        let meta_emoji = vault
            .upsert(input_lengkap(None, "Emoji", "", "rahasia", "", &emoji, false), 0, &mut id_rng(4))
            .unwrap();
        assert_eq!(meta_emoji.url, emoji);
        let emoji_too_long = "🏦".repeat(URL_MAX_CHARS + 1);
        invalid(
            vault.upsert(
                input_lengkap(None, "Emoji", "", "rahasia", "", &emoji_too_long, false), 0,
                &mut FakeRng::zeros(),
            ),
            URL_ERR,
        );

        for bad in ["https://a\nb", "https://a\tb", "https://a\u{0007}b", "https://a\u{0000}b"] {
            invalid(
                vault.upsert(
                    input_lengkap(None, "Bank", "", "rahasia", "", bad, false), 0,
                    &mut FakeRng::zeros(),
                ),
                URL_ERR,
            );
        }
    }

    #[test]
    fn upsert_menyimpan_dan_mengganti_url_dan_favorit() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(
                input_lengkap(None, "Bank", "budi", "rahasia", "", "https://bank.contoh.id", true), 0,
                &mut id_rng(1),
            )
            .unwrap();
        assert_eq!(meta.url, "https://bank.contoh.id");
        assert!(meta.favorite);
        let saved = vault.entry(&meta.id).unwrap();
        assert_eq!(saved.url, "https://bank.contoh.id");
        assert!(saved.favorite);

        let updated = vault
            .upsert(
                input_lengkap(Some(&meta.id), "Bank", "budi", "rahasia", "", "", false), 0,
                &mut FakeRng::zeros(),
            )
            .unwrap();
        assert_eq!(updated.url, "");
        assert!(!updated.favorite);
        let saved = vault.entry(&meta.id).unwrap();
        assert_eq!(saved.url, "");
        assert!(!saved.favorite);

        let before = vault.clone();
        invalid(
            vault.upsert(
                input_lengkap(Some(&meta.id), "Bank", "budi", "rahasia", "", "a\nb", false), 0,
                &mut FakeRng::zeros(),
            ),
            URL_ERR,
        );
        assert_eq!(vault, before);
    }

    #[test]
    fn set_favorite_mengubah_favorit_dan_waktu_tanpa_menggeser_sandi() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(input(None, "Bank", "budi", "rahasia", ""), 1_000, &mut id_rng(1))
            .unwrap();
        let updated = vault.set_favorite(&meta.id, true, 2_000).unwrap();
        assert!(updated.favorite);
        assert_eq!(updated.updated_at, Some(2_000));
        let saved = vault.entry(&meta.id).unwrap();
        assert!(saved.favorite);
        assert_eq!(saved.updated_at, Some(2_000));
        assert_eq!(saved.password_changed_at, Some(1_000));
        assert!(matches!(
            vault.set_favorite("tidak-ada", true, 3_000),
            Err(VaultError::EntryNotFound)
        ));
    }

    #[test]
    fn sorted_meta_menaruh_favorit_di_atas_lalu_judul_nama_pengguna_id() {
        let vault = Vault {
            schema: SCHEMA_VERSION,
            entries: vec![
                entry_lengkap("a", "Alpha", "ana", "p", "", "https://a.contoh.id", false),
                entry_lengkap("b", "zeta", "budi", "p", "", "https://b.contoh.id", true),
                entry_lengkap("c", "Beta", "citra", "p", "", "", true),
                entry_lengkap("d", "alpha", "budi", "p", "", "", false),
            ],
            settings: VaultSettings::default(),
            tombstones: Vec::new(),
            sync: None,
        };
        let metas = vault.sorted_meta();
        let ids: Vec<&str> = metas.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["c", "b", "a", "d"]);
        assert!(metas[0].favorite);
        assert!(metas[1].favorite);
        assert!(!metas[2].favorite);
        assert_eq!(metas[1].url, "https://b.contoh.id");
    }

    #[test]
    fn vault_dan_entry_menerapkan_zeroize_dan_zeroize_on_drop() {
        fn assert_zeroize<T: Zeroize + ZeroizeOnDrop>() {}
        assert_zeroize::<Entry>();
        assert_zeroize::<Vault>();
        assert_zeroize::<Tombstone>();
        assert_zeroize::<SyncConfig>();

        let mut ent = entry_lengkap(
            "a",
            "Bank",
            "budi",
            "rahasia",
            "catatan",
            "https://bank.contoh.id",
            true,
        );
        ent.zeroize();
        assert!(ent.id.is_empty());
        assert!(ent.title.is_empty());
        assert!(ent.username.is_empty());
        assert!(ent.password.is_empty());
        assert!(ent.notes.is_empty());
        assert!(ent.url.is_empty());
        assert!(!ent.favorite);

        let mut vault = Vault {
            schema: SCHEMA_VERSION,
            entries: vec![entry("a", "Bank", "budi", "rahasia", "catatan")],
            settings: VaultSettings::default(),
            tombstones: vec![Tombstone {
                id: "a".to_string(),
                deleted_at: 1_000,
            }],
            sync: Some(SyncConfig {
                room_id: "0123456789abcdef0123456789abcdef".to_string(),
                key: zeroize::Zeroizing::new(
                    "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8".to_string(),
                ),
                pending_key: None,
            }),
        };
        vault.zeroize();
        assert!(vault.entries.is_empty());
        assert!(vault.tombstones.is_empty());
        assert!(vault.sync.is_none());
        assert_eq!(vault.schema, 0);
    }

    #[test]
    fn upsert_mengisi_waktu_dan_hanya_menggeser_saat_sandi_berubah() {
        let mut vault = Vault::empty();
        let created = vault
            .upsert(input(None, "Bank", "budi", "sandi-lama", ""), 1_000, &mut id_rng(1))
            .unwrap();
        let saved = vault.entry(&created.id).unwrap();
        assert_eq!(saved.created_at, Some(1_000));
        assert_eq!(saved.updated_at, Some(1_000));
        assert_eq!(saved.password_changed_at, Some(1_000));

        vault
            .upsert(input(Some(&created.id), "Bank", "budi", "sandi-lama", "catatan"), 2_000, &mut FakeRng::zeros())
            .unwrap();
        let same_password = vault.entry(&created.id).unwrap();
        assert_eq!(same_password.created_at, Some(1_000));
        assert_eq!(same_password.updated_at, Some(2_000));
        assert_eq!(same_password.password_changed_at, Some(1_000));

        vault
            .upsert(input(Some(&created.id), "Bank", "budi", "sandi-baru", "catatan"), 3_000, &mut FakeRng::zeros())
            .unwrap();
        let changed = vault.entry(&created.id).unwrap();
        assert_eq!(changed.password_changed_at, Some(3_000));
        assert_eq!(changed.updated_at, Some(3_000));
    }

    #[test]
    fn totp_disimpan_dipertahankan_diganti_dan_dihapus() {
        let secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ".to_string();
        let mut vault = Vault::empty();
        let mut new_input = input(None, "Surel", "budi", "rahasia", "");
        new_input.totp = TotpChange::Set(TotpInput {
            secret: secret.to_lowercase(),
            algorithm: "sha1".to_string(),
            digits: 6,
            period: 30,
        });
        let meta = vault.upsert(new_input, 1_000, &mut id_rng(1)).unwrap();
        assert!(meta.has_totp);
        assert_eq!(
            vault.entry(&meta.id).unwrap().totp.as_ref().unwrap().secret,
            secret
        );

        vault
            .upsert(input(Some(&meta.id), "Surel", "budi", "rahasia", ""), 2_000, &mut FakeRng::zeros())
            .unwrap();
        assert!(vault.entry(&meta.id).unwrap().totp.is_some());

        let mut remove = input(Some(&meta.id), "Surel", "budi", "rahasia", "");
        remove.totp = TotpChange::Remove;
        let removed = vault.upsert(remove, 3_000, &mut FakeRng::zeros()).unwrap();
        assert!(!removed.has_totp);
        assert!(vault.entry(&meta.id).unwrap().totp.is_none());

        let mut bad = input(None, "Rusak", "", "rahasia", "");
        bad.totp = TotpChange::Set(TotpInput {
            secret: "bukan base32!".to_string(),
            algorithm: "SHA1".to_string(),
            digits: 6,
            period: 30,
        });
        assert!(matches!(
            vault.upsert(bad, 4_000, &mut id_rng(2)),
            Err(VaultError::InvalidEntry(_))
        ));
    }

    #[test]
    fn saringan_favorit_dan_urutan_judul_atau_waktu_diubah() {
        let mut a = entry("a", "alpha", "ana", "p", "");
        a.updated_at = Some(300);
        let mut b = entry("b", "Beta", "budi", "p", "");
        b.favorite = true;
        b.updated_at = Some(100);
        let mut c = entry("c", "gamma", "citra", "p", "");
        c.updated_at = Some(500);
        let vault = Vault {
            schema: SCHEMA_VERSION,
            entries: vec![a, b, c],
            settings: VaultSettings::default(),
            tombstones: Vec::new(),
            sync: None,
        };
        let ids = |metas: Vec<EntryMeta>| -> Vec<String> {
            metas.into_iter().map(|meta| meta.id).collect()
        };
        assert_eq!(ids(vault.sorted_meta_by(&EntryFilter::All, EntrySort::TitleAsc)), ["b", "a", "c"]);
        assert_eq!(ids(vault.sorted_meta_by(&EntryFilter::All, EntrySort::TitleDesc)), ["b", "c", "a"]);
        assert_eq!(ids(vault.sorted_meta_by(&EntryFilter::All, EntrySort::UpdatedDesc)), ["c", "a", "b"]);
        assert_eq!(ids(vault.sorted_meta_by(&EntryFilter::Favorite, EntrySort::TitleAsc)), ["b"]);
    }

    const TAG_ERR: &str = "Tag maks. 10 buah; tiap tag 1–24 karakter tanpa karakter kontrol.";
    const HOLDER_ERR: &str =
        "Nama pemegang kartu wajib diisi (1–120 karakter) tanpa karakter kontrol.";
    const NUMBER_ERR: &str = "Nomor kartu harus 12–19 digit angka.";
    const EXPIRY_ERR: &str = "Masa berlaku kartu harus berformat MM/YY yang valid.";
    const SECURITY_ERR: &str = "Kode keamanan kartu harus 3–4 digit angka.";
    const NOTE_REQUIRED_ERR: &str = "Catatan wajib diisi untuk entri catatan.";
    const FIELD_ERR: &str = "Field ini tidak dipakai oleh jenis entri tersebut.";
    const KIND_CHANGE_ERR: &str = "Jenis entri tidak bisa diubah.";

    fn base_kind(kind: EntryKind, title: &str) -> EntryInput {
        EntryInput {
            id: None,
            kind,
            title: title.to_string(),
            username: String::new(),
            password: String::new(),
            notes: String::new(),
            url: String::new(),
            favorite: false,
            totp: TotpChange::Keep,
            tags: Vec::new(),
            card: None,
        }
    }

    fn login_baru(title: &str, password: &str) -> EntryInput {
        let mut input = base_kind(EntryKind::Login, title);
        input.password = password.to_string();
        input
    }

    fn kartu_baru(holder: &str, number: &str, expiry: &str, security_code: &str) -> EntryInput {
        let mut input = base_kind(EntryKind::Card, "Kartu");
        input.card = Some(CardFields {
            holder: holder.to_string(),
            number: number.to_string(),
            expiry: expiry.to_string(),
            security_code: security_code.to_string(),
        });
        input
    }

    fn totp_contoh() -> TotpInput {
        TotpInput {
            secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ".to_string(),
            algorithm: "SHA1".to_string(),
            digits: 6,
            period: 30,
        }
    }

    #[test]
    fn skema_empat_dan_konstanta_sync_tersedia() {
        assert_eq!(SCHEMA_VERSION, 4);
        assert_eq!(Vault::empty().schema, 4);
        assert_eq!(crate::constants::TAG_MAX_COUNT, 10);
        assert_eq!(crate::constants::TAG_MAX_CHARS, 24);
        assert_eq!(crate::constants::PASSWORD_HISTORY_MAX_ITEMS, 5);
        assert_eq!(crate::constants::IMPORT_MAX_BYTES, 4 * 1024 * 1024);
        assert_eq!(crate::constants::IMPORT_MAX_ROWS, 2_000);
        assert_eq!(crate::constants::OTPAUTH_MAX_CHARS, 4_096);
        assert_eq!(crate::constants::SYNC_MAX_BYTES, 4 * 1024 * 1024);
        assert_eq!(crate::constants::ROOM_ID_HEX_LEN, 32);
        assert_eq!(crate::constants::SYNC_KEY_LEN, 32);
        assert_eq!(crate::constants::CONNECT_CODE_PREFIX, "KV1");
        assert_eq!(crate::constants::SYNC_AUTH_DOMAIN, "kuroveil/v1/sync-auth");
        assert!(!crate::constants::WRAP_HASH_DOMAIN.is_empty());
    }

    #[test]
    fn vault_skema_lama_dimigrasi_ke_empat_tanpa_tombstone_dan_sync() {
        for schema in [1u32, 2, 3] {
            let vault: Vault = serde_json::from_str(&format!(
                r#"{{"schema":{schema},"entries":[{{"id":"a","title":"Bank","username":"budi","password":"rahasia","notes":""}}],"settings":{{"idleLockMs":60000,"backgroundGraceMs":30000}}}}"#
            ))
            .unwrap();
            assert_eq!(vault.schema, schema);
            assert!(vault.tombstones.is_empty());
            assert!(vault.sync.is_none());
            let migrated = vault.migrate().unwrap();
            assert_eq!(migrated.schema, 4);
            assert_eq!(migrated.schema, SCHEMA_VERSION);
            assert!(migrated.tombstones.is_empty());
            assert!(migrated.sync.is_none());
            assert_eq!(migrated.entries.len(), 1);
            assert_eq!(migrated.entries[0].title, "Bank");
            assert_eq!(migrated.settings.idle_lock_ms, 60_000);
        }

        let mut future = Vault::empty();
        future.schema = SCHEMA_VERSION + 1;
        assert_eq!(future.migrate(), Err(VaultError::UnsupportedSchema));
    }

    #[test]
    fn remove_memindahkan_entri_ke_tombstone_dan_menyimpan_waktu_terbesar() {
        let mut vault = Vault::empty();
        let mut awal = entry("a", "Satu", "", "rahasia", "");
        awal.updated_at = Some(1_000);
        vault.entries.push(awal);
        assert_eq!(vault.remove("a", 1_500), Ok(()));
        assert!(vault.entries.is_empty());
        assert_eq!(
            vault.tombstones,
            vec![Tombstone {
                id: "a".to_string(),
                deleted_at: 1_500,
            }]
        );

        let mut kembali = entry("a", "Bank", "budi", "rahasia", "");
        kembali.updated_at = Some(2_000);
        vault.entries.push(kembali);
        assert_eq!(vault.remove("a", 1_000), Ok(()));
        assert!(vault.entries.is_empty());
        assert_eq!(
            vault.tombstones,
            vec![Tombstone {
                id: "a".to_string(),
                deleted_at: 1_500,
            }]
        );

        let value = serde_json::to_value(&vault.tombstones[0]).unwrap();
        assert_eq!(value, json!({"id": "a", "deletedAt": 1_500}));
        let back: Tombstone = serde_json::from_value(value).unwrap();
        assert_eq!(back, vault.tombstones[0]);

        let value_vault = serde_json::to_value(&vault).unwrap();
        assert_eq!(
            value_vault["tombstones"],
            json!([{"id": "a", "deletedAt": 1_500}])
        );
        assert_eq!(value_vault["sync"], json!(null));
    }

    #[test]
    fn remove_dengan_waktu_nol_tetap_menghasilkan_brankas_valid() {
        let mut vault = Vault::empty();
        vault.entries.push(entry("a", "Bank", "budi", "rahasia", ""));
        assert_eq!(vault.remove("a", 0), Ok(()));
        assert_eq!(vault.validate(), Ok(()));
        assert_eq!(
            vault.tombstones,
            vec![Tombstone {
                id: "a".to_string(),
                deleted_at: 1,
            }]
        );
    }

    #[test]
    fn sync_config_bisa_dideserialisasi_dan_pending_key_opsional() {
        let room = "0123456789abcdef0123456789abcdef";
        let key = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
        let pending = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE";

        let config: SyncConfig =
            serde_json::from_str(&format!(r#"{{"roomId":"{room}","key":"{key}"}}"#)).unwrap();
        assert_eq!(config.room_id, room);
        assert_eq!(config.key.as_str(), key);
        assert!(config.pending_key.is_none());
        assert!(crate::sync::validate_sync_config(&config).is_ok());

        let with_pending: SyncConfig = serde_json::from_str(&format!(
            r#"{{"roomId":"{room}","key":"{key}","pendingKey":"{pending}"}}"#
        ))
        .unwrap();
        assert_eq!(
            with_pending.pending_key.as_deref().map(String::as_str),
            Some(pending)
        );
        assert!(crate::sync::validate_sync_config(&with_pending).is_ok());
        assert_eq!(
            serde_json::to_value(&with_pending).unwrap(),
            json!({"roomId": room, "key": key, "pendingKey": pending})
        );

        let printed = format!("{with_pending:?}");
        assert!(!printed.contains(key));
        assert!(!printed.contains(pending));
        assert!(printed.contains("<disamarkan>"));

        for bad in [
            json!({"roomId": "0123456789abcdef0123456789abcde", "key": key}),
            json!({"roomId": "0123456789ABCDEF0123456789abcdef", "key": key}),
            json!({"roomId": room, "key": "AAAA"}),
            json!({"roomId": room, "key": format!("{key}=")}),
            json!({"roomId": room, "key": key, "pendingKey": "AAAA"}),
        ] {
            let config: SyncConfig = serde_json::from_value(bad).unwrap();
            assert!(crate::sync::validate_sync_config(&config).is_err());
        }

        let mut config = config;
        config.zeroize();
        assert!(config.room_id.is_empty());
        assert!(config.key.is_empty());
    }

    #[test]
    fn vault_validate_menolak_tombstone_dan_sync_tidak_valid() {
        let mut vault = Vault::empty();
        vault.tombstones.push(Tombstone {
            id: String::new(),
            deleted_at: 1,
        });
        assert!(vault.validate().is_err());
        vault.tombstones.clear();
        vault.tombstones.push(Tombstone {
            id: "a".to_string(),
            deleted_at: 0,
        });
        assert!(vault.validate().is_err());
        vault.tombstones.clear();

        vault.sync = Some(SyncConfig {
            room_id: "pendek".to_string(),
            key: zeroize::Zeroizing::new("AAAA".to_string()),
            pending_key: None,
        });
        assert!(vault.validate().is_err());

        let mut valid = Vault::empty();
        valid.tombstones.push(Tombstone {
            id: "a".to_string(),
            deleted_at: 10,
        });
        valid.sync = Some(SyncConfig {
            room_id: "0123456789abcdef0123456789abcdef".to_string(),
            key: zeroize::Zeroizing::new(
                "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8".to_string(),
            ),
            pending_key: None,
        });
        assert_eq!(valid.validate(), Ok(()));
    }

    #[test]
    fn tag_dirapikan_didedup_case_insensitive_dan_dibatasi() {
        let mut vault = Vault::empty();
        let mut input = login_baru("Bank", "rahasia123456");
        input.tags = vec![
            "  Kerja ".to_string(),
            "kerja".to_string(),
            "KERJA".to_string(),
            "Pribadi".to_string(),
            "pribadi".to_string(),
        ];
        let meta = vault.upsert(input, 1_000, &mut id_rng(1)).unwrap();
        assert_eq!(meta.tags, vec!["Kerja", "Pribadi"]);
        assert_eq!(
            vault.entry(&meta.id).unwrap().tags,
            vec!["Kerja".to_string(), "Pribadi".to_string()]
        );

        let sepuluh: Vec<String> = (0..10).map(|i| format!("t{i}")).collect();
        let mut dup = sepuluh.clone();
        dup.push("T0".to_string());
        let mut input_dup = login_baru("Sepuluh", "rahasia123456");
        input_dup.tags = dup;
        let meta_dup = vault.upsert(input_dup, 1_000, &mut id_rng(2)).unwrap();
        assert_eq!(meta_dup.tags.len(), 10);

        let sebelas: Vec<String> = (0..11).map(|i| format!("t{i}")).collect();
        let mut input_sebelas = login_baru("Sebelas", "rahasia123456");
        input_sebelas.tags = sebelas;
        invalid(
            vault.upsert(input_sebelas, 1_000, &mut FakeRng::zeros()),
            TAG_ERR,
        );

        let mut input_spasi = login_baru("Spasi", "rahasia123456");
        input_spasi.tags = vec![
            "a".to_string(),
            "  ".to_string(),
        ];
        invalid(
            vault.upsert(input_spasi, 1_000, &mut FakeRng::zeros()),
            TAG_ERR,
        );

        for bad in [
            "x".repeat(25),
            "a\u{0007}b".to_string(),
            "a\nb".to_string(),
            "a\tb".to_string(),
        ] {
            let mut input_bad = login_baru("Rusak", "rahasia123456");
            input_bad.tags = vec![bad.clone()];
            invalid(
                vault.upsert(input_bad, 1_000, &mut FakeRng::zeros()),
                TAG_ERR,
            );
        }

        let mut input_pas = login_baru("Pas", "rahasia123456");
        input_pas.tags = vec!["x".repeat(24)];
        assert!(vault.upsert(input_pas, 1_000, &mut id_rng(3)).is_ok());
    }

    #[test]
    fn kartu_dinormalkan_dan_divalidasi() {
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(
                kartu_baru("  Budi Santoso ", "4111 1111-1111 1111", " 01/30 ", " 123 "),
                1_000,
                &mut id_rng(1),
            )
            .unwrap();
        assert_eq!(meta.kind, EntryKind::Card);
        assert_eq!(meta.username, "");
        assert!(!meta.has_notes);
        assert!(!meta.favorite);
        assert_eq!(meta.tags, Vec::<String>::new());
        assert_eq!(meta.history_count, 0);
        assert_eq!(meta.created_at, Some(1_000));
        assert_eq!(meta.updated_at, Some(1_000));
        let saved = vault.entry(&meta.id).unwrap();
        assert_eq!(
            saved.card,
            Some(CardFields {
                holder: "Budi Santoso".to_string(),
                number: "4111111111111111".to_string(),
                expiry: "01/30".to_string(),
                security_code: "123".to_string(),
            })
        );
        assert_eq!(saved.password, "");
        assert_eq!(saved.username, "");
        assert_eq!(saved.url, "");
        assert!(saved.totp.is_none());
        assert!(saved.password_history.is_empty());
        assert_eq!(saved.password_changed_at, None);
        assert_eq!(saved.notes, "");

        let mut kartu_catatan = kartu_baru("Budi", &"1".repeat(12), "12/30", &"1".repeat(4));
        kartu_catatan.notes = "catatan kartu".to_string();
        let meta_catatan = vault
            .upsert(kartu_catatan, 1_000, &mut id_rng(2))
            .unwrap();
        assert!(meta_catatan.has_notes);
        assert_eq!(
            vault.entry(&meta_catatan.id).unwrap().card.as_ref().unwrap().number,
            "1".repeat(12)
        );

        for bad in [
            "41111111111",
            "41111111111111111111",
            "411111111111a",
            "4111 1111 111",
            "４１１１１１１１１１１１１１",
        ] {
            invalid(
                vault.upsert(kartu_baru("Budi", bad, "01/30", "123"), 1_000, &mut FakeRng::zeros()),
                NUMBER_ERR,
            );
        }
        for bad in ["13/30", "00/30", "1/30", "12/3", "12-30", "ab/yy", "01/300"] {
            invalid(
                vault.upsert(kartu_baru("Budi", "4111111111111111", bad, "123"), 1_000, &mut FakeRng::zeros()),
                EXPIRY_ERR,
            );
        }
        for bad in ["12", "12345", "12a", "١٢٣"] {
            invalid(
                vault.upsert(
                    kartu_baru("Budi", "4111111111111111", "01/30", bad),
                    1_000,
                    &mut FakeRng::zeros(),
                ),
                SECURITY_ERR,
            );
        }
        for bad in ["", "   ", &"n".repeat(121), "Budi\nSantoso", "Budi\u{0007}"] {
            invalid(
                vault.upsert(
                    kartu_baru(bad, "4111111111111111", "01/30", "123"),
                    1_000,
                    &mut FakeRng::zeros(),
                ),
                HOLDER_ERR,
            );
        }

        let mut tanpa_kartu = base_kind(EntryKind::Card, "Kartu");
        tanpa_kartu.notes = "tanpa field kartu".to_string();
        invalid(
            vault.upsert(tanpa_kartu, 1_000, &mut FakeRng::zeros()),
            HOLDER_ERR,
        );
    }

    #[test]
    fn catatan_wajib_untuk_entri_catatan() {
        let mut vault = Vault::empty();
        let mut input = base_kind(EntryKind::Note, "Catatan Rumah");
        input.notes = "pintu belakang: 1234".to_string();
        input.tags = vec!["rumah".to_string()];
        let meta = vault.upsert(input, 1_000, &mut id_rng(1)).unwrap();
        assert_eq!(meta.kind, EntryKind::Note);
        assert!(meta.has_notes);
        assert_eq!(meta.tags, vec!["rumah"]);
        assert_eq!(meta.tags.len(), 1);
        let saved = vault.entry(&meta.id).unwrap();
        assert_eq!(saved.notes, "pintu belakang: 1234");
        assert_eq!(saved.password_changed_at, None);
        assert!(saved.password_history.is_empty());
        assert!(saved.card.is_none());
        assert!(saved.totp.is_none());
        assert_eq!(saved.username, "");
        assert_eq!(saved.password, "");
        assert_eq!(saved.url, "");

        let mut kosong = base_kind(EntryKind::Note, "Kosong");
        invalid(
            vault.upsert(kosong.clone(), 1_000, &mut FakeRng::zeros()),
            NOTE_REQUIRED_ERR,
        );
        kosong.notes = "   \n\t ".to_string();
        invalid(
            vault.upsert(kosong, 1_000, &mut FakeRng::zeros()),
            NOTE_REQUIRED_ERR,
        );
    }

    #[test]
    fn field_terlarang_per_jenis_ditolak() {
        let mut vault = Vault::empty();

        let valid_card = Some(CardFields {
            holder: "Budi".to_string(),
            number: "4111111111111111".to_string(),
            expiry: "01/30".to_string(),
            security_code: "123".to_string(),
        });

        let mut login_card = login_baru("Login", "rahasia123456");
        login_card.card = valid_card.clone();
        invalid(
            vault.upsert(login_card, 1_000, &mut FakeRng::zeros()),
            FIELD_ERR,
        );

        for (label, mutate) in [
            ("username", (|i: &mut EntryInput| i.username = "budi".into()) as fn(&mut EntryInput)),
            ("password", |i: &mut EntryInput| i.password = "rahasia".into()),
            ("url", |i: &mut EntryInput| i.url = "https://contoh.id".into()),
            ("totp", |i: &mut EntryInput| i.totp = TotpChange::Set(totp_contoh())),
        ] {
            for mut input in [
                kartu_baru("Budi", "4111111111111111", "01/30", "123"),
                {
                    let mut note = base_kind(EntryKind::Note, "Catatan");
                    note.notes = "isi".into();
                    note
                },
            ] {
                mutate(&mut input);
                invalid(
                    vault.upsert(input, 1_000, &mut FakeRng::zeros()),
                    FIELD_ERR,
                );
                let _ = label;
            }
        }

        let mut note_dengan_kartu = base_kind(EntryKind::Note, "Catatan");
        note_dengan_kartu.notes = "isi".into();
        note_dengan_kartu.card = valid_card;
        invalid(
            vault.upsert(note_dengan_kartu, 1_000, &mut FakeRng::zeros()),
            FIELD_ERR,
        );
    }

    #[test]
    fn ganti_jenis_saat_update_ditolak_dan_vault_tidak_berubah() {
        let mut vault = Vault::empty();
        let login = vault
            .upsert(login_baru("Bank", "rahasia123456"), 1_000, &mut id_rng(1))
            .unwrap();
        let before = vault.clone();
        let mut ganti = kartu_baru("Budi", "4111111111111111", "01/30", "123");
        ganti.id = Some(login.id.clone());
        assert_eq!(
            vault.upsert(ganti, 2_000, &mut FakeRng::zeros()),
            Err(VaultError::InvalidEntry(KIND_CHANGE_ERR.to_string()))
        );
        assert_eq!(vault, before);

        let kartu = vault
            .upsert(kartu_baru("Budi", "4111111111111111", "01/30", "123"), 2_000, &mut id_rng(2))
            .unwrap();
        let before = vault.clone();
        let mut ganti_login = login_baru("Kartu", "rahasia123456");
        ganti_login.id = Some(kartu.id.clone());
        assert_eq!(
            vault.upsert(ganti_login, 3_000, &mut FakeRng::zeros()),
            Err(VaultError::InvalidEntry(KIND_CHANGE_ERR.to_string()))
        );
        assert_eq!(vault, before);
    }

    #[test]
    fn riwayat_kata_sandi_login_terbaru_di_depan_dan_maksimal_lima() {
        let mut vault = Vault::empty();
        let created = vault
            .upsert(login_baru("Bank", "sandi-0"), 1_000, &mut id_rng(1))
            .unwrap();
        assert_eq!(created.history_count, 0);
        assert_eq!(
            vault.entry(&created.id).unwrap().password_changed_at,
            Some(1_000)
        );

        let mut same = login_baru("Bank", "sandi-0");
        same.id = Some(created.id.clone());
        same.notes = "tanpa ganti sandi".to_string();
        vault.upsert(same, 1_500, &mut FakeRng::zeros()).unwrap();
        let saved = vault.entry(&created.id).unwrap();
        assert!(saved.password_history.is_empty());
        assert_eq!(saved.password_changed_at, Some(1_000));
        assert_eq!(saved.updated_at, Some(1_500));

        for i in 1..=7u64 {
            let mut change = login_baru("Bank", &format!("sandi-{i}"));
            change.id = Some(created.id.clone());
            vault
                .upsert(change, 2_000 + i * 1_000, &mut FakeRng::zeros())
                .unwrap();
        }
        let saved = vault.entry(&created.id).unwrap();
        assert_eq!(saved.password, "sandi-7");
        assert_eq!(saved.password_changed_at, Some(9_000));
        assert_eq!(saved.password_history.len(), 5);
        let expected = [
            ("sandi-6", 9_000u64),
            ("sandi-5", 8_000),
            ("sandi-4", 7_000),
            ("sandi-3", 6_000),
            ("sandi-2", 5_000),
        ];
        for (item, (password, replaced_at)) in saved.password_history.iter().zip(expected) {
            assert_eq!(item.password, password);
            assert_eq!(item.replaced_at, replaced_at);
        }
        let meta = vault.sorted_meta()[0].clone();
        assert_eq!(meta.history_count, 5);

        let mut same = login_baru("Bank", "sandi-7");
        same.id = Some(created.id.clone());
        vault.upsert(same, 10_000, &mut FakeRng::zeros()).unwrap();
        let saved = vault.entry(&created.id).unwrap();
        assert_eq!(saved.password_history.len(), 5);
        assert_eq!(saved.password_history[0].password, "sandi-6");
        assert_eq!(saved.password_changed_at, Some(9_000));
    }

    #[test]
    fn non_login_tanpa_riwayat_dan_tanpa_password_changed_at() {
        let mut vault = Vault::empty();
        let kartu = vault
            .upsert(kartu_baru("Budi", "4111111111111111", "01/30", "123"), 1_000, &mut id_rng(1))
            .unwrap();
        let mut ubah = kartu_baru("Budi Baru", "4111111111111111", "02/31", "456");
        ubah.id = Some(kartu.id.clone());
        ubah.notes = "catatan".into();
        let meta = vault.upsert(ubah, 2_000, &mut FakeRng::zeros()).unwrap();
        assert_eq!(meta.created_at, Some(1_000));
        assert_eq!(meta.updated_at, Some(2_000));
        assert_eq!(meta.history_count, 0);
        let saved = vault.entry(&kartu.id).unwrap();
        assert!(saved.password_history.is_empty());
        assert_eq!(saved.password_changed_at, None);
        assert_eq!(saved.card.as_ref().unwrap().holder, "Budi Baru");

        let mut note = base_kind(EntryKind::Note, "Catatan");
        note.notes = "isi".into();
        let catatan = vault.upsert(note, 1_000, &mut id_rng(2)).unwrap();
        let mut note2 = base_kind(EntryKind::Note, "Catatan");
        note2.id = Some(catatan.id.clone());
        note2.notes = "isi baru".into();
        vault.upsert(note2, 2_000, &mut FakeRng::zeros()).unwrap();
        let saved = vault.entry(&catatan.id).unwrap();
        assert!(saved.password_history.is_empty());
        assert_eq!(saved.password_changed_at, None);
        assert!(saved.card.is_none());
    }

    #[test]
    fn serde_filter_secret_field_dan_entry_meta_skema_tiga() {
        assert_eq!(serde_json::to_value(EntryFilter::All).unwrap(), json!("all"));
        assert_eq!(serde_json::to_value(EntryFilter::Favorite).unwrap(), json!("favorite"));
        assert_eq!(
            serde_json::to_value(EntryFilter::Tag("kerja".into())).unwrap(),
            json!({"tag": "kerja"})
        );
        assert_eq!(serde_json::from_value::<EntryFilter>(json!("all")).unwrap(), EntryFilter::All);
        assert_eq!(
            serde_json::from_value::<EntryFilter>(json!("favorite")).unwrap(),
            EntryFilter::Favorite
        );
        assert_eq!(
            serde_json::from_value::<EntryFilter>(json!({"tag": "kerja"})).unwrap(),
            EntryFilter::Tag("kerja".into())
        );
        assert!(serde_json::from_value::<EntryFilter>(json!("lain")).is_err());

        let fields = [
            (SecretField::Password, "password"),
            (SecretField::Notes, "notes"),
            (SecretField::CardNumber, "cardNumber"),
            (SecretField::CardExpiry, "cardExpiry"),
            (SecretField::CardSecurityCode, "cardSecurityCode"),
            (SecretField::CardHolder, "cardHolder"),
        ];
        for (field, name) in fields {
            assert_eq!(serde_json::to_value(field).unwrap(), json!(name));
            assert_eq!(serde_json::from_value::<SecretField>(json!(name)).unwrap(), field);
        }

        let mut vault = Vault::empty();
        let mut input = login_baru("Bank", "rahasia123456");
        input.tags = vec!["kerja".into(), "keuangan".into()];
        let saved = vault.upsert(input, 5_000, &mut id_rng(1)).unwrap();
        let mut change = login_baru("Bank", "rahasia-baru");
        change.id = Some(saved.id.clone());
        change.tags = vec!["kerja".into(), "keuangan".into()];
        vault.upsert(change, 6_000, &mut FakeRng::zeros()).unwrap();
        let meta = vault.sorted_meta_by(&EntryFilter::All, EntrySort::TitleAsc).remove(0);
        let value = serde_json::to_value(&meta).unwrap();
        let mut keys: Vec<&str> = value.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "createdAt",
                "favorite",
                "hasNotes",
                "hasTotp",
                "historyCount",
                "id",
                "kind",
                "tags",
                "title",
                "updatedAt",
                "url",
                "username"
            ]
        );
        assert_eq!(value["kind"], json!("login"));
        assert_eq!(value["tags"], json!(["kerja", "keuangan"]));
        assert_eq!(value["historyCount"], json!(1));
        assert_eq!(value["createdAt"], json!(5_000));
        assert_eq!(value["updatedAt"], json!(6_000));
        assert_eq!(serde_json::from_value::<EntryMeta>(value).unwrap(), meta);
    }

    #[test]
    fn entry_json_lama_mendapat_default_skema_tiga_dan_input_tanpa_riwayat() {
        let old_entry: Entry = serde_json::from_str(
            r#"{"id":"a","title":"T","username":"u","password":"p","notes":""}"#,
        )
        .unwrap();
        assert_eq!(old_entry.kind, EntryKind::Login);
        assert!(old_entry.tags.is_empty());
        assert!(old_entry.card.is_none());
        assert!(old_entry.password_history.is_empty());

        let old_input: EntryInput = serde_json::from_value(json!({
            "id": null,
            "title": "Bank",
            "username": "budi",
            "password": "rahasia",
            "notes": "",
            "url": "",
            "favorite": false,
            "totp": {"action": "keep"}
        }))
        .unwrap();
        assert_eq!(old_input.kind, EntryKind::Login);
        assert!(old_input.tags.is_empty());
        assert!(old_input.card.is_none());

        let value = serde_json::to_value(&old_input).unwrap();
        assert!(value.get("passwordHistory").is_none());
        assert!(value.get("password_history").is_none());
        assert_eq!(value["kind"], json!("login"));
        assert_eq!(value["tags"], json!([]));
        assert_eq!(value["card"], json!(null));

        let card_input: EntryInput = serde_json::from_value(json!({
            "id": null,
            "kind": "card",
            "title": "Kartu",
            "username": "",
            "password": "",
            "notes": "",
            "tags": ["bank"],
            "card": {"holder":"Budi","number":"4111111111111111","expiry":"01/30","securityCode":"123"}
        }))
        .unwrap();
        assert_eq!(card_input.kind, EntryKind::Card);
        assert_eq!(card_input.card.unwrap().number, "4111111111111111");
        assert_eq!(serde_json::from_str::<EntryKind>("\"note\"").unwrap(), EntryKind::Note);
    }

    fn ids_of(metas: Vec<EntryMeta>) -> Vec<String> {
        metas.into_iter().map(|meta| meta.title).collect()
    }

    #[test]
    fn filter_tag_mencocokkan_case_insensitive_dan_abaikan_spasi() {
        let mut vault = Vault::empty();
        let mut alpha = login_baru("Alpha", "rahasia123456");
        alpha.tags = vec!["kerja".into()];
        let mut beta = login_baru("Beta", "rahasia123456");
        beta.tags = vec!["Kantor".into(), "KERJA".into()];
        beta.favorite = true;
        let mut gamma = login_baru("Gamma", "rahasia123456");
        gamma.tags = vec!["pribadi".into()];

        let a = vault.upsert(alpha, 1_000, &mut id_rng(1)).unwrap();
        let b = vault.upsert(beta, 3_000, &mut id_rng(2)).unwrap();
        let c = vault.upsert(gamma, 2_000, &mut id_rng(3)).unwrap();
        assert_ne!(a.id, b.id);
        assert_ne!(b.id, c.id);

        let filter = EntryFilter::Tag(" KERJA ".into());
        assert_eq!(
            ids_of(vault.sorted_meta_by(&filter, EntrySort::TitleAsc)),
            ["Beta", "Alpha"]
        );
        assert_eq!(
            ids_of(vault.sorted_meta_by(&filter, EntrySort::TitleDesc)),
            ["Beta", "Alpha"]
        );
        assert_eq!(
            ids_of(vault.sorted_meta_by(&filter, EntrySort::UpdatedDesc)),
            ["Beta", "Alpha"]
        );
        let search = crate::search::search_meta(
            &vault.sorted_meta_by(&EntryFilter::Tag("kerja".into()), EntrySort::TitleAsc),
            "alpha",
        );
        assert_eq!(ids_of(search), ["Alpha"]);

        let mut manual = entry("m", "Manual", "", "p", "");
        manual.tags = vec![" KERJA ".into()];
        let mut raw = Vault::empty();
        raw.entries.push(manual);
        assert_eq!(
            ids_of(raw.sorted_meta_by(&EntryFilter::Tag("kerja".into()), EntrySort::TitleAsc)),
            ["Manual"]
        );

        for empty in ["", "   ", "\t"] {
            assert!(vault
                .sorted_meta_by(&EntryFilter::Tag(empty.into()), EntrySort::TitleAsc)
                .is_empty());
        }
        assert!(vault
            .sorted_meta_by(&EntryFilter::Tag("ke rja".into()), EntrySort::TitleAsc)
            .is_empty());
        assert_eq!(
            ids_of(vault.sorted_meta_by(&EntryFilter::Favorite, EntrySort::TitleAsc)),
            ["Beta"]
        );
        assert_eq!(
            ids_of(vault.sorted_meta_by(&EntryFilter::All, EntrySort::UpdatedDesc)),
            ["Beta", "Gamma", "Alpha"]
        );
    }
}
