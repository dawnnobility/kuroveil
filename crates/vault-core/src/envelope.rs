use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

use crate::constants::{
    AAD_PAYLOAD, FORMAT_VERSION, KEY_LEN, LEGACY_SCHEMA_VERSION, MASTER_PASSWORD_MAX_CHARS,
    MASTER_PASSWORD_MIN_CHARS, NONCE_LEN, SALT_LEN, SCHEMA_VERSION, TAG_LEN,
};
use crate::crypto::{
    derive_kek, open_bytes, seal_bytes, unwrap_key, validate_kdf_cost, validate_kdf_params,
    wrap_key, KdfCost, KdfParams, Sealed,
};
use crate::error::VaultError;
use crate::key::{random_hex, Key, RandomSource};
use crate::model::Vault;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Envelope {
    pub format: u32,
    pub vault_id: String,
    pub kdf: KdfParams,
    pub key_wrap: Sealed,
    pub payload: Sealed,
}

fn validate_master_password(password: &str) -> Result<(), VaultError> {
    let count = password.chars().count();
    if !(MASTER_PASSWORD_MIN_CHARS..=MASTER_PASSWORD_MAX_CHARS).contains(&count)
        || !password.chars().any(|c| !c.is_whitespace())
    {
        return Err(VaultError::InvalidMasterPassword);
    }
    Ok(())
}

fn sealed_is_well_formed(sealed: &Sealed) -> bool {
    let Ok(nonce) = STANDARD.decode(&sealed.nonce) else {
        return false;
    };
    if nonce.len() != NONCE_LEN {
        return false;
    }
    let Ok(ciphertext) = STANDARD.decode(&sealed.ciphertext) else {
        return false;
    };
    ciphertext.len() >= TAG_LEN
}

fn seal_vault(
    dek: &Key,
    vault: &Vault,
    rng: &mut dyn RandomSource,
) -> Result<Sealed, VaultError> {
    let mut plaintext = serde_json::to_vec(vault).map_err(|_| VaultError::Internal)?;
    let result = seal_bytes(dek, AAD_PAYLOAD, &plaintext, rng);
    plaintext.zeroize();
    result
}

impl Envelope {
    pub fn create(
        master_password: &str,
        cost: KdfCost,
        rng: &mut dyn RandomSource,
    ) -> Result<(Envelope, Key), VaultError> {
        validate_master_password(master_password)?;
        validate_kdf_cost(cost)?;

        let mut salt = [0u8; SALT_LEN];
        rng.fill_bytes(&mut salt)?;
        let mut dek_bytes = [0u8; KEY_LEN];
        rng.fill_bytes(&mut dek_bytes)?;
        let dek = Key::from_bytes(dek_bytes);
        dek_bytes.zeroize();
        let vault_id = random_hex(16, rng)?;

        let kdf = KdfParams::new(cost, salt);
        let kek = derive_kek(master_password, &kdf)?;
        let key_wrap = wrap_key(&kek, &dek, rng)?;
        let payload = seal_vault(&dek, &Vault::empty(), rng)?;

        Ok((
            Envelope {
                format: FORMAT_VERSION,
                vault_id,
                kdf,
                key_wrap,
                payload,
            },
            dek,
        ))
    }

    pub fn unlock(&self, master_password: &str) -> Result<(Vault, Key), VaultError> {
        let (vault, dek, _) = self.unlock_detailed(master_password)?;
        Ok((vault, dek))
    }

    /// Seperti `unlock`, tetapi juga mengembalikan skema asli payload di disk.
    pub fn unlock_with_schema(
        &self,
        master_password: &str,
    ) -> Result<(Vault, Key, u32), VaultError> {
        validate_kdf_params(&self.kdf)?;
        let kek = derive_kek(master_password, &self.kdf)?;
        let dek = unwrap_key(&kek, &self.key_wrap)?;
        let (vault, schema) = self.open_payload_with_schema(&dek)?;
        Ok((vault, dek, schema))
    }

    /// Seperti `unlock`, tetapi juga memberi tahu apakah payload lama dimigrasikan.
    pub fn unlock_detailed(
        &self,
        master_password: &str,
    ) -> Result<(Vault, Key, bool), VaultError> {
        let (vault, dek, schema) = self.unlock_with_schema(master_password)?;
        Ok((vault, dek, schema != SCHEMA_VERSION))
    }

    pub fn unlock_with_dek(&self, dek: &Key) -> Result<Vault, VaultError> {
        let (vault, _) = self.unlock_with_dek_detailed(dek)?;
        Ok(vault)
    }

    /// Membuka payload memakai DEK yang sudah dipegang sesi, tanpa membongkar pembungkus kunci.
    pub fn open_payload_with_dek(&self, dek: &Key) -> Result<Vault, VaultError> {
        validate_kdf_params(&self.kdf)?;
        let (vault, _) = self.open_payload_with_schema(dek)?;
        Ok(vault)
    }

