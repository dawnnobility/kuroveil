use std::cmp::Reverse;

use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::constants::{
    BACKGROUND_GRACE_CHOICES_MS, BACKGROUND_GRACE_MS, IDLE_LOCK_CHOICES_MS, IDLE_LOCK_MS,
    NOTES_MAX_CHARS, PASSWORD_MAX_CHARS, SCHEMA_VERSION, TITLE_MAX_CHARS, URL_MAX_CHARS,
    USERNAME_MAX_CHARS,
};
use crate::error::VaultError;
use crate::key::{random_hex, RandomSource};
use crate::totp::normalize_config;

const TITLE_ERROR: &str = "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const USERNAME_ERROR: &str = "Nama pengguna maks. 200 karakter tanpa karakter kontrol.";
const PASSWORD_ERROR: &str = "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.";
const NOTES_ERROR: &str = "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.";
const URL_ERROR: &str = "URL maks. 2048 karakter tanpa karakter kontrol.";
const ID_MAX_ATTEMPTS: usize = 32;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TotpConfig {
    pub secret: String,
    pub algorithm: String,
    pub digits: u32,
    pub period: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TotpInput {
    pub secret: String,
    #[serde(default = "default_totp_algorithm")]
    pub algorithm: String,
    #[serde(default = "default_totp_digits")]
    pub digits: u32,
    #[serde(default = "default_totp_period")]
    pub period: u32,
}

fn default_totp_algorithm() -> String {
    "SHA1".to_string()
}

fn default_totp_digits() -> u32 {
    6
}

fn default_totp_period() -> u32 {
    30
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "action", content = "value")]
pub enum TotpChange {
    #[default]
    Keep,
    Remove,
    Set(TotpInput),
}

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
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Vault {
    pub schema: u32,
    pub entries: Vec<Entry>,
    #[serde(default)]
    pub settings: VaultSettings,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryMeta {
    pub id: String,
    pub title: String,
    pub username: String,
    pub has_notes: bool,
    pub url: String,
    pub favorite: bool,
    pub has_totp: bool,
    pub updated_at: Option<u64>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryInput {
    pub id: Option<String>,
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
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryFilter {
    #[default]
    All,
    Favorite,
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
            title: self.title.clone(),
            username: self.username.clone(),
            has_notes: !self.notes.is_empty(),
            url: self.url.clone(),
            favorite: self.favorite,
            has_totp: self.totp.is_some(),
            updated_at: self.updated_at,
        }
    }
}

fn validate_title(raw: &str) -> Result<String, VaultError> {
    let trimmed = raw.trim();
    let count = trimmed.chars().count();
    if !(1..=TITLE_MAX_CHARS).contains(&count) || trimmed.chars().any(char::is_control) {
        return Err(VaultError::InvalidEntry(TITLE_ERROR.to_string()));
    }
    Ok(trimmed.to_string())
}

fn validate_username(raw: &str) -> Result<String, VaultError> {
    let trimmed = raw.trim();
    let count = trimmed.chars().count();
    if count > USERNAME_MAX_CHARS || trimmed.chars().any(char::is_control) {
        return Err(VaultError::InvalidEntry(USERNAME_ERROR.to_string()));
    }
    Ok(trimmed.to_string())
}

fn validate_password(raw: &str) -> Result<(), VaultError> {
    let count = raw.chars().count();
    if !(1..=PASSWORD_MAX_CHARS).contains(&count) || raw.chars().any(char::is_control) {
        return Err(VaultError::InvalidEntry(PASSWORD_ERROR.to_string()));
    }
    Ok(())
}

fn validate_notes(raw: &str) -> Result<(), VaultError> {
    if raw.chars().count() > NOTES_MAX_CHARS
        || raw
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err(VaultError::InvalidEntry(NOTES_ERROR.to_string()));
    }
    Ok(())
}

fn validate_url(raw: &str) -> Result<String, VaultError> {
    let trimmed = raw.trim();
    let count = trimmed.chars().count();
    if count > URL_MAX_CHARS || trimmed.chars().any(char::is_control) {
        return Err(VaultError::InvalidEntry(URL_ERROR.to_string()));
    }
    Ok(trimmed.to_string())
}

impl Vault {
    pub fn empty() -> Self {
        Self {
            schema: SCHEMA_VERSION,
            entries: Vec::new(),
            settings: VaultSettings::default(),
        }
    }

    pub fn entry(&self, id: &str) -> Option<&Entry> {
        self.entries.iter().find(|entry| entry.id == id)
    }

    pub fn sorted_meta(&self) -> Vec<EntryMeta> {
        self.sorted_meta_by(EntryFilter::All, EntrySort::TitleAsc)
    }

