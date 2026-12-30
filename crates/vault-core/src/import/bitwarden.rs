use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value};

use crate::constants::IMPORT_MAX_ROWS;
use crate::key::RandomSource;

use super::ImportError;
use super::ParsedImport;
use super::pipeline::{Accumulator, CandidateFields};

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

pub(super) fn parse_bitwarden_json(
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
