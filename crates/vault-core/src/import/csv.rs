use std::collections::HashSet;

use crate::constants::IMPORT_MAX_ROWS;
use crate::key::RandomSource;

use super::ImportError;
use super::ParsedImport;
use super::pipeline::{Accumulator, CandidateFields};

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

fn cell(row: &[String], index: Option<usize>) -> &str {
    index.map_or("", |index| row[index].as_str())
}

pub(super) fn parse_csv_import(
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