    pub fn unlock_with_dek_detailed(&self, dek: &Key) -> Result<(Vault, bool), VaultError> {
        validate_kdf_params(&self.kdf)?;
        let (vault, schema) = self.open_payload_with_schema(dek)?;
        Ok((vault, schema != SCHEMA_VERSION))
    }

    /// Mengganti pembungkus DEK dengan kata sandi induk baru tanpa menyentuh payload.
    pub fn rewrap_with_password(
        &self,
        dek: &Key,
        new_password: &str,
        cost: KdfCost,
        rng: &mut dyn RandomSource,
    ) -> Result<Envelope, VaultError> {
        validate_master_password(new_password)?;
        validate_kdf_cost(cost)?;
        let mut salt = [0u8; SALT_LEN];
        rng.fill_bytes(&mut salt)?;
        let kdf = KdfParams::new(cost, salt);
        let kek = derive_kek(new_password, &kdf)?;
        let key_wrap = wrap_key(&kek, dek, rng)?;
        Ok(Envelope {
            format: self.format,
            vault_id: self.vault_id.clone(),
            kdf,
            key_wrap,
            payload: self.payload.clone(),
        })
    }

    pub fn seal_payload(
        &self,
        dek: &Key,
        vault: &Vault,
        rng: &mut dyn RandomSource,
    ) -> Result<Envelope, VaultError> {
        let payload = seal_vault(dek, vault, rng)?;
        Ok(Envelope {
            format: self.format,
            vault_id: self.vault_id.clone(),
            kdf: self.kdf.clone(),
            key_wrap: self.key_wrap.clone(),
            payload,
        })
    }

    /// Menyegel ulang isi brankas dengan pembungkus kunci pilihan pemanggil, memakai DEK yang sama.
    pub fn reseal_payload(
        &self,
        vault: &Vault,
        dek: &Key,
        kdf: KdfParams,
        key_wrap: Sealed,
        rng: &mut dyn RandomSource,
    ) -> Result<Envelope, VaultError> {
        validate_kdf_params(&kdf)?;
        let payload = seal_vault(dek, vault, rng)?;
        Ok(Envelope {
            format: self.format,
            vault_id: self.vault_id.clone(),
            kdf,
            key_wrap,
            payload,
        })
    }

    pub fn from_json(json: &str) -> Option<Envelope> {
        let envelope: Envelope = serde_json::from_str(json).ok()?;
        if envelope.format != FORMAT_VERSION {
            return None;
        }
        let vault_id_ok = envelope.vault_id.len() == 32
            && envelope
                .vault_id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !vault_id_ok {
            return None;
        }
        if !sealed_is_well_formed(&envelope.key_wrap) || !sealed_is_well_formed(&envelope.payload)
        {
            return None;
        }
        Some(envelope)
    }

    pub fn to_json(&self) -> Result<String, VaultError> {
        serde_json::to_string(self).map_err(|_| VaultError::Internal)
    }

    fn open_payload_with_schema(&self, dek: &Key) -> Result<(Vault, u32), VaultError> {
        let mut plaintext = open_bytes(dek, AAD_PAYLOAD, &self.payload)?;
        let parsed = serde_json::from_slice::<Vault>(&plaintext);
        plaintext.zeroize();
        let mut vault = parsed.map_err(|_| VaultError::InvalidCredentials)?;
        let schema = vault.schema;
        if !(LEGACY_SCHEMA_VERSION..=SCHEMA_VERSION).contains(&schema) {
            return Err(VaultError::InvalidCredentials);
        }
        if schema == LEGACY_SCHEMA_VERSION || schema == 2 {
            for entry in &mut vault.entries {
                entry.kind = crate::model::EntryKind::Login;
                entry.tags.zeroize();
                entry.tags.clear();
                if let Some(mut card) = entry.card.take() {
                    card.zeroize();
                }
                entry.password_history.clear();
            }
        }
        let vault = vault.migrate().map_err(|_| VaultError::InvalidCredentials)?;
        vault.validate().map_err(|_| VaultError::InvalidCredentials)?;
        Ok((vault, schema))
    }
}

#[cfg(test)]
mod tests {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use serde_json::{json, Value};

    use super::Envelope;
    use crate::constants::{
        AAD_PAYLOAD, FORMAT_VERSION, KDF_CEIL_M_KIB, KDF_FLOOR_M_KIB, KDF_FLOOR_T, KDF_MAX_T,
        KEY_LEN, NONCE_LEN, SALT_LEN, SCHEMA_VERSION, TAG_LEN,
    };
    use crate::crypto::{seal_bytes, KdfCost, KdfParams};
    use crate::error::VaultError;
    use crate::key::{FakeRng, Key};
    use crate::model::{EntryInput, Tombstone, Vault};

    const MASTER: &str = "frasa induk yang benar";

    fn fast_cost() -> KdfCost {
        KdfCost {
            m_cost_kib: KDF_FLOOR_M_KIB,
            t_cost: KDF_FLOOR_T,
            p_cost: 1,
        }
    }

