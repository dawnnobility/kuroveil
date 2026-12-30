use std::collections::HashSet;

use crate::constants::TAG_MAX_CHARS;
use crate::key::RandomSource;
use crate::model::{Entry, EntryInput, EntryKind, TotpChange, TotpInput, Vault};
use crate::otpauth::parse_otpauth;
use crate::totp::normalize_config;

use super::ParsedImport;
use super::duplicate_key;

pub(super) struct CandidateFields<'a> {
    pub(super) title: &'a str,
    pub(super) username: &'a str,
    pub(super) password: &'a str,
    pub(super) notes: &'a str,
    pub(super) url: &'a str,
    pub(super) favorite: bool,
    pub(super) folder: &'a str,
    pub(super) totp: &'a str,
}

fn folder_tag(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let count = trimmed.chars().count();
    if (1..=TAG_MAX_CHARS).contains(&count) && !trimmed.chars().any(char::is_control) {
        Some(trimmed.to_string())
    } else {
        None
    }
}

fn parse_totp(raw: &str) -> Result<Option<TotpInput>, ()> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.to_ascii_lowercase().starts_with("otpauth://") {
        return parse_otpauth(trimmed).map(Some).map_err(|_| ());
    }
    let input = TotpInput {
        secret: trimmed.to_string(),
        algorithm: "SHA1".to_string(),
        digits: 6,
        period: 30,
    };
    let config = normalize_config(&input).map_err(|_| ())?;
    Ok(Some(TotpInput {
        secret: config.secret.clone(),
        algorithm: config.algorithm.clone(),
        digits: config.digits,
        period: config.period,
    }))
}

fn build_entry(
    fields: &CandidateFields<'_>,
    now_ms: u64,
    rng: &mut dyn RandomSource,
) -> Result<(Entry, bool), ()> {
    let (totp_change, totp_failed) = match parse_totp(fields.totp) {
        Ok(Some(input)) => (TotpChange::Set(input), false),
        Ok(None) => (TotpChange::Keep, false),
        Err(()) => (TotpChange::Keep, true),
    };
    let tags = folder_tag(fields.folder).map_or_else(Vec::new, |tag| vec![tag]);
    let input = EntryInput {
        id: None,
        kind: EntryKind::Login,
        title: fields.title.to_string(),
        username: fields.username.to_string(),
        password: fields.password.to_string(),
        notes: fields.notes.to_string(),
        url: fields.url.to_string(),
        favorite: fields.favorite,
        totp: totp_change,
        tags,
        card: None,
    };
    let mut scratch = Vault::empty();
    let meta = scratch.upsert(input, now_ms, rng).map_err(|_| ())?;
    let entry = scratch.entry(&meta.id).cloned().ok_or(())?;
    Ok((entry, totp_failed))
}

pub(super) struct Accumulator<'a> {
    existing: &'a HashSet<(String, String)>,
    seen: HashSet<(String, String)>,
    rng: &'a mut dyn RandomSource,
    now_ms: u64,
    importable: Vec<Entry>,
    duplicates: usize,
    skipped: usize,
    totp_skipped: usize,
}

impl<'a> Accumulator<'a> {
    pub(super) fn new(
        existing: &'a HashSet<(String, String)>,
        now_ms: u64,
        rng: &'a mut dyn RandomSource,
    ) -> Self {
        Self {
            existing,
            seen: HashSet::new(),
            rng,
            now_ms,
            importable: Vec::new(),
            duplicates: 0,
            skipped: 0,
            totp_skipped: 0,
        }
    }

    pub(super) fn skip(&mut self) {
        self.skipped += 1;
    }

    pub(super) fn process(&mut self, fields: &CandidateFields<'_>) {
        let now_ms = self.now_ms;
        let rng = &mut *self.rng;
        let (entry, totp_failed) = match build_entry(fields, now_ms, rng) {
            Ok(result) => result,
            Err(()) => {
                self.skipped += 1;
                return;
            }
        };
        let key = duplicate_key(&entry.title, &entry.username);
        if self.existing.contains(&key) {
            self.duplicates += 1;
            return;
        }
        if !self.seen.insert(key) {
            self.duplicates += 1;
            return;
        }
        if totp_failed {
            self.totp_skipped += 1;
        }
        self.importable.push(entry);
    }

    pub(super) fn finish(self, total_rows: usize) -> ParsedImport {
        let parsed = ParsedImport {
            total_rows,
            importable: self.importable,
            duplicates: self.duplicates,
            skipped: self.skipped,
            totp_skipped: self.totp_skipped,
        };
        debug_assert_eq!(
            parsed.total_rows,
            parsed.importable.len() + parsed.duplicates + parsed.skipped
        );
        parsed
    }
}