    pub fn sorted_meta_by(&self, filter: EntryFilter, sort: EntrySort) -> Vec<EntryMeta> {
        let mut metas: Vec<EntryMeta> = self
            .entries
            .iter()
            .filter(|entry| match filter {
                EntryFilter::All => true,
                EntryFilter::Favorite => entry.favorite,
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
        let EntryInput {
            id,
            title,
            username,
            password,
            notes,
            url,
            favorite,
            totp,
        } = input;
        let title = validate_title(&title)?;
        let username = validate_username(&username)?;
        validate_password(&password)?;
        validate_notes(&notes)?;
        let url = validate_url(&url)?;

        if let Some(id) = id {
            let index = self
                .entries
                .iter()
                .position(|entry| entry.id == id)
                .ok_or(VaultError::EntryNotFound)?;
            let totp_config = match totp {
                TotpChange::Keep => self.entries[index].totp.clone(),
                TotpChange::Remove => None,
                TotpChange::Set(ref input) => Some(normalize_config(input)?),
            };
            let entry = &mut self.entries[index];
            let password_changed = entry.password != password;
            entry.title.zeroize();
            entry.username.zeroize();
            entry.password.zeroize();
            entry.notes.zeroize();
            entry.url.zeroize();
            entry.favorite.zeroize();
            entry.title = title;
            entry.username = username;
            entry.password = password;
            entry.notes = notes;
            entry.url = url;
            entry.favorite = favorite;
            entry.totp = totp_config;
            entry.updated_at = Some(now_ms);
            if entry.created_at.is_none() {
                entry.created_at = Some(now_ms);
            }
            if password_changed {
                entry.password_changed_at = Some(now_ms);
            }
            return Ok(entry.meta());
        }

        let totp_config = match totp {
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
            title,
            username,
            password,
            notes,
            url,
            favorite,
            created_at: Some(now_ms),
            updated_at: Some(now_ms),
            password_changed_at: Some(now_ms),
            totp: totp_config,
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

    pub fn remove(&mut self, id: &str) -> Result<(), VaultError> {
        let index = self
            .entries
            .iter()
            .position(|entry| entry.id == id)
            .ok_or(VaultError::EntryNotFound)?;
        self.entries.remove(index);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use zeroize::{Zeroize, ZeroizeOnDrop};

    use super::{
        Entry, EntryFilter, EntryInput, EntryMeta, EntrySort, TotpChange, TotpInput, Vault,
        VaultSettings,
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
            title: title.to_string(),
            username: username.to_string(),
            password: password.to_string(),
            notes: notes.to_string(),
            url: url.to_string(),
            favorite,
            totp: TotpChange::Keep,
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
                "schema": 2,
                "entries": [],
                "settings": {"idleLockMs": 120000, "backgroundGraceMs": 30000}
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

        assert_eq!(vault.remove(&a.id), Ok(()));
        assert!(vault.entry(&a.id).is_none());
        assert!(vault.entry(&b.id).is_some());
        assert_eq!(vault.remove(&a.id), Err(VaultError::EntryNotFound));
        assert_eq!(vault.remove("tidak-ada"), Err(VaultError::EntryNotFound));
        assert_eq!(vault.entries.len(), 1);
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
            title: "Bank".to_string(),
            username: "budi".to_string(),
            has_notes: true,
            url: "https://bank.example".to_string(),
            favorite: true,
            has_totp: false,
            updated_at: Some(1_000),
        };
        let value = serde_json::to_value(&meta).unwrap();
        assert_eq!(
            value,
            json!({
                "id": "0".repeat(32),
                "title": "Bank",
                "username": "budi",
                "hasNotes": true,
                "url": "https://bank.example",
                "favorite": true,
                "hasTotp": false,
                "updatedAt": 1_000
            })
        );
        assert!(value.get("has_notes").is_none());
        let back: EntryMeta = serde_json::from_value(value).unwrap();
        assert_eq!(back, meta);

        let input_value = json!({
            "id": null,
            "title": "Bank",
            "username": "budi",
            "password": "rahasia",
            "notes": "",
            "url": "https://bank.example",
            "favorite": true,
            "totp": {"action": "keep"}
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
        };
        let value = serde_json::to_value(&vault).unwrap();
        assert_eq!(value.as_object().unwrap().len(), 3);
        assert!(value.get("schema").is_some());
        assert!(value.get("entries").is_some());
        assert!(value.get("settings").is_some());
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
                "createdAt",
                "favorite",
                "id",
                "notes",
                "password",
                "passwordChangedAt",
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
        };
        vault.zeroize();
        assert!(vault.entries.is_empty());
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
        };
        let ids = |metas: Vec<EntryMeta>| -> Vec<String> {
            metas.into_iter().map(|meta| meta.id).collect()
        };
        assert_eq!(ids(vault.sorted_meta_by(EntryFilter::All, EntrySort::TitleAsc)), ["b", "a", "c"]);
        assert_eq!(ids(vault.sorted_meta_by(EntryFilter::All, EntrySort::TitleDesc)), ["b", "c", "a"]);
        assert_eq!(ids(vault.sorted_meta_by(EntryFilter::All, EntrySort::UpdatedDesc)), ["c", "a", "b"]);
        assert_eq!(ids(vault.sorted_meta_by(EntryFilter::Favorite, EntrySort::TitleAsc)), ["b"]);
    }
}
