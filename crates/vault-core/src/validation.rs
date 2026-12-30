use crate::constants::{
    CARD_EXPIRY_CHARS, CARD_HOLDER_MAX_CHARS, CARD_NUMBER_MAX_DIGITS, CARD_NUMBER_MIN_DIGITS,
    CARD_SECURITY_CODE_MAX_DIGITS, CARD_SECURITY_CODE_MIN_DIGITS, NOTES_MAX_CHARS,
    PASSWORD_MAX_CHARS, TAG_MAX_CHARS, TAG_MAX_COUNT, TITLE_MAX_CHARS, URL_MAX_CHARS,
    USERNAME_MAX_CHARS,
};
use crate::error::VaultError;
use crate::model::{CardFields, EntryInput, EntryKind, TotpChange};
const TITLE_ERROR: &str = "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const USERNAME_ERROR: &str = "Nama pengguna maks. 200 karakter tanpa karakter kontrol.";
const PASSWORD_ERROR: &str = "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.";
const NOTES_ERROR: &str = "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.";
const URL_ERROR: &str = "URL maks. 2048 karakter tanpa karakter kontrol.";
const TAG_ERROR: &str =
    "Tag maks. 10 buah; tiap tag 1–24 karakter tanpa karakter kontrol.";
const CARD_HOLDER_ERROR: &str =
    "Nama pemegang kartu wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const CARD_NUMBER_ERROR: &str = "Nomor kartu harus 12–19 digit angka.";
const CARD_EXPIRY_ERROR: &str = "Masa berlaku kartu harus berformat MM/YY yang valid.";
const CARD_SECURITY_CODE_ERROR: &str = "Kode keamanan kartu harus 3–4 digit angka.";
const NOTE_REQUIRED_ERROR: &str = "Catatan wajib diisi untuk entri catatan.";
const FIELD_UNUSED_ERROR: &str = "Field ini tidak dipakai oleh jenis entri tersebut.";
pub(crate) const KIND_CHANGE_ERROR: &str = "Jenis entri tidak bisa diubah.";

pub(crate) fn invalid(message: &str) -> VaultError {
    VaultError::InvalidEntry(message.to_string())
}

fn validate_tags(raw: &[String]) -> Result<Vec<String>, VaultError> {
    let mut tags: Vec<String> = Vec::new();
    for item in raw {
        let trimmed = item.trim();
        let count = trimmed.chars().count();
        if !(1..=TAG_MAX_CHARS).contains(&count) || trimmed.chars().any(char::is_control) {
            return Err(invalid(TAG_ERROR));
        }
        let key = trimmed.to_lowercase();
        if !tags.iter().any(|existing| existing.to_lowercase() == key) {
            tags.push(trimmed.to_string());
        }
    }
    if tags.len() > TAG_MAX_COUNT {
        return Err(invalid(TAG_ERROR));
    }
    Ok(tags)
}

fn validate_card(card: Option<CardFields>) -> Result<CardFields, VaultError> {
    let card = card.ok_or_else(|| invalid(CARD_HOLDER_ERROR))?;
    let holder = card.holder.trim();
    let holder_len = holder.chars().count();
    if !(1..=CARD_HOLDER_MAX_CHARS).contains(&holder_len) || holder.chars().any(char::is_control)
    {
        return Err(invalid(CARD_HOLDER_ERROR));
    }

    let number: String = card
        .number
        .chars()
        .filter(|c| *c != ' ' && *c != '-')
        .collect();
    if !(CARD_NUMBER_MIN_DIGITS..=CARD_NUMBER_MAX_DIGITS).contains(&number.len())
        || !number.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(invalid(CARD_NUMBER_ERROR));
    }

    let expiry = card.expiry.trim();
    let expiry_chars: Vec<char> = expiry.chars().collect();
    let expiry_valid = expiry_chars.len() == CARD_EXPIRY_CHARS
        && expiry_chars[2] == '/'
        && expiry_chars
            .iter()
            .enumerate()
            .all(|(i, c)| i == 2 || c.is_ascii_digit());
    if !expiry_valid {
        return Err(invalid(CARD_EXPIRY_ERROR));
    }
    let month = (expiry_chars[0] as u32 - '0' as u32) * 10 + (expiry_chars[1] as u32 - '0' as u32);
    if !(1..=12).contains(&month) {
        return Err(invalid(CARD_EXPIRY_ERROR));
    }

    let security_code = card.security_code.trim();
    let security_len = security_code.chars().count();
    if !(CARD_SECURITY_CODE_MIN_DIGITS..=CARD_SECURITY_CODE_MAX_DIGITS).contains(&security_len)
        || !security_code.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(invalid(CARD_SECURITY_CODE_ERROR));
    }

    Ok(CardFields {
        holder: holder.to_string(),
        number,
        expiry: expiry.to_string(),
        security_code: security_code.to_string(),
    })
}

pub(crate) struct ValidatedEntry {
    pub(crate) kind: EntryKind,
    pub(crate) title: String,
    pub(crate) username: String,
    pub(crate) password: String,
    pub(crate) notes: String,
    pub(crate) url: String,
    pub(crate) favorite: bool,
    pub(crate) tags: Vec<String>,
    pub(crate) card: Option<CardFields>,
    pub(crate) totp: TotpChange,
}

pub(crate) fn validate_entry(input: EntryInput) -> Result<ValidatedEntry, VaultError> {
    let EntryInput {
        id: _,
        kind,
        title,
        username,
        password,
        notes,
        url,
        favorite,
        totp,
        tags,
        card,
    } = input;
    let title = validate_title(&title)?;
    let tags = validate_tags(&tags)?;
    let totp_is_set = matches!(totp, TotpChange::Set(_));

    let (username, password, notes, url, card, totp, kind) = match kind {
        EntryKind::Login => {
            if card.is_some() {
                return Err(invalid(FIELD_UNUSED_ERROR));
            }
            let username = validate_username(&username)?;
            validate_password(&password)?;
            validate_notes(&notes)?;
            let url = validate_url(&url)?;
            (username, password, notes, url, None, totp, kind)
        }
        EntryKind::Card => {
            if !username.trim().is_empty() || !password.is_empty() || !url.trim().is_empty() {
                return Err(invalid(FIELD_UNUSED_ERROR));
            }
            if totp_is_set {
                return Err(invalid(FIELD_UNUSED_ERROR));
            }
            validate_notes(&notes)?;
            let card = validate_card(card)?;
            (
                String::new(),
                String::new(),
                notes,
                String::new(),
                Some(card),
                TotpChange::Remove,
                kind,
            )
        }
        EntryKind::Note => {
            if !username.trim().is_empty()
                || !password.is_empty()
                || !url.trim().is_empty()
                || card.is_some()
                || totp_is_set
            {
                return Err(invalid(FIELD_UNUSED_ERROR));
            }
            validate_notes(&notes)?;
            if notes.trim().is_empty() {
                return Err(invalid(NOTE_REQUIRED_ERROR));
            }
            (
                String::new(),
                String::new(),
                notes,
                String::new(),
                None,
                TotpChange::Remove,
                kind,
            )
        }
    };

    Ok(ValidatedEntry {
        kind,
        title,
        username,
        password,
        notes,
        url,
        favorite,
        tags,
        card,
        totp,
    })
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
