use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value};
use thiserror::Error;

use crate::constants::{IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, TAG_MAX_CHARS};
use crate::key::RandomSource;
use crate::model::{Entry, EntryInput, EntryKind, TotpChange, TotpInput, Vault};
use crate::otpauth::parse_otpauth;
use crate::totp::normalize_config;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ImportError {
    #[error("Format berkas impor tidak didukung.")]
    Unsupported,
    #[error("Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.")]
    TooLarge,
    #[error("Berkas impor kosong.")]
    Empty,
}

impl ImportError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unsupported => "IMPORT_UNSUPPORTED",
            Self::TooLarge => "IMPORT_TOO_LARGE",
            Self::Empty => "IMPORT_EMPTY",
        }
    }

    pub fn message(&self) -> &'static str {
        match self {
            Self::Unsupported => "Format berkas impor tidak didukung.",
            Self::TooLarge => "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.",
            Self::Empty => "Berkas impor kosong.",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedImport {
    pub total_rows: usize,
    pub importable: Vec<Entry>,
    pub duplicates: usize,
    pub skipped: usize,
    pub totp_skipped: usize,
}

pub fn duplicate_key(title: &str, username: &str) -> (String, String) {
    (title.trim().to_lowercase(), username.trim().to_lowercase())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum CsvState {
    FieldStart,
    Unquoted,
    Quoted,
    AfterQuote,
}

fn parse_csv_records(text: &str) -> Result<Vec<Vec<String>>, ImportError> {
    let chars: Vec<char> = text.chars().collect();
    let mut records: Vec<Vec<String>> = Vec::new();
    let mut record: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut state = CsvState::FieldStart;
    let mut record_started = false;
    let mut index = 0;
    while index < chars.len() {
        let current = chars[index];
        match state {
            CsvState::FieldStart => match current {
                '"' => {
                    state = CsvState::Quoted;
                    record_started = true;
                    index += 1;
                }
                ',' => {
                    record.push(String::new());
                    record_started = true;
                    index += 1;
                }
                '\n' => {
                    record.push(String::new());
                    records.push(std::mem::take(&mut record));
                    record_started = false;
                    index += 1;
                }
                '\r' => {
                    if chars.get(index + 1) != Some(&'\n') {
                        return Err(ImportError::Unsupported);
                    }
                    record.push(String::new());
                    records.push(std::mem::take(&mut record));
                    record_started = false;
                    index += 2;
                }
                _ => {
                    field.push(current);
                    state = CsvState::Unquoted;
                    record_started = true;
                    index += 1;
                }
            },
            CsvState::Unquoted => match current {
                ',' => {
                    record.push(std::mem::take(&mut field));
                    state = CsvState::FieldStart;
                    index += 1;
                }
                '\n' => {
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                    state = CsvState::FieldStart;
                    record_started = false;
                    index += 1;
                }
                '\r' => {
                    if chars.get(index + 1) != Some(&'\n') {
                        return Err(ImportError::Unsupported);
                    }
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                    state = CsvState::FieldStart;
                    record_started = false;
                    index += 2;
                }
                '"' => return Err(ImportError::Unsupported),
                _ => {
                    field.push(current);
                    index += 1;
                }
            },
            CsvState::Quoted => {
                if current == '"' {
                    if chars.get(index + 1) == Some(&'"') {
                        field.push('"');
                        index += 2;
                    } else {
                        state = CsvState::AfterQuote;
                        index += 1;
                    }
                } else if current == '\r' && chars.get(index + 1) == Some(&'\n') {
                    field.push('\n');
                    index += 2;
                } else {
                    field.push(current);
                    index += 1;
                }
            }
            CsvState::AfterQuote => match current {
                ',' => {
                    record.push(std::mem::take(&mut field));
                    state = CsvState::FieldStart;
                    index += 1;
                }
                '\n' => {
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                    state = CsvState::FieldStart;
                    record_started = false;
                    index += 1;
                }
                '\r' => {
                    if chars.get(index + 1) != Some(&'\n') {
                        return Err(ImportError::Unsupported);
                    }
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                    state = CsvState::FieldStart;
                    record_started = false;
                    index += 2;
                }
                _ => return Err(ImportError::Unsupported),
            },
        }
    }
    match state {
        CsvState::Quoted => Err(ImportError::Unsupported),
        _ => {
            if record_started {
                record.push(field);
                records.push(record);
            }
            Ok(records)
        }
    }
}

fn is_blank_record(record: &[String]) -> bool {
    record.len() == 1 && record[0].trim().is_empty()
}

#[derive(Default)]
struct CsvColumns {
    title: Option<usize>,
    url: Option<usize>,
    username: Option<usize>,
    password: Option<usize>,
    notes: Option<usize>,
    totp: Option<usize>,
    favorite: Option<usize>,
    folder: Option<usize>,
    kind: Option<usize>,
}

fn assign_column(slot: &mut Option<usize>, index: usize) -> Result<(), ImportError> {
    if slot.is_some() {
        return Err(ImportError::Unsupported);
    }
    *slot = Some(index);
    Ok(())
}

fn parse_csv_columns(header: &[String]) -> Result<CsvColumns, ImportError> {
    let mut columns = CsvColumns::default();
    for (index, raw) in header.iter().enumerate() {
        let name = raw.trim().to_lowercase();
        match name.as_str() {
            "title" | "name" => assign_column(&mut columns.title, index)?,
            "url" | "website" | "login_uri" => assign_column(&mut columns.url, index)?,
            "username" | "login_username" => assign_column(&mut columns.username, index)?,
            "password" | "login_password" => assign_column(&mut columns.password, index)?,
            "notes" | "note" | "extra" => assign_column(&mut columns.notes, index)?,
            "totp" | "login_totp" => assign_column(&mut columns.totp, index)?,
            "favorite" | "fav" => assign_column(&mut columns.favorite, index)?,
            "folder" | "grouping" | "group" => assign_column(&mut columns.folder, index)?,
            "type" => assign_column(&mut columns.kind, index)?,
            _ => {}
        }
    }
    if columns.password.is_none() {
        return Err(ImportError::Unsupported);
    }
    Ok(columns)
}

struct CandidateFields<'a> {
    title: &'a str,
    username: &'a str,
    password: &'a str,
    notes: &'a str,
    url: &'a str,
    favorite: bool,
    folder: &'a str,
    totp: &'a str,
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

struct Accumulator<'a> {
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
    fn new(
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

    fn skip(&mut self) {
        self.skipped += 1;
    }

    fn process(&mut self, fields: &CandidateFields<'_>) {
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

    fn finish(self, total_rows: usize) -> ParsedImport {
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

fn cell(row: &[String], index: Option<usize>) -> &str {
    index.map_or("", |index| row[index].as_str())
}

fn parse_csv_import(
    text: &str,
    existing_keys: &HashSet<(String, String)>,
    now_ms: u64,
    rng: &mut dyn RandomSource,
) -> Result<ParsedImport, ImportError> {
    let records = parse_csv_records(text)?;
    let mut rows_iter = records
        .into_iter()
        .filter(|record| !is_blank_record(record));
    let header = rows_iter.next().ok_or(ImportError::Empty)?;
    let columns = parse_csv_columns(&header)?;
    let rows: Vec<Vec<String>> = rows_iter.collect();
    if rows.is_empty() {
        return Err(ImportError::Empty);
    }
    if rows.len() > IMPORT_MAX_ROWS {
        return Err(ImportError::TooLarge);
    }
    let mut accumulator = Accumulator::new(existing_keys, now_ms, rng);
    for row in &rows {
        if row.len() != header.len() {
            return Err(ImportError::Unsupported);
        }
        if columns.kind.is_some() {
            let kind = cell(row, columns.kind).trim();
            if !kind.eq_ignore_ascii_case("login") {
                accumulator.skip();
                continue;
            }
        }
        let favorite = cell(row, columns.favorite).trim();
        let favorite = favorite.eq_ignore_ascii_case("1")
            || favorite.eq_ignore_ascii_case("true")
            || favorite.eq_ignore_ascii_case("yes");
        let fields = CandidateFields {
            title: cell(row, columns.title),
            username: cell(row, columns.username),
            password: cell(row, columns.password),
            notes: cell(row, columns.notes),
            url: cell(row, columns.url),
            favorite,
            folder: cell(row, columns.folder),
            totp: cell(row, columns.totp),
        };
        accumulator.process(&fields);
    }
    Ok(accumulator.finish(rows.len()))
}

fn folder_map(root: &Map<String, Value>) -> HashMap<String, String> {
    let mut folders = HashMap::new();
    let Some(items) = root.get("folders").and_then(Value::as_array) else {
        return folders;
    };
    for item in items {
        let Some(object) = item.as_object() else {
            continue;
        };
        let (Some(id), Some(name)) = (
            object.get("id").and_then(Value::as_str),
            object.get("name").and_then(Value::as_str),
        ) else {
            continue;
        };
        folders.insert(id.to_string(), name.to_string());
    }
    folders
}

fn first_non_empty_uri(login: Option<&Map<String, Value>>) -> &str {
    let Some(uris) = login
        .and_then(|login| login.get("uris"))
        .and_then(Value::as_array)
    else {
        return "";
    };
    for entry in uris {
        let Some(uri) = entry
            .as_object()
            .and_then(|object| object.get("uri"))
            .and_then(Value::as_str)
        else {
            continue;
        };
        if !uri.trim().is_empty() {
            return uri;
        }
    }
    ""
}

fn parse_bitwarden_json(
    text: &str,
    existing_keys: &HashSet<(String, String)>,
    now_ms: u64,
    rng: &mut dyn RandomSource,
) -> Result<ParsedImport, ImportError> {
    let root: Value = serde_json::from_str(text).map_err(|_| ImportError::Unsupported)?;
    let object = root.as_object().ok_or(ImportError::Unsupported)?;
    if let Some(encrypted) = object.get("encrypted") {
        if encrypted.as_bool() != Some(false) {
            return Err(ImportError::Unsupported);
        }
    }
    if object.get("passwordProtected") == Some(&Value::Bool(true)) {
        return Err(ImportError::Unsupported);
    }
    let items = object
        .get("items")
        .and_then(Value::as_array)
        .ok_or(ImportError::Unsupported)?;
    if items.len() > IMPORT_MAX_ROWS {
        return Err(ImportError::TooLarge);
    }
    if items.is_empty() {
        return Err(ImportError::Empty);
    }
    let folders = folder_map(object);
    let mut accumulator = Accumulator::new(existing_keys, now_ms, rng);
    for item in items {
        let Some(item_object) = item.as_object() else {
            accumulator.skip();
            continue;
        };
        if item_object.get("type").and_then(Value::as_u64) != Some(1) {
            accumulator.skip();
            continue;
        }
        let name = item_object
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("");
        let notes = item_object
            .get("notes")
            .and_then(Value::as_str)
            .unwrap_or("");
        let favorite = item_object
            .get("favorite")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let login = item_object.get("login").and_then(Value::as_object);
        let username = login
            .and_then(|login| login.get("username"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let password = login
            .and_then(|login| login.get("password"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let totp = login
            .and_then(|login| login.get("totp"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let url = first_non_empty_uri(login);
        let folder = item_object
            .get("folderId")
            .and_then(Value::as_str)
            .and_then(|id| folders.get(id))
            .map(String::as_str)
            .unwrap_or("");
        let fields = CandidateFields {
            title: name,
            username,
            password,
            notes,
            url,
            favorite,
            folder,
            totp,
        };
        accumulator.process(&fields);
    }
    Ok(accumulator.finish(items.len()))
}

/// Mengurai berkas impor CSV atau JSON Bitwarden tanpa menyentuh vault.
pub fn parse_import(
    bytes: &[u8],
    existing_keys: &HashSet<(String, String)>,
    now_ms: u64,
    rng: &mut dyn RandomSource,
) -> Result<ParsedImport, ImportError> {
    if bytes.len() > IMPORT_MAX_BYTES {
        return Err(ImportError::TooLarge);
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    if bytes.iter().all(|byte| byte.is_ascii_whitespace()) {
        return Err(ImportError::Empty);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| ImportError::Unsupported)?;
    let trimmed = text.trim_start();
    if trimmed.is_empty() {
        return Err(ImportError::Empty);
    }
    if trimmed.starts_with('{') {
        parse_bitwarden_json(text, existing_keys, now_ms, rng)
    } else {
        parse_csv_import(text, existing_keys, now_ms, rng)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use serde_json::json;

    use super::{ImportError, ParsedImport, duplicate_key, parse_import};
    use crate::constants::{IMPORT_MAX_BYTES, IMPORT_MAX_ROWS};
    use crate::key::FakeRng;
    use crate::model::{Entry, EntryKind};

    const NOW: u64 = 1_700_000_000_000;
    const SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

    fn empty_keys() -> HashSet<(String, String)> {
        HashSet::new()
    }

    fn fake_rng() -> FakeRng {
        FakeRng::new(vec![0x5a; 16 * 64])
    }

    fn assert_invariant(parsed: &ParsedImport) {
        assert_eq!(
            parsed.total_rows,
            parsed.importable.len() + parsed.duplicates + parsed.skipped
        );
    }

    fn assert_fresh_login(entry: &Entry) {
        assert_eq!(entry.kind, EntryKind::Login);
        assert_eq!(entry.id.len(), 32);
        assert!(
            entry
                .id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
        assert_eq!(entry.created_at, Some(NOW));
        assert_eq!(entry.updated_at, Some(NOW));
        assert_eq!(entry.password_changed_at, Some(NOW));
        assert!(entry.password_history.is_empty());
        assert!(entry.card.is_none());
    }

    #[test]
    fn galat_impor_memiliki_kode_pesan_dan_display() {
        let cases = [
            (
                ImportError::Unsupported,
                "IMPORT_UNSUPPORTED",
                "Format berkas impor tidak didukung.",
            ),
            (
                ImportError::TooLarge,
                "IMPORT_TOO_LARGE",
                "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.",
            ),
            (
                ImportError::Empty,
                "IMPORT_EMPTY",
                "Berkas impor kosong.",
            ),
        ];
        for (err, code, message) in cases {
            assert_eq!(err.code(), code);
            assert_eq!(err.message(), message);
            assert_eq!(err.to_string(), message);
            assert_eq!(err.clone(), err);
            assert!(!format!("{err:?}").is_empty());
        }
    }

    #[test]
    fn duplicate_key_merapikan_judul_dan_nama_pengguna() {
        assert_eq!(
            duplicate_key("  Bank BCA ", "  Budi "),
            ("bank bca".to_string(), "budi".to_string())
        );
        assert_eq!(duplicate_key("BANK", "BUDI"), duplicate_key("bank", "budi"));
        assert_eq!(duplicate_key("", " "), (String::new(), String::new()));
    }

    #[test]
    fn csv_dengan_bom_membaca_alias_kutip_baris_baru_dan_folder() {
        let group = "GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ";
        let csv = format!(
            "\u{feff}  Name , Login_Username , Login_Password , Website , Note , Fav , Grouping , Login_TOTP , Type , Asing \r\n\
             \"Bank, Pusat\",budi,\"pa\"\"ss\",https://bank.contoh.id/masuk,\"baris1\nbaris2 \"\"kutip\"\"\",YES,  Kerja  ,{group}, LOGIN ,abaikan\r\n"
        );
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 1);
        assert_eq!(parsed.duplicates, 0);
        assert_eq!(parsed.skipped, 0);
        assert_eq!(parsed.totp_skipped, 0);
        assert_eq!(parsed.importable.len(), 1);
        let entry = &parsed.importable[0];
        assert_fresh_login(entry);
        assert_eq!(entry.title, "Bank, Pusat");
        assert_eq!(entry.username, "budi");
        assert_eq!(entry.password, "pa\"ss");
        assert_eq!(entry.url, "https://bank.contoh.id/masuk");
        assert_eq!(entry.notes, "baris1\nbaris2 \"kutip\"");
        assert!(entry.favorite);
        assert_eq!(entry.tags, vec!["Kerja".to_string()]);
        let totp = entry.totp.as_ref().unwrap();
        assert_eq!(totp.secret, SECRET);
        assert_eq!(totp.algorithm, "SHA1");
        assert_eq!(totp.digits, 6);
        assert_eq!(totp.period, 30);
    }

    #[test]
    fn csv_menerima_semua_alias_kolom_dan_mengabaikan_kolom_asing() {
        let csv = "Title,URL,Username,Password,Notes,Favorite,Folder,Totp,foo,bar\n\
                   Surel,https://surel.contoh.id,ani,rahasia,catatan,true,Pribadi,GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ,x,y\n";
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.importable.len(), 1);
        let a = &parsed.importable[0];
        assert_eq!(a.title, "Surel");
        assert_eq!(a.url, "https://surel.contoh.id");
        assert_eq!(a.username, "ani");
        assert_eq!(a.password, "rahasia");
        assert_eq!(a.notes, "catatan");
        assert!(a.favorite);
        assert_eq!(a.tags, vec!["Pribadi".to_string()]);
        assert_eq!(a.totp.as_ref().unwrap().secret, SECRET);

        let csv2 = "TITLE,LOGIN_URI,USERNAME,LOGIN_PASSWORD,EXTRA,FAVOURITE,GROUP,LOGIN_TOTP\n\
                    Kedua,https://kedua.contoh.id,budi,sandi,isi catatan,true,Keluarga,GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\n";
        // FAVOURITE bukan alias; catatan dan totp tetap terbaca, favorite false.
        let parsed2 = parse_import(csv2.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_eq!(parsed2.importable.len(), 1);
        let b = &parsed2.importable[0];
        assert_eq!(b.url, "https://kedua.contoh.id");
        assert_eq!(b.notes, "isi catatan");
        assert!(!b.favorite);
        assert_eq!(b.tags, vec!["Keluarga".to_string()]);
        assert!(b.totp.is_some());

        let csv3 = "title,url,username,password,extra,favorite,group,login_totp\n\
                    Ketiga,https://ketiga.contoh.id,citra,sandi3,catatan3,false,Teman,\n";
        let parsed3 = parse_import(csv3.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        let c = &parsed3.importable[0];
        assert_eq!(c.notes, "catatan3");
        assert_eq!(c.tags, vec!["Teman".to_string()]);
        assert!(c.totp.is_none());
    }

    #[test]
    fn csv_favorite_menerima_1_true_yes_dan_lainnya_false() {
        let csv = "title,password,favorite\n\
                   A,p,1\nB,p,true\nC,p,TRUE\nD,p,Yes\nE,p, yes \nF,p,0\nG,p,false\nH,p,no\nI,p,\nJ,p,2\n";
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.importable.len(), 10);
        let by_title: Vec<(&str, bool)> = parsed
            .importable
            .iter()
            .map(|e| (e.title.as_str(), e.favorite))
            .collect();
        assert_eq!(
            by_title,
            vec![
                ("A", true),
                ("B", true),
                ("C", true),
                ("D", true),
                ("E", true),
                ("F", false),
                ("G", false),
                ("H", false),
                ("I", false),
                ("J", false),
            ]
        );
    }

    #[test]
    fn csv_folder_valid_jadi_satu_tag_dan_yang_tidak_valid_diabaikan() {
        let long = "x".repeat(25);
        let max = "y".repeat(24);
        let emoji = "🏷".repeat(24);
        let csv = format!(
            "title,password,folder\n\
             A,satu,  Kerja  \n\
             B,dua,\n\
             C,tiga,   \n\
             D,empat,{long}\n\
             E,lima,{max}\n\
             F,enam,\"bad\u{0007}folder\"\n\
             G,tujuh,ok\tfolder\n\
             H,delapan,{emoji}\n"
        );
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.importable.len(), 8);
        let tags: Vec<Vec<String>> = parsed
            .importable
            .iter()
            .map(|e| e.tags.clone())
            .collect();
        assert_eq!(
            tags,
            vec![
                vec!["Kerja".to_string()],
                vec![],
                vec![],
                vec![],
                vec![max],
                vec![],
                vec![],
                vec![emoji],
            ]
        );
    }

    #[test]
    fn csv_totp_base32_dan_otpauth_dinormalkan() {
        let csv = format!(
            "title,password,totp\n\
             A,satu,{SECRET}\n\
             B,dua,otpauth://totp/Label?secret={SECRET}&algorithm=SHA256&digits=8\n\
             C,tiga,OTPAUTH://TOTP/x?secret=gezdgnbvgy3tqojqgezdgnbvgy3tqojq\n\
             D,empat,\"  gezd gnbv gy3t qojq gezd gnbv gy3t qojq  \"\n"
        );
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.importable.len(), 4);
        let a = parsed.importable[0].totp.as_ref().unwrap();
        assert_eq!(
            (a.secret.as_str(), a.algorithm.as_str(), a.digits, a.period),
            (SECRET, "SHA1", 6, 30)
        );
        let b = parsed.importable[1].totp.as_ref().unwrap();
        assert_eq!(
            (b.secret.as_str(), b.algorithm.as_str(), b.digits, b.period),
            (SECRET, "SHA256", 8, 30)
        );
        let c = parsed.importable[2].totp.as_ref().unwrap();
        assert_eq!(
            (c.secret.as_str(), c.algorithm.as_str(), c.digits, c.period),
            (SECRET, "SHA1", 6, 30)
        );
        let d = parsed.importable[3].totp.as_ref().unwrap();
        assert_eq!(d.secret, SECRET);
        assert_eq!(parsed.totp_skipped, 0);
    }

    #[test]
    fn csv_totp_tidak_valid_dibuang_dan_dihitung_hanya_untuk_entri_importable() {
        let existing: HashSet<(String, String)> =
            [duplicate_key("Dup", "u")].into_iter().collect();
        let csv = "title,username,password,totp\n\
                   A,u,satu,bukan-base32!\n\
                   B,u,dua,otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\n\
                   C,u,tiga,otpauth://totp/x?secret=pendek\n\
                   Dup,u,empat,bukan-base32!\n\
                   ,u,sandi,bukan-base32!\n\
                   Dup,u,lima,GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\n\
                   A,u,enam,bukan-base32!\n";
        let parsed = parse_import(csv.as_bytes(), &existing, NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 7);
        assert_eq!(parsed.importable.len(), 3);
        assert_eq!(parsed.duplicates, 3);
        assert_eq!(parsed.skipped, 1);
        assert_eq!(parsed.totp_skipped, 3);
        for entry in &parsed.importable {
            assert!(entry.totp.is_none());
        }
    }

    #[test]
    fn csv_kolom_type_hanya_memproses_login_lainnya_skipped() {
        let csv = "type,title,password\n\
                   login,A,p\n\
                   LOGIN,B,p\n\
                    Login ,C,p\n\
                   card,D,p\n\
                   note,E,p\n\
                   ,F,p\n\
                   login,,p\n\
                   login,G,\n";
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 8);
        assert_eq!(parsed.importable.len(), 3);
        assert_eq!(parsed.skipped, 5);
        assert_eq!(parsed.duplicates, 0);
        let titles: Vec<&str> = parsed
            .importable
            .iter()
            .map(|e| e.title.as_str())
            .collect();
        assert_eq!(titles, vec!["A", "B", "C"]);
    }

    #[test]
    fn csv_baris_tidak_valid_dilewati_tidak_dihitung_duplikat() {
        let existing: HashSet<(String, String)> =
            [duplicate_key("Lama", "u")].into_iter().collect();
        let csv = "title,username,password,notes,url\n\
                   Lama,u,sandi,,https://a.id\n\
                   ,kosong,sandi,,\n\
                   Kosong,,,,\n\
                   Judul,u,\"a\tb\",,\n\
                   Catatan,u,sandi,\"a\u{0007}b\",\n\
                   Url,u,sandi,,https://a\u{0007}b\n\
                   Judul,u,sandi,,https://ok.id\n";
        let parsed = parse_import(csv.as_bytes(), &existing, NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 7);
        assert_eq!(parsed.importable.len(), 1);
        assert_eq!(parsed.duplicates, 1);
        assert_eq!(parsed.skipped, 5);
        let entry = &parsed.importable[0];
        assert_eq!(entry.title, "Judul");
        assert_eq!(entry.url, "https://ok.id");
        assert_eq!(parsed.totp_skipped, 0);
    }

    #[test]
    fn csv_duplikat_dalam_berkas_kemunculan_valid_pertama_menang() {
        let csv = "title,username,password\n\
                   Bank,budi,pertama\n\
                    bank , BUDI ,kedua\n\
                   Lain,,sandi\n\
                   Lain, ,ketiga\n";
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 4);
        assert_eq!(parsed.importable.len(), 2);
        assert_eq!(parsed.duplicates, 2);
        assert_eq!(parsed.skipped, 0);
        assert_eq!(parsed.importable[0].title, "Bank");
        assert_eq!(parsed.importable[0].username, "budi");
        assert_eq!(parsed.importable[0].password, "pertama");
        assert_eq!(parsed.importable[1].title, "Lain");
        assert_eq!(parsed.importable[1].username, "");
        assert_eq!(parsed.importable[1].password, "sandi");
    }

    #[test]
    fn csv_baris_kosong_diabaikan_dan_crlf_dikenali() {
        let csv = "\r\n\r\ntitle,password\r\nA,p\r\n\r\n   \r\nB,q";
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 2);
        assert_eq!(parsed.importable.len(), 2);
        assert_eq!(parsed.importable[0].title, "A");
        assert_eq!(parsed.importable[1].title, "B");
    }

    #[test]
    fn csv_teks_dalam_kutip_mempertahankan_koma_baris_baru_dan_kutip_ganda() {
        let csv = "title,password,notes\n\
                   \"Judul, \"\"kutip\"\"\",p,\"baris1\r\nbaris2\"\n\
                   Kedua,q,\"baris1\nbaris2\"\n";
        let parsed = parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.importable.len(), 2);
        assert_eq!(parsed.importable[0].title, "Judul, \"kutip\"");
        assert_eq!(parsed.importable[0].notes, "baris1\nbaris2");
        assert_eq!(parsed.importable[1].notes, "baris1\nbaris2");
    }

    #[test]
    fn berkas_kosong_whitespace_bom_dan_tanpa_data_menghasilkan_empty() {
        let empties: &[&[u8]] = &[
            b"",
            b"   \r\n\t ",
            "\u{feff}".as_bytes(),
            "\u{feff}\r\n".as_bytes(),
            b"title,password\n",
            b"title,password\r\n\r\n  \r\n",
            br#"{"items":[]}"#,
            "{\"encrypted\":false,\"passwordProtected\":false,\"items\":[],\"folders\":[{\"id\":\"f\",\"name\":\"Kerja\"}]}".as_bytes(),
        ];
        for bytes in empties {
            assert_eq!(
                parse_import(bytes, &empty_keys(), NOW, &mut fake_rng()),
                Err(ImportError::Empty),
                "bytes {bytes:?} seharusnya Empty"
            );
        }
    }

    #[test]
    fn batas_ukuran_dan_jumlah_baris_menghasilkan_too_large() {
        let big = vec![b'a'; IMPORT_MAX_BYTES + 1];
        assert_eq!(
            parse_import(&big, &empty_keys(), NOW, &mut fake_rng()),
            Err(ImportError::TooLarge)
        );

        let mut csv = String::from("title,password\n");
        for i in 0..IMPORT_MAX_ROWS + 1 {
            csv.push_str(&format!("T{i},p\n"));
        }
        assert_eq!(
            parse_import(csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()),
            Err(ImportError::TooLarge)
        );

        let items = vec!["{\"type\":2}"; IMPORT_MAX_ROWS + 1].join(",");
        let json = format!("{{\"items\":[{items}]}}");
        assert_eq!(
            parse_import(json.as_bytes(), &empty_keys(), NOW, &mut fake_rng()),
            Err(ImportError::TooLarge)
        );
    }

    #[test]
    fn dua_ribu_baris_diterima_dan_dihitung_termasuk_yang_dilewati() {
        let mut csv = String::from("title,type,password\n");
        for _ in 0..IMPORT_MAX_ROWS {
            csv.push_str(",card,p\n");
        }
        let parsed = parse_import(&csv.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, IMPORT_MAX_ROWS);
        assert_eq!(parsed.skipped, IMPORT_MAX_ROWS);
        assert!(parsed.importable.is_empty());

        let items = vec!["{\"type\":2}"; IMPORT_MAX_ROWS].join(",");
        let json = format!("{{\"items\":[{items}]}}");
        let parsed = parse_import(json.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, IMPORT_MAX_ROWS);
        assert_eq!(parsed.skipped, IMPORT_MAX_ROWS);
        assert!(parsed.importable.is_empty());
    }

    #[test]
    fn csv_tidak_didukung_untuk_header_kutip_dan_kolom_bermasalah() {
        let cases: &[&[u8]] = &[
            b"title,username,notes\nA,b,c\n",
            b"title,name,password\nA,B,p\n",
            b"Title,TITLE,password\nA,B,p\n",
            b"password,password\np,q\n",
            b"password,login_password\np,q\n",
            b"title,url,website,password\nA,u,w,p\n",
            b"title,notes,note,extra,password\nA,1,2,3,p\n",
            b"title,totp,login_totp,password\nA,1,2,p\n",
            b"title,favorite,fav,password\nA,1,2,p\n",
            b"title,folder,grouping,group,password\nA,1,2,3,p\n",
            b"title,type,type,password\nA,login,login,p\n",
            b"title,password\n\"A,p\n",
            b"title,password\nA\"b,p\n",
            b"title,password\n\"A\"x,p\n",
            b"title,password\nA,p\rB,q\n",
            b"title,password\nA\n",
            b"title,password\nA,p,x\n",
            b"title,password\n\"\"a,p\n",
            b"title,password\nA,\"p\n",
            b"title,password\n\xc3\x28,p\n",
            b"\xff\xfe",
        ];
        for bytes in cases {
            assert_eq!(
                parse_import(bytes, &empty_keys(), NOW, &mut fake_rng()),
                Err(ImportError::Unsupported),
                "bytes {bytes:?} seharusnya Unsupported"
            );
        }
    }

    #[test]
    fn json_bitwarden_terenkripsi_atau_bukan_items_array_tidak_didukung() {
        let cases = [
            "{",
            "{\"items\":[}",
            "[]",
            "{\"encrypted\":true,\"items\":[]}",
            "{\"encrypted\":\"false\",\"items\":[]}",
            "{\"encrypted\":null,\"items\":[]}",
            "{\"passwordProtected\":true,\"items\":[]}",
            "{\"items\":{}}",
            "{\"items\":null}",
            "{\"folders\":[]}",
            "{\"encrypted\":false,\"passwordProtected\":false}",
        ];
        for text in cases {
            assert_eq!(
                parse_import(text.as_bytes(), &empty_keys(), NOW, &mut fake_rng()),
                Err(ImportError::Unsupported),
                "text {text:?} seharusnya Unsupported"
            );
        }
    }

    #[test]
    fn json_bitwarden_membaca_login_folder_uri_dan_totp() {
        let long_name = "x".repeat(25);
        let value = json!({
            "encrypted": false,
            "passwordProtected": false,
            "folders": [
                {"id": "f1", "name": "  Kerja  "},
                {"id": "f2", "name": long_name},
                {"id": "f3", "name": 123},
                "rusak",
                {"name": "tanpa-id"}
            ],
            "items": [
                {
                    "type": 1,
                    "name": "Bank",
                    "notes": "catatan",
                    "favorite": true,
                    "folderId": "f1",
                    "login": {
                        "username": "budi",
                        "password": "rahasia",
                        "totp": format!("otpauth://totp/Label?secret={SECRET}&algorithm=SHA256&digits=8"),
                        "uris": [{"uri": ""}, {"uri": 5}, {"uri": "https://bank.contoh.id/masuk"}]
                    },
                    "fields": [{"name": "abaikan", "value": "x"}],
                    "reprompt": 1
                },
                {
                    "type": 1,
                    "name": "Tanpa Folder",
                    "login": {"username": "ani", "password": "sandi", "uris": [{"uri": "https://ani.id"}]},
                    "folderId": "f2"
                },
                {
                    "type": 1,
                    "name": "Folder Asing",
                    "login": {"password": "sandi"},
                    "folderId": "tidak-ada"
                },
                {"type": 2, "name": "Kartu", "card": {}},
                {"type": 1, "name": "Tanpa Sandi", "login": {"username": "x"}},
                "bukan objek",
                null,
                {"name": "Tanpa Type", "login": {"password": "p"}},
                {"type": "1", "name": "Type String", "login": {"password": "p"}}
            ]
        });
        let text = value.to_string();
        let parsed = parse_import(text.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 9);
        assert_eq!(parsed.importable.len(), 3);
        assert_eq!(parsed.skipped, 6);
        assert_eq!(parsed.duplicates, 0);
        assert_eq!(parsed.totp_skipped, 0);

        let bank = &parsed.importable[0];
        assert_fresh_login(bank);
        assert_eq!(bank.title, "Bank");
        assert_eq!(bank.notes, "catatan");
        assert!(bank.favorite);
        assert_eq!(bank.tags, vec!["Kerja".to_string()]);
        assert_eq!(bank.username, "budi");
        assert_eq!(bank.password, "rahasia");
        assert_eq!(bank.url, "https://bank.contoh.id/masuk");
        let totp = bank.totp.as_ref().unwrap();
        assert_eq!(totp.secret, SECRET);
        assert_eq!(totp.algorithm, "SHA256");
        assert_eq!(totp.digits, 8);
        assert_eq!(totp.period, 30);

        let tanpa_folder = &parsed.importable[1];
        assert_eq!(tanpa_folder.title, "Tanpa Folder");
        assert_eq!(tanpa_folder.username, "ani");
        assert_eq!(tanpa_folder.password, "sandi");
        assert_eq!(tanpa_folder.url, "https://ani.id");
        assert_eq!(tanpa_folder.notes, "");
        assert!(!tanpa_folder.favorite);
        assert!(tanpa_folder.tags.is_empty());
        assert!(tanpa_folder.totp.is_none());

        let asing = &parsed.importable[2];
        assert_eq!(asing.title, "Folder Asing");
        assert_eq!(asing.password, "sandi");
        assert_eq!(asing.username, "");
        assert_eq!(asing.url, "");
        assert_eq!(asing.notes, "");
        assert!(!asing.favorite);
        assert!(asing.tags.is_empty());
    }

    #[test]
    fn json_bitwarden_field_hilang_default_dan_tipe_salah_diabaikan() {
        let text = r#"{
          "items": [
            {"type": 1, "name": "Minimal", "login": {"password": "p"}},
            {"type": 1, "name": "Aneh", "notes": 5, "favorite": "ya", "folderId": 7,
             "login": {"username": 9, "password": "p", "totp": 12, "uris": {"uri": "https://x.id"}}},
            {"type": 1, "name": "Uris", "login": {"password": "p", "uris": [null, {"uri": 1}, {"uri": "   "}, {"uri": "https://a.id"}, {"uri": "https://b.id"}]}},
            {"type": 1, "name": "Login Bukan Objek", "login": "x"},
            {"type": 1, "name": "Totp Base32", "login": {"password": "p", "totp": "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"}}
          ]
        }"#;
        let parsed = parse_import(text.as_bytes(), &empty_keys(), NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 5);
        assert_eq!(parsed.importable.len(), 4);
        assert_eq!(parsed.skipped, 1);
        assert_eq!(parsed.totp_skipped, 0);

        let minimal = &parsed.importable[0];
        assert_eq!(minimal.title, "Minimal");
        assert_eq!(minimal.username, "");
        assert_eq!(minimal.notes, "");
        assert_eq!(minimal.url, "");
        assert!(!minimal.favorite);
        assert!(minimal.tags.is_empty());
        assert!(minimal.totp.is_none());

        let aneh = &parsed.importable[1];
        assert_eq!(aneh.notes, "");
        assert!(!aneh.favorite);
        assert!(aneh.tags.is_empty());
        assert_eq!(aneh.username, "");
        assert_eq!(aneh.url, "");
        assert!(aneh.totp.is_none());

        let uris = &parsed.importable[2];
        assert_eq!(uris.url, "https://a.id");

        let totp = parsed.importable[3].totp.as_ref().unwrap();
        assert_eq!(totp.secret, SECRET);
        assert_eq!(totp.algorithm, "SHA1");
        assert_eq!(totp.digits, 6);
        assert_eq!(totp.period, 30);
    }

    #[test]
    fn json_totp_tidak_valid_dibuang_dan_tidak_dihitung_untuk_duplikat() {
        let existing: HashSet<(String, String)> =
            [duplicate_key("Dup", "")].into_iter().collect();
        let text = r#"{
          "items": [
            {"type": 1, "name": "A", "login": {"password": "p", "totp": "bukan!"}},
            {"type": 1, "name": "Dup", "login": {"password": "p", "totp": "bukan!"}},
            {"type": 1, "name": "A", "login": {"password": "q", "totp": "bukan!"}}
          ]
        }"#;
        let parsed = parse_import(text.as_bytes(), &existing, NOW, &mut fake_rng()).unwrap();
        assert_invariant(&parsed);
        assert_eq!(parsed.total_rows, 3);
        assert_eq!(parsed.importable.len(), 1);
        assert_eq!(parsed.duplicates, 2);
        assert_eq!(parsed.skipped, 0);
        assert_eq!(parsed.totp_skipped, 1);
        assert!(parsed.importable[0].totp.is_none());
        assert_eq!(parsed.importable[0].password, "p");
    }
}