    fn zero_envelope() -> (Envelope, Key) {
        Envelope::create(MASTER, fast_cost(), &mut FakeRng::zeros()).unwrap()
    }

    fn entry_input(title: &str) -> EntryInput {
        EntryInput {
            id: None,
            kind: Default::default(),
            title: title.to_string(),
            username: "budi".to_string(),
            password: "rahasia-entri".to_string(),
            notes: "catatan".to_string(),
            url: String::new(),
            favorite: false,
            totp: Default::default(),
            tags: Vec::new(),
            card: None,
        }
    }

    fn json_of(env: &Envelope) -> Value {
        serde_json::from_str(&env.to_json().unwrap()).unwrap()
    }

    fn from_value(value: &Value) -> Option<Envelope> {
        Envelope::from_json(&serde_json::to_string(value).unwrap())
    }

    #[test]
    fn create_dan_unlock_roundtrip_vault_kosong() {
        let (env, dek) = zero_envelope();
        assert_eq!(env.format, FORMAT_VERSION);
        assert_eq!(env.vault_id.len(), 32);
        assert!(
            env.vault_id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
        assert_eq!(env.kdf, KdfParams::new(fast_cost(), [0u8; SALT_LEN]));

        for sealed in [&env.key_wrap, &env.payload] {
            assert_eq!(STANDARD.decode(&sealed.nonce).unwrap().len(), NONCE_LEN);
            assert!(STANDARD.decode(&sealed.ciphertext).unwrap().len() >= TAG_LEN);
        }
        assert_eq!(
            STANDARD.decode(&env.key_wrap.ciphertext).unwrap().len(),
            KEY_LEN + TAG_LEN
        );

        let (vault, unlocked_dek) = env.unlock(MASTER).unwrap();
        assert_eq!(vault, Vault::empty());
        assert_eq!(vault.schema, SCHEMA_VERSION);
        assert!(vault.entries.is_empty());
        assert_eq!(unlocked_dek.expose(), dek.expose());

        let by_dek = env.unlock_with_dek(&dek).unwrap();
        assert_eq!(by_dek, Vault::empty());
        assert_eq!(env.clone(), env);
    }

    #[test]
    fn create_mengambil_salt_dek_vault_id_dan_nonce_dari_rng() {
        let bytes: Vec<u8> = [
            vec![0x01; SALT_LEN],
            vec![0x02; KEY_LEN],
            vec![0x03; 16],
            vec![0x04; NONCE_LEN],
            vec![0x05; NONCE_LEN],
        ]
        .concat();
        let mut rng = FakeRng::new(bytes);
        let (env, _) = Envelope::create(MASTER, fast_cost(), &mut rng).unwrap();
        assert_eq!(env.kdf.salt, STANDARD.encode([0x01u8; SALT_LEN]));
        assert_eq!(env.vault_id, "03".repeat(16));
        assert_eq!(env.key_wrap.nonce, STANDARD.encode([0x04u8; NONCE_LEN]));
        assert_eq!(env.payload.nonce, STANDARD.encode([0x05u8; NONCE_LEN]));
        env.unlock(MASTER).unwrap();
    }

    #[test]
    fn unlock_dengan_kata_sandi_salah_mengembalikan_invalid_credentials() {
        let (env, _) = zero_envelope();
        assert!(matches!(
            env.unlock("frasa induk yang salah"),
            Err(VaultError::InvalidCredentials)
        ));
        assert!(matches!(
            env.unlock(""),
            Err(VaultError::InvalidCredentials)
        ));
    }

    #[test]
    fn payload_atau_key_wrap_diubah_satu_byte_mengembalikan_invalid_credentials() {
        let (env, dek) = zero_envelope();

        let mut ct = STANDARD.decode(&env.payload.ciphertext).unwrap();
        ct[0] ^= 0x01;
        let mut tampered = env.clone();
        tampered.payload.ciphertext = STANDARD.encode(&ct);
        assert!(matches!(
            tampered.unlock(MASTER),
            Err(VaultError::InvalidCredentials)
        ));
        assert_eq!(
            tampered.unlock_with_dek(&dek).unwrap_err(),
            VaultError::InvalidCredentials
        );

        let mut ct = STANDARD.decode(&env.payload.ciphertext).unwrap();
        let last = ct.len() - 1;
        ct[last] ^= 0x80;
        let mut tampered = env.clone();
        tampered.payload.ciphertext = STANDARD.encode(&ct);
        assert!(matches!(
            tampered.unlock(MASTER),
            Err(VaultError::InvalidCredentials)
        ));

        let mut ct = STANDARD.decode(&env.key_wrap.ciphertext).unwrap();
        ct[0] ^= 0x01;
        let mut tampered = env.clone();
        tampered.key_wrap.ciphertext = STANDARD.encode(&ct);
        assert!(matches!(
            tampered.unlock(MASTER),
            Err(VaultError::InvalidCredentials)
        ));
    }

    #[test]
    fn key_wrap_dan_payload_ditukar_mengembalikan_invalid_credentials() {
        let (env, dek) = zero_envelope();
        let swapped = Envelope {
            key_wrap: env.payload.clone(),
            payload: env.key_wrap.clone(),
            ..env.clone()
        };
        assert!(matches!(
            swapped.unlock(MASTER),
            Err(VaultError::InvalidCredentials)
        ));
        assert!(matches!(
            swapped.unlock_with_dek(&dek),
            Err(VaultError::InvalidCredentials)
        ));
    }

    #[test]
    fn seal_payload_mempertahankan_header_mengganti_payload_dan_unlock_melihat_entri_baru() {
        let (env, dek) = zero_envelope();
        let mut vault = Vault::empty();
        let meta = vault
            .upsert(entry_input("Bank"), 0, &mut FakeRng::new(vec![0x11u8; 16]))
            .unwrap();

        let mut seal_rng = FakeRng::new([0x22u8; NONCE_LEN]);
        let sealed = env.seal_payload(&dek, &vault, &mut seal_rng).unwrap();

        assert_ne!(sealed, env);
        assert_eq!(sealed.format, env.format);
        assert_eq!(sealed.vault_id, env.vault_id);
        assert_eq!(sealed.kdf, env.kdf);
        assert_eq!(sealed.key_wrap, env.key_wrap);
        assert_ne!(sealed.payload.nonce, env.payload.nonce);
        assert_ne!(sealed.payload.ciphertext, env.payload.ciphertext);
        assert_eq!(
            STANDARD.decode(&sealed.payload.nonce).unwrap(),
            [0x22u8; NONCE_LEN]
        );

        let (unlocked, unlocked_dek) = sealed.unlock(MASTER).unwrap();
        assert_eq!(unlocked, vault);
        assert_eq!(unlocked_dek.expose(), dek.expose());
        assert_eq!(unlocked.entry(&meta.id).unwrap().title, "Bank");
        assert_eq!(
            unlocked.entry(&meta.id).unwrap().password,
            "rahasia-entri"
        );

        assert_eq!(sealed.unlock_with_dek(&dek).unwrap(), vault);

        let (old_vault, _) = env.unlock(MASTER).unwrap();
        assert!(old_vault.entries.is_empty());
    }

    #[test]
    fn create_menolak_kata_sandi_induk_di_luar_aturan() {
        let too_short = "a".repeat(11);
        let only_spaces = " ".repeat(12);
        let only_tabs = "\t".repeat(12);
        let too_long = "a".repeat(1025);
        let spaces_long = " ".repeat(1024);
        let empty = String::new();
        for bad in [too_short, only_spaces, only_tabs, too_long, spaces_long, empty] {
            assert!(
                matches!(
                    Envelope::create(&bad, fast_cost(), &mut FakeRng::zeros()),
                    Err(VaultError::InvalidMasterPassword)
                ),
                "seharusnya ditolak: panjang {}",
                bad.chars().count()
            );
        }
    }

    #[test]
    fn create_menerima_kata_sandi_induk_12_dan_1024_karakter() {
        let min = "kata sandi 1";
        assert_eq!(min.chars().count(), 12);
        let (env_min, _) = Envelope::create(min, fast_cost(), &mut FakeRng::zeros()).unwrap();
        env_min.unlock(min).unwrap();

        let max = "a".repeat(1024);
        assert_eq!(max.chars().count(), 1024);
        let (env_max, _) = Envelope::create(&max, fast_cost(), &mut FakeRng::zeros()).unwrap();
        env_max.unlock(&max).unwrap();

        let multibyte = "é".repeat(12);
        assert_eq!(multibyte.chars().count(), 12);
        let (env_multibyte, _) =
            Envelope::create(&multibyte, fast_cost(), &mut FakeRng::zeros()).unwrap();
        env_multibyte.unlock(&multibyte).unwrap();
    }

    #[test]
    fn create_menolak_biaya_kdf_di_luar_batas() {
        let costs = [
            KdfCost {
                m_cost_kib: KDF_FLOOR_M_KIB - 1,
                t_cost: KDF_FLOOR_T,
                p_cost: 1,
            },
            KdfCost {
                m_cost_kib: KDF_FLOOR_M_KIB,
                t_cost: KDF_FLOOR_T - 1,
                p_cost: 1,
            },
            KdfCost {
                m_cost_kib: KDF_FLOOR_M_KIB,
                t_cost: KDF_FLOOR_T,
                p_cost: 2,
            },
            KdfCost {
                m_cost_kib: KDF_CEIL_M_KIB + 1,
                t_cost: KDF_FLOOR_T,
                p_cost: 1,
            },
            KdfCost {
                m_cost_kib: KDF_FLOOR_M_KIB,
                t_cost: KDF_MAX_T + 1,
                p_cost: 1,
            },
        ];
        for cost in costs {
            assert!(
                matches!(
                    Envelope::create(MASTER, cost, &mut FakeRng::zeros()),
                    Err(VaultError::UnsupportedKdf)
                ),
                "biaya {cost:?} seharusnya ditolak"
            );
        }
    }

    #[test]
    fn unlock_dan_unlock_with_dek_menolak_header_kdf_tidak_didukung() {
        let (env, dek) = zero_envelope();

        let mut by_cost = env.clone();
        by_cost.kdf.m_cost_kib = 19_455;
        assert_eq!(by_cost.kdf.m_cost_kib, KDF_FLOOR_M_KIB - 1);
        assert!(matches!(
            by_cost.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));
        assert!(matches!(
            by_cost.unlock("apa saja"),
            Err(VaultError::UnsupportedKdf)
        ));
        assert_eq!(
            by_cost.unlock_with_dek(&dek).unwrap_err(),
            VaultError::UnsupportedKdf
        );

        let mut by_algorithm = env.clone();
        by_algorithm.kdf.algorithm = "scrypt".to_string();
        assert!(matches!(
            by_algorithm.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));
        assert_eq!(
            by_algorithm.unlock_with_dek(&dek).unwrap_err(),
            VaultError::UnsupportedKdf
        );

        let mut by_salt = env.clone();
        by_salt.kdf.salt = STANDARD.encode([0u8; SALT_LEN - 1]);
        assert!(matches!(
            by_salt.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));
        assert_eq!(
            by_salt.unlock_with_dek(&dek).unwrap_err(),
            VaultError::UnsupportedKdf
        );

        let mut by_t = env.clone();
        by_t.kdf.t_cost = KDF_FLOOR_T - 1;
        assert!(matches!(
            by_t.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));

        let mut by_p = env.clone();
        by_p.kdf.p_cost = 2;
        assert!(matches!(
            by_p.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));
    }

    #[test]
    fn to_json_dan_from_json_roundtrip_dengan_nama_field_camel_case() {
        let (env, _) = zero_envelope();
        let json = env.to_json().unwrap();
        let value: Value = serde_json::from_str(&json).unwrap();

        let mut keys: Vec<&str> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(keys, ["format", "kdf", "keyWrap", "payload", "vaultId"]);
        assert_eq!(value["format"], json!(FORMAT_VERSION));
        assert!(value.get("vault_id").is_none());
        assert!(value.get("key_wrap").is_none());

        let kdf = value["kdf"].as_object().unwrap();
        for key in ["algorithm", "mCostKib", "tCost", "pCost", "salt"] {
            assert!(kdf.contains_key(key), "kdf tidak memuat {key}");
        }
        assert_eq!(kdf.len(), 5);
        assert_eq!(kdf["mCostKib"], json!(KDF_FLOOR_M_KIB));
        assert_eq!(kdf["tCost"], json!(KDF_FLOOR_T));
        assert_eq!(kdf["pCost"], json!(1));
        assert!(value["keyWrap"].get("nonce").is_some());
        assert!(value["keyWrap"].get("ciphertext").is_some());
        assert!(value["payload"].get("nonce").is_some());
        assert!(value["payload"].get("ciphertext").is_some());

        let parsed = Envelope::from_json(&json).expect("JSON hasil to_json harus dimuat");
        assert_eq!(parsed, env);
    }

    #[test]
    fn from_json_menolak_json_rusak_dan_field_asing() {
        assert!(Envelope::from_json("").is_none());
        assert!(Envelope::from_json("{").is_none());
        assert!(Envelope::from_json("[]").is_none());
        assert!(Envelope::from_json("null").is_none());
        assert!(Envelope::from_json(r#"{"format":1}"#).is_none());

        let (env, _) = zero_envelope();
        let base = json_of(&env);

        let mut extra = base.clone();
        extra["asing"] = json!(true);
        assert!(from_value(&extra).is_none());

        let mut extra_kdf = base.clone();
        extra_kdf["kdf"]["asing"] = json!(1);
        assert!(from_value(&extra_kdf).is_none());

        let mut extra_sealed = base.clone();
        extra_sealed["keyWrap"]["asing"] = json!("x");
        assert!(from_value(&extra_sealed).is_none());

        let mut missing = base.clone();
        missing.as_object_mut().unwrap().remove("payload");
        assert!(from_value(&missing).is_none());

        let mut wrong_type = base.clone();
        wrong_type["format"] = json!("1");
        assert!(from_value(&wrong_type).is_none());

        let mut snake = base.clone();
        let obj = snake.as_object_mut().unwrap();
        let id = obj.remove("vaultId").unwrap();
        obj.insert("vault_id".to_string(), id);
        assert!(from_value(&snake).is_none());
    }

    #[test]
    fn from_json_menolak_format_selain_satu() {
        let (env, _) = zero_envelope();
        for format in [0u32, 2, 99] {
            let mut value = json_of(&env);
            value["format"] = json!(format);
            assert!(
                from_value(&value).is_none(),
                "format {format} seharusnya ditolak"
            );
        }
    }

    #[test]
    fn from_json_menolak_vault_id_bukan_32_hex_huruf_kecil() {
        let (env, _) = zero_envelope();
        let bad_ids = [
            "0123456789ABCDEF0123456789abcdef".to_string(),
            "0123456789abcdef0123456789abcde".to_string(),
            "0123456789abcdef0123456789abcdef0".to_string(),
            "g123456789abcdef0123456789abcdef".to_string(),
            "é".repeat(16),
            String::new(),
        ];
        for bad in bad_ids {
            let mut value = json_of(&env);
            value["vaultId"] = json!(bad);
            assert!(
                from_value(&value).is_none(),
                "vaultId {bad:?} seharusnya ditolak"
            );
        }

        let mut good = json_of(&env);
        good["vaultId"] = json!("0123456789abcdef0123456789abcdef");
        assert_eq!(
            from_value(&good).unwrap().vault_id,
            "0123456789abcdef0123456789abcdef"
        );
    }

    #[test]
    fn from_json_menolak_nonce_dan_ciphertext_tidak_valid() {
        let (env, _) = zero_envelope();
        let base = json_of(&env);

        let bad_nonces = [
            STANDARD.encode([0u8; NONCE_LEN - 1]),
            STANDARD.encode([0u8; NONCE_LEN + 1]),
            "bukan base64!!".to_string(),
            String::new(),
        ];
        for bad in bad_nonces {
            let mut v = base.clone();
            v["payload"]["nonce"] = json!(bad);
            assert!(
                from_value(&v).is_none(),
                "nonce payload {bad:?} seharusnya ditolak"
            );

            let mut v = base.clone();
            v["keyWrap"]["nonce"] = json!(bad);
            assert!(
                from_value(&v).is_none(),
                "nonce keyWrap {bad:?} seharusnya ditolak"
            );
        }

        let bad_ciphertexts = [
            STANDARD.encode([0u8; TAG_LEN - 1]),
            String::new(),
            "bukan base64!!".to_string(),
        ];
        for bad in bad_ciphertexts {
            let mut v = base.clone();
            v["payload"]["ciphertext"] = json!(bad);
            assert!(
                from_value(&v).is_none(),
                "ciphertext payload {bad:?} seharusnya ditolak"
            );

            let mut v = base.clone();
            v["keyWrap"]["ciphertext"] = json!(bad);
            assert!(
                from_value(&v).is_none(),
                "ciphertext keyWrap {bad:?} seharusnya ditolak"
            );
        }

        let mut minimal = base.clone();
        minimal["payload"]["nonce"] = json!(STANDARD.encode([0u8; NONCE_LEN]));
        minimal["keyWrap"]["nonce"] = json!(STANDARD.encode([0u8; NONCE_LEN]));
        minimal["payload"]["ciphertext"] = json!(STANDARD.encode([0u8; TAG_LEN]));
        minimal["keyWrap"]["ciphertext"] = json!(STANDARD.encode([0u8; TAG_LEN]));
        assert!(from_value(&minimal).is_some());
    }

    #[test]
    fn from_json_memuat_header_kdf_asing_lalu_unlock_menolak() {
        let (env, dek) = zero_envelope();
        let base = json_of(&env);

        let mut cost = base.clone();
        cost["kdf"]["mCostKib"] = json!(19_455);
        let loaded = from_value(&cost).expect("mCostKib 19 455 harus tetap dimuat");
        assert_eq!(loaded.kdf.m_cost_kib, 19_455);
        assert!(matches!(
            loaded.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));
        assert_eq!(
            loaded.unlock_with_dek(&dek).unwrap_err(),
            VaultError::UnsupportedKdf
        );

        let mut salt = base.clone();
        salt["kdf"]["salt"] = json!(STANDARD.encode([0u8; SALT_LEN - 1]));
        let loaded = from_value(&salt).expect("salt 15 byte harus tetap dimuat");
        assert_eq!(STANDARD.decode(&loaded.kdf.salt).unwrap().len(), SALT_LEN - 1);
        assert!(matches!(
            loaded.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));
        assert_eq!(
            loaded.unlock_with_dek(&dek).unwrap_err(),
            VaultError::UnsupportedKdf
        );

        let mut algorithm = base.clone();
        algorithm["kdf"]["algorithm"] = json!("scrypt");
        let loaded = from_value(&algorithm).expect("algorithm asing harus tetap dimuat bentuknya");
        assert!(matches!(
            loaded.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));

        let mut bad_salt_b64 = base.clone();
        bad_salt_b64["kdf"]["salt"] = json!("bukan base64!!");
        let loaded = from_value(&bad_salt_b64).expect("salt berupa string dimuat");
        assert!(matches!(
            loaded.unlock(MASTER),
            Err(VaultError::UnsupportedKdf)
        ));
        assert_eq!(
            loaded.unlock_with_dek(&dek).unwrap_err(),
            VaultError::UnsupportedKdf
        );
    }

    #[test]
    fn payload_bukan_json_skema_salah_atau_field_asing_mengembalikan_invalid_credentials() {
        let (base, dek) = zero_envelope();
        let cases: [&[u8]; 5] = [
            b"bukan json",
            br#"{"schema":5,"entries":[]}"#,
            br#"{"schema":0,"entries":[]}"#,
            br#"{"schema":1,"entries":[],"asing":true}"#,
            br#"{"schema":1,"entries":[{"id":"a","title":"T","username":"u","password":"p","notes":"","hasNotes":false}]}"#,
        ];
        for plaintext in cases {
            let sealed =
                seal_bytes(&dek, AAD_PAYLOAD, plaintext, &mut FakeRng::new([0x5au8; NONCE_LEN]))
                    .unwrap();
            let env = Envelope {
                payload: sealed,
                ..base.clone()
            };
            assert_eq!(
                env.unlock_with_dek(&dek).unwrap_err(),
                VaultError::InvalidCredentials,
                "payload {:?} seharusnya ditolak",
                String::from_utf8_lossy(plaintext)
            );
        }

        let schema_bad = {
            let sealed = seal_bytes(
                &dek,
                AAD_PAYLOAD,
                br#"{"schema":5,"entries":[]}"#,
                &mut FakeRng::new([0x5au8; NONCE_LEN]),
            )
            .unwrap();
            Envelope {
                payload: sealed,
                ..base.clone()
            }
        };
        assert!(matches!(
            schema_bad.unlock(MASTER),
            Err(VaultError::InvalidCredentials)
        ));

        let json_bad = {
            let sealed = seal_bytes(
                &dek,
                AAD_PAYLOAD,
                b"bukan json",
                &mut FakeRng::new([0x5au8; NONCE_LEN]),
            )
            .unwrap();
            Envelope {
                payload: sealed,
                ..base.clone()
            }
        };
        assert!(matches!(
            json_bad.unlock(MASTER),
            Err(VaultError::InvalidCredentials)
        ));

        let valid = {
            let sealed = seal_bytes(
                &dek,
                AAD_PAYLOAD,
                br#"{"schema":1,"entries":[]}"#,
                &mut FakeRng::new([0x5au8; NONCE_LEN]),
            )
            .unwrap();
            Envelope {
                payload: sealed,
                ..base.clone()
            }
        };
        assert_eq!(valid.unlock_with_dek(&dek).unwrap(), Vault::empty());
        assert_eq!(valid.unlock(MASTER).unwrap().0, Vault::empty());

        let (_, _, migrated) = valid.unlock_detailed(MASTER).unwrap();
        assert!(migrated);
        let (_, _, not_migrated) = zero_envelope().0.unlock_detailed(MASTER).unwrap();
        assert!(!not_migrated);

        let wrong_dek = Key::from_bytes([0x99u8; KEY_LEN]);
        assert_eq!(
            valid.unlock_with_dek(&wrong_dek).unwrap_err(),
            VaultError::InvalidCredentials
        );
        assert!(matches!(
            valid.unlock("frasa induk yang salah"),
            Err(VaultError::InvalidCredentials)
        ));
    }

    fn envelope_with_payload(plaintext: &[u8]) -> (Envelope, Key) {
        let (base, dek) = zero_envelope();
        let sealed = seal_bytes(
            &dek,
            AAD_PAYLOAD,
            plaintext,
            &mut FakeRng::new([0x5au8; NONCE_LEN]),
        )
        .unwrap();
        (
            Envelope {
                payload: sealed,
                ..base
            },
            dek,
        )
    }

    #[test]
    fn skema_satu_sampai_tiga_dimigrasi_dan_skema_asing_ditolak() {
        let legacy_one = br#"{
            "schema": 1,
            "entries": [{
                "id": "a", "title": "Bank Lama", "username": "budi",
                "password": "rahasia-lama", "notes": "catatan",
                "url": "https://bank.contoh.id", "favorite": true,
                "createdAt": 10, "updatedAt": 20, "passwordChangedAt": 10
            }]
        }"#;
        let (env_one, dek_one) = envelope_with_payload(legacy_one);
        let (vault_one, key_one, schema_one) = env_one.unlock_with_schema(MASTER).unwrap();
        assert_eq!(schema_one, 1);
        assert_eq!(key_one.expose(), dek_one.expose());
        assert_eq!(vault_one.schema, 4);
        assert!(vault_one.tombstones.is_empty());
        assert!(vault_one.sync.is_none());
        assert_eq!(vault_one.entries.len(), 1);
        let entry = &vault_one.entries[0];
        assert_eq!(entry.id, "a");
        assert_eq!(entry.title, "Bank Lama");
        assert_eq!(entry.password, "rahasia-lama");
        assert_eq!(entry.kind, crate::model::EntryKind::Login);
        assert!(entry.tags.is_empty());
        assert!(entry.card.is_none());
        assert!(entry.password_history.is_empty());
        assert_eq!(entry.password_changed_at, Some(10));

        let legacy_two = br#"{
            "schema": 2,
            "entries": [{
                "id": "b", "title": "Lama Dua", "username": "sari",
                "password": "rahasia-dua", "notes": "",
                "kind": "card", "tags": ["kerja"],
                "card": {"holder":"Sari","number":"4111111111111111","expiry":"01/30","securityCode":"123"},
                "passwordHistory": [{"password":"lama","replacedAt":5}]
            }],
            "settings": {"idleLockMs": 60000, "backgroundGraceMs": 30000}
        }"#;
        let (env_two, dek_two) = envelope_with_payload(legacy_two);
        let (vault_two, key_two, schema_two) = env_two.unlock_with_schema(MASTER).unwrap();
        assert_eq!(schema_two, 2);
        assert_eq!(key_two.expose(), dek_two.expose());
        assert_eq!(vault_two.schema, 4);
        assert_eq!(vault_two.settings.idle_lock_ms, 60_000);
        let entry_two = &vault_two.entries[0];
        assert_eq!(entry_two.kind, crate::model::EntryKind::Login);
        assert!(entry_two.tags.is_empty());
        assert!(entry_two.card.is_none());
        assert!(entry_two.password_history.is_empty());
        assert_eq!(entry_two.username, "sari");
        assert_eq!(entry_two.password, "rahasia-dua");

        let (_, _, migrated_one) = env_one.unlock_detailed(MASTER).unwrap();
        assert!(migrated_one);
        let (_, _, migrated_two) = env_two.unlock_detailed(MASTER).unwrap();
        assert!(migrated_two);

        let modern = br#"{
            "schema": 3,
            "entries": [{
                "id": "c", "kind": "card", "title": "Kartu",
                "username": "", "password": "", "notes": "pin atm",
                "url": "", "favorite": false,
                "card": {"holder":"Budi","number":"4111111111111111","expiry":"01/30","securityCode":"123"}
            }]
        }"#;
        let (env_three, _) = envelope_with_payload(modern);
        let (vault_three, _, schema_three) = env_three.unlock_with_schema(MASTER).unwrap();
        assert_eq!(schema_three, 3);
        assert_eq!(vault_three.schema, 4);
        assert!(vault_three.tombstones.is_empty());
        assert!(vault_three.sync.is_none());
        let card_entry = &vault_three.entries[0];
        assert_eq!(card_entry.kind, crate::model::EntryKind::Card);
        assert_eq!(card_entry.card.as_ref().unwrap().holder, "Budi");
        let (_, _, migrated_three) = env_three.unlock_detailed(MASTER).unwrap();
        assert!(migrated_three);

        let current = br#"{
            "schema": 4,
            "entries": [],
            "tombstones": [{"id": "a", "deletedAt": 1500}],
            "sync": {
                "roomId": "0123456789abcdef0123456789abcdef",
                "key": "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
            }
        }"#;
        let (env_four, dek_four) = envelope_with_payload(current);
        let (vault_four, key_four, schema_four) = env_four.unlock_with_schema(MASTER).unwrap();
        assert_eq!(schema_four, 4);
        assert_eq!(key_four.expose(), dek_four.expose());
        assert_eq!(vault_four.schema, 4);
        assert_eq!(
            vault_four.tombstones,
            vec![Tombstone {
                id: "a".to_string(),
                deleted_at: 1_500,
            }]
        );
        let sync = vault_four.sync.as_ref().unwrap();
        assert_eq!(sync.room_id, "0123456789abcdef0123456789abcdef");
        assert_eq!(
            sync.key.as_str(),
            "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
        );
        assert!(sync.pending_key.is_none());
        let (_, _, migrated_four) = env_four.unlock_detailed(MASTER).unwrap();
        assert!(!migrated_four);

