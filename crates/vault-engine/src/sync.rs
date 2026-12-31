use std::collections::BTreeMap;
use std::fmt;

use serde::ser::SerializeMap;
use serde::{Deserialize, Serialize, Serializer};
use vault_core::constants::SYNC_KEY_LEN;
use vault_core::envelope::Envelope;
use vault_core::key::RandomSource;
use vault_core::sync::wrap_hash;
use zeroize::{Zeroize, Zeroizing};

use crate::error::CommandError;

pub const SYNC_MAX_ATTEMPTS: u8 = 3;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncMeta {
    pub revision: Option<u64>,
    pub dirty: bool,
    pub last_synced_at: Option<u64>,
    pub base_wrap_hash: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum SyncHttpMethod {
    Get,
    Put,
    Post,
    Delete,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncHttpRequest {
    pub method: SyncHttpMethod,
    pub path: String,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
}

impl fmt::Debug for SyncHttpRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let headers: BTreeMap<&str, &str> = self
            .headers
            .iter()
            .map(|(name, value)| {
                let shown = if name.eq_ignore_ascii_case("authorization") {
                    "<disamarkan>"
                } else {
                    value.as_str()
                };
                (name.as_str(), shown)
            })
            .collect();
        f.debug_struct("SyncHttpRequest")
            .field("method", &self.method)
            .field("path", &self.path)
            .field("headers", &headers)
            .field("body", &self.body)
            .finish()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WrapChoice {
    Local,
    Cloud,
}

#[derive(Clone, PartialEq, Eq)]
pub enum SyncReply {
    Http {
        status: u16,
        body: Option<String>,
    },
    WrapChoice(WrapChoice),
    Password(String),
}

impl fmt::Debug for SyncReply {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Http { status, body } => f
                .debug_struct("Http")
                .field("status", status)
                .field("body", body)
                .finish(),
            Self::WrapChoice(choice) => f.debug_tuple("WrapChoice").field(choice).finish(),
            Self::Password(_) => f
                .debug_tuple("Password")
                .field(&"<disamarkan>")
                .finish(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SyncAction {
    Http(SyncHttpRequest),
    Write {
        tx_id: u64,
        envelope_json: String,
        sync_meta: Option<SyncMeta>,
    },
    AskWrapChoice {
        local_wrap_hash: String,
        cloud_wrap_hash: String,
    },
    AskPassword,
    Done { changed: bool },
}

impl Serialize for SyncAction {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Http(request) => {
                let mut map = serializer.serialize_map(Some(2))?;
                map.serialize_entry("type", "http")?;
                map.serialize_entry("request", request)?;
                map.end()
            }
            Self::Write {
                tx_id,
                envelope_json,
                sync_meta,
            } => {
                let mut map = serializer.serialize_map(Some(4))?;
                map.serialize_entry("type", "write")?;
                map.serialize_entry("txId", tx_id)?;
                map.serialize_entry("envelopeJson", envelope_json)?;
                map.serialize_entry("syncMeta", sync_meta)?;
                map.end()
            }
            Self::AskWrapChoice {
                local_wrap_hash,
                cloud_wrap_hash,
            } => {
                let mut map = serializer.serialize_map(Some(3))?;
                map.serialize_entry("type", "askWrapChoice")?;
                map.serialize_entry("localWrapHash", local_wrap_hash)?;
                map.serialize_entry("cloudWrapHash", cloud_wrap_hash)?;
                map.end()
            }
            Self::AskPassword => {
                let mut map = serializer.serialize_map(Some(1))?;
                map.serialize_entry("type", "askPassword")?;
                map.end()
            }
            Self::Done { changed } => {
                let mut map = serializer.serialize_map(Some(2))?;
                map.serialize_entry("type", "done")?;
                map.serialize_entry("changed", changed)?;
                map.end()
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub active: bool,
    pub revision: Option<u64>,
    pub dirty: bool,
    pub last_synced_at: Option<u64>,
    pub pending_key: bool,
    pub needs_wrap_choice: bool,
}

pub(crate) fn wrap_hash_of(envelope: &Envelope) -> String {
    wrap_hash(&envelope.kdf, &envelope.key_wrap)
}

pub(crate) fn effective_meta(meta: Option<&SyncMeta>) -> SyncMeta {
    meta.cloned().unwrap_or(SyncMeta {
        revision: None,
        dirty: true,
        last_synced_at: None,
        base_wrap_hash: None,
    })
}

pub(crate) fn status_error(status: u16) -> CommandError {
    match status {
        0 => CommandError::sync_offline(),
        401 => CommandError::sync_unauthorized(),
        _ => CommandError::sync_rejected(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CloudEnvelopeBody {
    pub(crate) revision: u64,
    pub(crate) envelope: String,
}

#[derive(Deserialize)]
pub(crate) struct RevisionBody {
    pub(crate) revision: u64,
}

pub(crate) fn parse_cloud_envelope(
    body: Option<&str>,
) -> Result<CloudEnvelopeBody, CommandError> {
    let body = body.ok_or_else(CommandError::sync_rejected)?;
    let parsed: CloudEnvelopeBody =
        serde_json::from_str(body).map_err(|_| CommandError::sync_rejected())?;
    if parsed.revision == 0 {
        return Err(CommandError::sync_rejected());
    }
    Ok(parsed)
}

pub(crate) fn parse_revision(body: Option<&str>) -> Result<u64, CommandError> {
    let body = body.ok_or_else(CommandError::sync_rejected)?;
    let parsed: RevisionBody =
        serde_json::from_str(body).map_err(|_| CommandError::sync_rejected())?;
    if parsed.revision == 0 {
        return Err(CommandError::sync_rejected());
    }
    Ok(parsed.revision)
}

fn vault_path(room_id: &str) -> String {
    format!("/api/v1/vault/{room_id}")
}

fn auth_headers(auth_key: &str) -> BTreeMap<String, String> {
    let mut headers = BTreeMap::new();
    headers.insert(
        "Authorization".to_string(),
        format!("Bearer {auth_key}"),
    );
    headers
}

fn revision_header(revision: u64) -> String {
    format!("\"{revision}\"")
}

pub(crate) fn get_request(
    room_id: &str,
    auth_key: &str,
    if_none_match: Option<u64>,
) -> SyncHttpRequest {
    let mut headers = auth_headers(auth_key);
    if let Some(revision) = if_none_match {
        headers.insert("If-None-Match".to_string(), revision_header(revision));
    }
    SyncHttpRequest {
        method: SyncHttpMethod::Get,
        path: vault_path(room_id),
        headers,
        body: None,
    }
}

pub(crate) fn put_request(
    room_id: &str,
    auth_key: &str,
    envelope_json: &str,
    expected_revision: Option<u64>,
) -> SyncHttpRequest {
    let mut headers = auth_headers(auth_key);
    headers.insert("Content-Type".to_string(), "application/json".to_string());
    match expected_revision {
        Some(revision) => {
            headers.insert("If-Match".to_string(), revision_header(revision));
        }
        None => {
            headers.insert("If-None-Match".to_string(), "*".to_string());
        }
    }
    SyncHttpRequest {
        method: SyncHttpMethod::Put,
        path: vault_path(room_id),
        headers,
        body: Some(envelope_json.to_string()),
    }
}

pub(crate) fn rotate_key_request(
    room_id: &str,
    auth_key: &str,
    new_auth_hash: &str,
) -> SyncHttpRequest {
    let mut headers = auth_headers(auth_key);
    headers.insert("Content-Type".to_string(), "application/json".to_string());
    SyncHttpRequest {
        method: SyncHttpMethod::Post,
        path: format!("/api/v1/vault/{room_id}/rotate-key"),
        headers,
        body: Some(
            serde_json::json!({ "newAuthHash": new_auth_hash }).to_string(),
        ),
    }
}

pub(crate) fn delete_request(
    room_id: &str,
    auth_key: &str,
    revision: u64,
) -> SyncHttpRequest {
    let mut headers = auth_headers(auth_key);
    headers.insert("If-Match".to_string(), revision_header(revision));
    SyncHttpRequest {
        method: SyncHttpMethod::Delete,
        path: vault_path(room_id),
        headers,
        body: None,
    }
}

pub(crate) fn generate_sync_key(
    rng: &mut dyn RandomSource,
) -> Result<Zeroizing<String>, CommandError> {
    let mut bytes = [0u8; SYNC_KEY_LEN];
    rng.fill_bytes(&mut bytes).map_err(CommandError::from_vault)?;
    let encoded = base64url_no_pad(&bytes);
    bytes.zeroize();
    Ok(Zeroizing::new(encoded))
}

fn base64url_no_pad(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity((bytes.len() * 4).div_ceil(3));
    let mut chunks = bytes.chunks_exact(3);
    for chunk in &mut chunks {
        let value =
            ((chunk[0] as u32) << 16) | ((chunk[1] as u32) << 8) | (chunk[2] as u32);
        out.push(ALPHABET[((value >> 18) & 63) as usize] as char);
        out.push(ALPHABET[((value >> 12) & 63) as usize] as char);
        out.push(ALPHABET[((value >> 6) & 63) as usize] as char);
        out.push(ALPHABET[(value & 63) as usize] as char);
    }
    match chunks.remainder() {
        [first] => {
            let value = (*first as u32) << 16;
            out.push(ALPHABET[((value >> 18) & 63) as usize] as char);
            out.push(ALPHABET[((value >> 12) & 63) as usize] as char);
        }
        [first, second] => {
            let value = ((*first as u32) << 16) | ((*second as u32) << 8);
            out.push(ALPHABET[((value >> 18) & 63) as usize] as char);
            out.push(ALPHABET[((value >> 12) & 63) as usize] as char);
            out.push(ALPHABET[((value >> 6) & 63) as usize] as char);
        }
        _ => {}
    }
    out
}
