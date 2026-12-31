use std::fmt;

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use thiserror::Error;
use zeroize::{Zeroize, Zeroizing};

use crate::constants::{
    CONNECT_CODE_PREFIX, ROOM_ID_HEX_LEN, SYNC_AUTH_DOMAIN, SYNC_KEY_LEN,
};
use crate::crypto::{KdfParams, Sealed};
use crate::model::SyncConfig;

pub type KeyWrap = Sealed;

#[derive(Clone, PartialEq, Eq)]
pub struct ConnectCode {
    pub room_id: String,
    pub key: Zeroizing<String>,
}

impl fmt::Debug for ConnectCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConnectCode")
            .field("room_id", &self.room_id)
            .field("key", &"<disamarkan>")
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum SyncError {
    #[error("Kode Penghubung tidak valid.")]
    CodeInvalid,
    #[error("Kunci Sinkronisasi tidak valid.")]
    KeyInvalid,
}

fn valid_room_id(room_id: &str) -> bool {
    room_id.len() == ROOM_ID_HEX_LEN
        && room_id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn decode_sync_key(key: &str) -> Option<[u8; SYNC_KEY_LEN]> {
    if key.is_empty() || key.contains('=') {
        return None;
    }
    let mut decoded = URL_SAFE_NO_PAD.decode(key).ok()?;
    let result = if decoded.len() == SYNC_KEY_LEN && URL_SAFE_NO_PAD.encode(&decoded) == key {
        let mut bytes = [0u8; SYNC_KEY_LEN];
        bytes.copy_from_slice(&decoded);
        Some(bytes)
    } else {
        None
    };
    decoded.zeroize();
    result
}

pub fn parse_connect_code(raw: &str) -> Result<ConnectCode, SyncError> {
    let trimmed = raw.trim();
    let mut parts = trimmed.split('.');
    let (Some(prefix), Some(room_id), Some(key), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(SyncError::CodeInvalid);
    };
    if prefix != CONNECT_CODE_PREFIX || !valid_room_id(room_id) {
        return Err(SyncError::CodeInvalid);
    }
    match decode_sync_key(key) {
        Some(mut bytes) => bytes.zeroize(),
        None => return Err(SyncError::CodeInvalid),
    }
    Ok(ConnectCode {
        room_id: room_id.to_string(),
        key: Zeroizing::new(key.to_string()),
    })
}

pub fn format_connect_code(code: &ConnectCode) -> Zeroizing<String> {
    Zeroizing::new(format!(
        "{CONNECT_CODE_PREFIX}.{}.{}",
        code.room_id,
        code.key.as_str()
    ))
}

pub fn auth_key(key_b64url: &str, room_id: &str) -> Result<Zeroizing<String>, SyncError> {
    let mut key_bytes = decode_sync_key(key_b64url).ok_or(SyncError::KeyInvalid)?;
    let mut mac = Hmac::<Sha256>::new_from_slice(&key_bytes).map_err(|_| SyncError::KeyInvalid)?;
    mac.update(SYNC_AUTH_DOMAIN.as_bytes());
    mac.update(room_id.as_bytes());
    let mut tag = [0u8; 32];
    tag.copy_from_slice(&mac.finalize().into_bytes());
    let encoded = URL_SAFE_NO_PAD.encode(tag);
    tag.zeroize();
    key_bytes.zeroize();
    Ok(Zeroizing::new(encoded))
}

pub fn auth_hash(auth_key_b64url: &str) -> String {
    let digest = Sha256::digest(auth_key_b64url.as_bytes());
    hex::encode(digest)
}

pub fn wrap_hash(kdf: &KdfParams, key_wrap: &KeyWrap) -> String {
    let value = serde_json::json!({ "kdf": kdf, "keyWrap": key_wrap });
    let canonical = crate::merge::canonical_json(&value);
    let digest = Sha256::digest(canonical.as_bytes());
    hex::encode(digest)
}

pub fn validate_sync_config(config: &SyncConfig) -> Result<(), SyncError> {
    if !valid_room_id(&config.room_id) {
        return Err(SyncError::CodeInvalid);
    }
    let mut key_bytes = decode_sync_key(config.key.as_str()).ok_or(SyncError::KeyInvalid)?;
    key_bytes.zeroize();
    if let Some(pending) = &config.pending_key {
        let mut pending_bytes =
            decode_sync_key(pending.as_str()).ok_or(SyncError::KeyInvalid)?;
        pending_bytes.zeroize();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
    use zeroize::Zeroizing;

    use super::{
        ConnectCode, SyncError, auth_hash, auth_key, format_connect_code, parse_connect_code,
        validate_sync_config, wrap_hash,
    };
    use crate::constants::{ROOM_ID_HEX_LEN, SYNC_KEY_LEN};
    use crate::crypto::{KdfCost, KdfParams, Sealed};
    use crate::model::SyncConfig;

    const ROOM: &str = "0123456789abcdef0123456789abcdef";
    const KEY: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    const PENDING: &str = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE";
    const AUTH_KEY: &str = "-vlWJzeZm5z8sKy7BnXMvxopoELVkSFGUkRiqOYGRfA";
    const AUTH_HASH: &str = "adfd5f05051aa46b8a2a8d70f35c7bc0b5ecd4a4b817bb9c20ebbf96e36fa9e2";
    const AUTH_HASH_OF_DECODED_KEY: &str =
        "1a6748b294ab0643cc30d9638a616396954b0703d031943805a70bab8efd311d";

    #[test]
    fn kode_penghubung_valid_dibersihkan_dari_spasi_dan_baris_baru() {
        let raw = format!("  KV1.{ROOM}.{KEY}\n");
        let code = parse_connect_code(&raw).unwrap();
        assert_eq!(code.room_id, ROOM);
        assert_eq!(code.key.as_str(), KEY);
        assert_eq!(ROOM.len(), ROOM_ID_HEX_LEN);
        assert_eq!(URL_SAFE_NO_PAD.decode(KEY).unwrap().len(), SYNC_KEY_LEN);

        let formatted = format_connect_code(&code);
        assert_eq!(formatted.as_str(), format!("KV1.{ROOM}.{KEY}"));

        let printed = format!("{code:?}");
        assert!(!printed.contains(KEY));

        let roundtrip = parse_connect_code(&formatted).unwrap();
        assert_eq!(roundtrip.room_id, code.room_id);
        assert_eq!(roundtrip.key.as_str(), code.key.as_str());
    }

    #[test]
    fn kode_penghubung_salah_ditolak_sebelum_jaringan() {
        let bad = [
            format!("KV2.{ROOM}.{KEY}"),
            format!("kv1.{ROOM}.{KEY}"),
            format!("KV1.{}.{KEY}", &ROOM[..31]),
            format!("KV1.{ROOM}0.{KEY}"),
            format!("KV1.{}.{KEY}", ROOM.to_uppercase()),
            format!("KV1.{ROOM}.AAAA"),
            format!("KV1.{ROOM}.{KEY}="),
            format!("KV1.{ROOM}"),
            format!("KV1.{ROOM}.{KEY}.ekstra"),
            format!(".{ROOM}.{KEY}"),
        ];
        for raw in bad {
            assert_eq!(
                parse_connect_code(&raw).unwrap_err(),
                SyncError::CodeInvalid,
                "seharusnya ditolak: {raw}"
            );
        }
    }

    #[test]
    fn auth_key_dan_auth_hash_mengikuti_vektor_tetap() {
        let key = auth_key(KEY, ROOM).unwrap();
        assert_eq!(key.as_str(), AUTH_KEY);
        assert_eq!(auth_hash(&key), AUTH_HASH);
        assert_ne!(auth_hash(&key), AUTH_HASH_OF_DECODED_KEY);

        for bad in ["AAAA", "QQ==", "x", ""] {
            assert_eq!(auth_key(bad, ROOM).unwrap_err(), SyncError::KeyInvalid);
        }
    }

    #[test]
    fn wrap_hash_stabil_terhadap_urutan_field_dan_berubah_bila_kdf_berubah() {
        let kdf_a: KdfParams = serde_json::from_str(
            r#"{"algorithm":"argon2id","mCostKib":65536,"tCost":3,"pCost":1,"salt":"AAAAAAAAAAAAAAAAAAAAAA=="}"#,
        )
        .unwrap();
        let kdf_b: KdfParams = serde_json::from_str(
            r#"{"salt":"AAAAAAAAAAAAAAAAAAAAAA==","pCost":1,"tCost":3,"mCostKib":65536,"algorithm":"argon2id"}"#,
        )
        .unwrap();
        assert_eq!(kdf_a, kdf_b);
        let wrap_a: Sealed = serde_json::from_str(
            r#"{"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"AAAAAAAAAAAAAAAAAAAAAA=="}"#,
        )
        .unwrap();
        let wrap_b: Sealed = serde_json::from_str(
            r#"{"ciphertext":"AAAAAAAAAAAAAAAAAAAAAA==","nonce":"AAAAAAAAAAAAAAAA"}"#,
        )
        .unwrap();
        assert_eq!(wrap_a, wrap_b);

        let hash_a = wrap_hash(&kdf_a, &wrap_a);
        assert_eq!(hash_a.len(), 64);
        assert!(
            hash_a
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
        assert_eq!(hash_a, wrap_hash(&kdf_b, &wrap_b));

        let mut other_kdf = kdf_a.clone();
        other_kdf.salt = KdfParams::new(
            KdfCost {
                m_cost_kib: kdf_a.m_cost_kib,
                t_cost: kdf_a.t_cost,
                p_cost: kdf_a.p_cost,
            },
            [9u8; 16],
        )
        .salt;
        assert_ne!(hash_a, wrap_hash(&other_kdf, &wrap_a));

        let mut other_wrap = wrap_a.clone();
        other_wrap.ciphertext = "AAAAAAAAAAAAAAAAAAAAAAAB".to_string();
        assert_ne!(hash_a, wrap_hash(&kdf_a, &other_wrap));
    }

    #[test]
    fn validasi_sync_config_menolak_room_id_dan_kunci_salah() {
        let config = |room: &str, key: &str, pending: Option<&str>| SyncConfig {
            room_id: room.to_string(),
            key: Zeroizing::new(key.to_string()),
            pending_key: pending.map(|value| Zeroizing::new(value.to_string())),
        };
        assert!(validate_sync_config(&config(ROOM, KEY, None)).is_ok());
        assert!(validate_sync_config(&config(ROOM, KEY, Some(PENDING))).is_ok());

        assert!(validate_sync_config(&config(&ROOM[..31], KEY, None)).is_err());
        assert!(validate_sync_config(&config(&ROOM.to_uppercase(), KEY, None)).is_err());
        assert!(validate_sync_config(&config(ROOM, "AAAA", None)).is_err());
        assert!(validate_sync_config(&config(ROOM, &format!("{KEY}="), None)).is_err());
        assert!(validate_sync_config(&config(ROOM, KEY, Some("AAAA"))).is_err());
    }

    #[test]
    fn connect_code_bisa_disusun_lalu_diformat_ulang() {
        let code = ConnectCode {
            room_id: ROOM.to_string(),
            key: Zeroizing::new(KEY.to_string()),
        };
        let formatted = format_connect_code(&code);
        let back = parse_connect_code(&formatted).unwrap();
        assert_eq!(back, code);
    }
}