        let roundtrip = env_four.seal_payload(
            &dek_four,
            &vault_four,
            &mut FakeRng::new([0x5au8; NONCE_LEN]),
        )
        .unwrap();
        assert_eq!(roundtrip.unlock_with_dek(&dek_four).unwrap(), vault_four);

        for bad in [
            br#"{"schema":4,"entries":[],"tombstones":[{"id":"","deletedAt":1}]}"#.as_slice(),
            br#"{"schema":4,"entries":[],"tombstones":[{"id":"a","deletedAt":0}]}"#.as_slice(),
            br#"{"schema":4,"entries":[],"sync":{"roomId":"pendek","key":"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"}}"#.as_slice(),
            br#"{"schema":4,"entries":[],"sync":{"roomId":"0123456789abcdef0123456789abcdef","key":"AAAA"}}"#.as_slice(),
        ] {
            let (env_bad, dek_bad) = envelope_with_payload(bad);
            assert_eq!(
                env_bad.unlock_with_dek(&dek_bad).unwrap_err(),
                VaultError::InvalidCredentials
            );
        }

        for bad in [0u32, 5, 99] {
            let payload = format!(r#"{{"schema":{bad},"entries":[]}}"#);
            let (env_bad, _) = envelope_with_payload(payload.as_bytes());
            assert!(matches!(
                env_bad.unlock_with_schema(MASTER),
                Err(VaultError::InvalidCredentials)
            ));
            assert!(matches!(
                env_bad.unlock(MASTER),
                Err(VaultError::InvalidCredentials)
            ));
        }
    }
}
