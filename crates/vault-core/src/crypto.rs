use aes_gcm::aead::{Aead, Nonce, Payload};
use aes_gcm::{Aes256Gcm, KeyInit};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

use crate::constants::{
    AAD_KEY_WRAP, KDF_ALGORITHM, KDF_CEIL_M_KIB, KDF_FLOOR_M_KIB, KDF_FLOOR_T, KDF_MAX_T, KEY_LEN,
    NONCE_LEN, SALT_LEN,
};
use crate::error::VaultError;
use crate::key::{Key, RandomSource};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KdfCost {
    pub m_cost_kib: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KdfParams {
    pub algorithm: String,
    pub m_cost_kib: u32,
    pub t_cost: u32,
    pub p_cost: u32,
    pub salt: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Sealed {
    pub nonce: String,
    pub ciphertext: String,
}

impl KdfParams {
    pub fn new(cost: KdfCost, salt: [u8; SALT_LEN]) -> Self {
        Self {
            algorithm: KDF_ALGORITHM.to_string(),
            m_cost_kib: cost.m_cost_kib,
            t_cost: cost.t_cost,
            p_cost: cost.p_cost,
            salt: STANDARD.encode(salt),
        }
    }
}

pub fn validate_kdf_cost(cost: KdfCost) -> Result<(), VaultError> {
    if !(KDF_FLOOR_M_KIB..=KDF_CEIL_M_KIB).contains(&cost.m_cost_kib)
        || !(KDF_FLOOR_T..=KDF_MAX_T).contains(&cost.t_cost)
        || cost.p_cost != 1
    {
        return Err(VaultError::UnsupportedKdf);
    }
    Ok(())
}

pub fn validate_kdf_params(params: &KdfParams) -> Result<(), VaultError> {
    if params.algorithm != KDF_ALGORITHM {
        return Err(VaultError::UnsupportedKdf);
    }
    validate_kdf_cost(KdfCost {
        m_cost_kib: params.m_cost_kib,
        t_cost: params.t_cost,
        p_cost: params.p_cost,
    })?;
    let salt = STANDARD
        .decode(&params.salt)
        .map_err(|_| VaultError::UnsupportedKdf)?;
    if salt.len() != SALT_LEN {
        return Err(VaultError::UnsupportedKdf);
    }
    Ok(())
}

pub fn derive_kek(password: &str, params: &KdfParams) -> Result<Key, VaultError> {
    validate_kdf_params(params)?;
    let salt = STANDARD
        .decode(&params.salt)
        .map_err(|_| VaultError::UnsupportedKdf)?;
    let argon_params = Params::new(
        params.m_cost_kib,
        params.t_cost,
        params.p_cost,
        Some(KEY_LEN),
    )
    .map_err(|_| VaultError::UnsupportedKdf)?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params);
    let mut output = [0u8; KEY_LEN];
    argon
        .hash_password_into(password.as_bytes(), &salt, &mut output)
        .map_err(|_| VaultError::Internal)?;
    let key = Key::from_bytes(output);
    output.zeroize();
    Ok(key)
}

pub fn wrap_key(
    kek: &Key,
    dek: &Key,
    rng: &mut dyn RandomSource,
) -> Result<Sealed, VaultError> {
    seal_bytes(kek, AAD_KEY_WRAP, dek.expose(), rng)
}

pub fn unwrap_key(kek: &Key, sealed: &Sealed) -> Result<Key, VaultError> {
    let mut plaintext = open_bytes(kek, AAD_KEY_WRAP, sealed)?;
    if plaintext.len() != KEY_LEN {
        plaintext.zeroize();
        return Err(VaultError::InvalidCredentials);
    }
    let mut bytes = [0u8; KEY_LEN];
    bytes.copy_from_slice(&plaintext);
    plaintext.zeroize();
    let key = Key::from_bytes(bytes);
    bytes.zeroize();
    Ok(key)
}

pub fn seal_bytes(
    key: &Key,
    aad: &[u8],
    plaintext: &[u8],
    rng: &mut dyn RandomSource,
) -> Result<Sealed, VaultError> {
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rng.fill_bytes(&mut nonce_bytes)?;
    let cipher = Aes256Gcm::new_from_slice(key.expose()).map_err(|_| VaultError::Internal)?;
    let nonce = Nonce::<Aes256Gcm>::from(nonce_bytes);
    let ciphertext = cipher
        .encrypt(&nonce, Payload { msg: plaintext, aad })
        .map_err(|_| VaultError::Internal)?;
    Ok(Sealed {
        nonce: STANDARD.encode(nonce_bytes),
        ciphertext: STANDARD.encode(ciphertext),
    })
}

pub fn open_bytes(key: &Key, aad: &[u8], sealed: &Sealed) -> Result<Vec<u8>, VaultError> {
    let nonce_bytes = STANDARD
        .decode(&sealed.nonce)
        .map_err(|_| VaultError::InvalidCredentials)?;
    let nonce_array: [u8; NONCE_LEN] = nonce_bytes
        .as_slice()
        .try_into()
        .map_err(|_| VaultError::InvalidCredentials)?;
    let ciphertext = STANDARD
        .decode(&sealed.ciphertext)
        .map_err(|_| VaultError::InvalidCredentials)?;
    let cipher = Aes256Gcm::new_from_slice(key.expose()).map_err(|_| VaultError::Internal)?;
    let nonce = Nonce::<Aes256Gcm>::from(nonce_array);
    cipher
        .decrypt(
            &nonce,
            Payload {
                msg: &ciphertext,
                aad,
            },
        )
        .map_err(|_| VaultError::InvalidCredentials)
}

#[cfg(test)]
mod tests {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    use super::{
        KdfCost, KdfParams, Sealed, derive_kek, open_bytes, seal_bytes, unwrap_key,
        validate_kdf_cost, validate_kdf_params, wrap_key,
    };
    use crate::constants::{
        AAD_KEY_WRAP, AAD_PAYLOAD, KDF_ALGORITHM, KDF_CEIL_M_KIB, KDF_DEFAULT_M_KIB,
        KDF_DEFAULT_P, KDF_DEFAULT_T, KDF_FLOOR_M_KIB, KDF_FLOOR_T, KDF_MAX_T, KEY_LEN, NONCE_LEN,
        SALT_LEN, TAG_LEN,
    };
    use crate::error::VaultError;
    use crate::key::{FakeRng, Key, OsRandom};

    const SALT_A: [u8; SALT_LEN] = [1u8; SALT_LEN];
    const SALT_B: [u8; SALT_LEN] = [2u8; SALT_LEN];

    fn cost(m_cost_kib: u32, t_cost: u32, p_cost: u32) -> KdfCost {
        KdfCost {
            m_cost_kib,
            t_cost,
            p_cost,
        }
    }

    fn params(cost: KdfCost, salt: [u8; SALT_LEN]) -> KdfParams {
        KdfParams::new(cost, salt)
    }

    #[test]
    fn kdf_params_new_mengisi_algorithm_dan_salt_base64() {
        let p = params(cost(KDF_DEFAULT_M_KIB, KDF_DEFAULT_T, KDF_DEFAULT_P), SALT_A);
        assert_eq!(p.algorithm, KDF_ALGORITHM);
        assert_eq!(p.m_cost_kib, KDF_DEFAULT_M_KIB);
        assert_eq!(p.t_cost, KDF_DEFAULT_T);
        assert_eq!(p.p_cost, KDF_DEFAULT_P);
        assert_eq!(p.salt, STANDARD.encode(SALT_A));
        assert_eq!(validate_kdf_params(&p), Ok(()));
    }

    #[test]
    fn validate_kdf_params_menerima_tepat_di_lantai_dan_plafon() {
        let floor = params(cost(KDF_FLOOR_M_KIB, KDF_FLOOR_T, 1), SALT_A);
        let ceiling = params(cost(KDF_CEIL_M_KIB, KDF_MAX_T, 1), SALT_B);
        assert_eq!(validate_kdf_params(&floor), Ok(()));
        assert_eq!(validate_kdf_params(&ceiling), Ok(()));
        assert_eq!(validate_kdf_cost(cost(KDF_FLOOR_M_KIB, KDF_FLOOR_T, 1)), Ok(()));
        assert_eq!(validate_kdf_cost(cost(KDF_CEIL_M_KIB, KDF_MAX_T, 1)), Ok(()));
    }

    #[test]
    fn validate_kdf_params_menolak_nilai_di_luar_batas() {
        let base = params(cost(KDF_DEFAULT_M_KIB, KDF_DEFAULT_T, KDF_DEFAULT_P), SALT_A);
        assert_eq!(validate_kdf_params(&base), Ok(()));

        let mut p = base.clone();
        p.m_cost_kib = KDF_FLOOR_M_KIB - 1;
        assert_eq!(validate_kdf_params(&p), Err(VaultError::UnsupportedKdf));

        let mut p = base.clone();
        p.m_cost_kib = KDF_CEIL_M_KIB + 1;
        assert_eq!(validate_kdf_params(&p), Err(VaultError::UnsupportedKdf));

        let mut p = base.clone();
        p.t_cost = KDF_FLOOR_T - 1;
        assert_eq!(validate_kdf_params(&p), Err(VaultError::UnsupportedKdf));

        let mut p = base.clone();
        p.t_cost = KDF_MAX_T + 1;
        assert_eq!(validate_kdf_params(&p), Err(VaultError::UnsupportedKdf));

        let mut p = base.clone();
        p.p_cost = 2;
        assert_eq!(validate_kdf_params(&p), Err(VaultError::UnsupportedKdf));

        let mut p = base.clone();
        p.algorithm = "scrypt".to_string();
        assert_eq!(validate_kdf_params(&p), Err(VaultError::UnsupportedKdf));

        let mut p = base.clone();
        p.salt = STANDARD.encode([0u8; SALT_LEN - 1]);
        assert_eq!(validate_kdf_params(&p), Err(VaultError::UnsupportedKdf));

        let mut p = base;
        p.salt = "bukan base64!!".to_string();
        assert_eq!(validate_kdf_params(&p), Err(VaultError::UnsupportedKdf));
    }

    #[test]
    fn validate_kdf_cost_menolak_nilai_di_luar_batas() {
        assert_eq!(
            validate_kdf_cost(cost(KDF_FLOOR_M_KIB - 1, KDF_FLOOR_T, 1)),
            Err(VaultError::UnsupportedKdf)
        );
        assert_eq!(
            validate_kdf_cost(cost(KDF_CEIL_M_KIB + 1, KDF_DEFAULT_T, 1)),
            Err(VaultError::UnsupportedKdf)
        );
        assert_eq!(
            validate_kdf_cost(cost(KDF_DEFAULT_M_KIB, KDF_FLOOR_T - 1, 1)),
            Err(VaultError::UnsupportedKdf)
        );
        assert_eq!(
            validate_kdf_cost(cost(KDF_DEFAULT_M_KIB, KDF_MAX_T + 1, 1)),
            Err(VaultError::UnsupportedKdf)
        );
        assert_eq!(
            validate_kdf_cost(cost(KDF_DEFAULT_M_KIB, KDF_DEFAULT_T, 2)),
            Err(VaultError::UnsupportedKdf)
        );
    }

    #[test]
    fn derive_kek_deterministik_dan_beda_untuk_salt_atau_sandi_beda() {
        let c = cost(KDF_FLOOR_M_KIB, KDF_FLOOR_T, 1);
        let a = params(c, SALT_A);
        let b = params(c, SALT_B);

        let k1 = derive_kek("frasa sandi induk uji", &a).unwrap();
        let k2 = derive_kek("frasa sandi induk uji", &a).unwrap();
        assert_eq!(k1.expose(), k2.expose());
        assert_eq!(k1.expose().len(), KEY_LEN);
        assert_ne!(k1.expose(), &[0u8; KEY_LEN]);

        let k3 = derive_kek("frasa sandi induk uji", &b).unwrap();
        assert_ne!(k1.expose(), k3.expose());

        let k4 = derive_kek("frasa sandi induk lain", &a).unwrap();
        assert_ne!(k1.expose(), k4.expose());
    }

    #[test]
    fn derive_kek_menolak_parameter_tidak_didukung() {
        let mut p = params(cost(KDF_DEFAULT_M_KIB, KDF_DEFAULT_T, KDF_DEFAULT_P), SALT_A);
        p.m_cost_kib = 1024;
        assert!(matches!(
            derive_kek("frasa sandi induk uji", &p),
            Err(VaultError::UnsupportedKdf)
        ));
    }

    #[test]
    fn wrap_key_unwrap_key_roundtrip() {
        let kek = Key::from_bytes([9u8; KEY_LEN]);
        let dek = Key::from_bytes([4u8; KEY_LEN]);
        let mut rng = FakeRng::from_u32s(&[0x0102_0304, 0x0506_0708, 0x090a_0b0c]);
        let sealed = wrap_key(&kek, &dek, &mut rng).unwrap();

        assert_eq!(
            STANDARD.decode(&sealed.nonce).unwrap(),
            vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
        );
        assert_eq!(
            STANDARD.decode(&sealed.ciphertext).unwrap().len(),
            KEY_LEN + TAG_LEN
        );

        let opened = unwrap_key(&kek, &sealed).unwrap();
        assert_eq!(opened.expose(), dek.expose());
    }

    #[test]
    fn unwrap_key_menolak_kunci_salah_dan_ciphertext_diubah() {
        let kek = Key::from_bytes([9u8; KEY_LEN]);
        let wrong = Key::from_bytes([8u8; KEY_LEN]);
        let dek = Key::from_bytes([4u8; KEY_LEN]);
        let mut rng = FakeRng::new([5u8; NONCE_LEN]);
        let sealed = wrap_key(&kek, &dek, &mut rng).unwrap();

        assert!(matches!(
            unwrap_key(&wrong, &sealed),
            Err(VaultError::InvalidCredentials)
        ));

        let mut ct = STANDARD.decode(&sealed.ciphertext).unwrap();
        ct[0] ^= 0x01;
        let tampered = Sealed {
            nonce: sealed.nonce.clone(),
            ciphertext: STANDARD.encode(&ct),
        };
        assert!(matches!(
            unwrap_key(&kek, &tampered),
            Err(VaultError::InvalidCredentials)
        ));

        let mut nonce = STANDARD.decode(&sealed.nonce).unwrap();
        nonce[0] ^= 0x01;
        let tampered_nonce = Sealed {
            nonce: STANDARD.encode(&nonce),
            ciphertext: sealed.ciphertext.clone(),
        };
        assert!(matches!(
            unwrap_key(&kek, &tampered_nonce),
            Err(VaultError::InvalidCredentials)
        ));
    }

    #[test]
    fn seal_bytes_open_bytes_roundtrip_dan_aad_beda_ditolak() {
        let key = Key::from_bytes([7u8; KEY_LEN]);
        let plaintext = b"isi rahasia brankas";
        let mut rng = FakeRng::new([3u8; NONCE_LEN]);
        let sealed = seal_bytes(&key, AAD_PAYLOAD, plaintext, &mut rng).unwrap();

        assert_eq!(open_bytes(&key, AAD_PAYLOAD, &sealed).unwrap(), plaintext);
        assert!(matches!(
            open_bytes(&key, AAD_KEY_WRAP, &sealed),
            Err(VaultError::InvalidCredentials)
        ));

        let other_key = Key::from_bytes([6u8; KEY_LEN]);
        assert!(matches!(
            open_bytes(&other_key, AAD_PAYLOAD, &sealed),
            Err(VaultError::InvalidCredentials)
        ));
    }

    #[test]
    fn seal_bytes_dengan_os_random_memberi_nonce_beda() {
        let key = Key::from_bytes([7u8; KEY_LEN]);
        let mut rng = OsRandom;
        let a = seal_bytes(&key, AAD_PAYLOAD, b"sama", &mut rng).unwrap();
        let b = seal_bytes(&key, AAD_PAYLOAD, b"sama", &mut rng).unwrap();

        assert_ne!(a.nonce, b.nonce);
        assert_eq!(STANDARD.decode(&a.nonce).unwrap().len(), NONCE_LEN);
        assert_eq!(STANDARD.decode(&b.nonce).unwrap().len(), NONCE_LEN);
        assert_eq!(open_bytes(&key, AAD_PAYLOAD, &a).unwrap(), b"sama");
        assert_eq!(open_bytes(&key, AAD_PAYLOAD, &b).unwrap(), b"sama");
    }

    #[test]
    fn open_bytes_menolak_nonce_panjang_salah() {
        let key = Key::from_bytes([7u8; KEY_LEN]);
        let mut rng = FakeRng::new([3u8; NONCE_LEN]);
        let sealed = seal_bytes(&key, AAD_PAYLOAD, b"isi", &mut rng).unwrap();
        let bad = Sealed {
            nonce: STANDARD.encode([3u8; NONCE_LEN - 1]),
            ciphertext: sealed.ciphertext,
        };
        assert!(matches!(
            open_bytes(&key, AAD_PAYLOAD, &bad),
            Err(VaultError::InvalidCredentials)
        ));
    }

    #[test]
    fn kdf_params_dan_sealed_bersunyi_camel_case_dan_menolak_field_asing() {
        let p = params(cost(KDF_DEFAULT_M_KIB, KDF_DEFAULT_T, KDF_DEFAULT_P), SALT_A);
        let value = serde_json::to_value(&p).unwrap();
        assert_eq!(value["algorithm"], KDF_ALGORITHM);
        assert_eq!(value["mCostKib"], KDF_DEFAULT_M_KIB);
        assert_eq!(value["tCost"], KDF_DEFAULT_T);
        assert_eq!(value["pCost"], KDF_DEFAULT_P);
        assert!(value.get("m_cost_kib").is_none());
        let back: KdfParams = serde_json::from_value(value).unwrap();
        assert_eq!(back, p);

        let mut extra = serde_json::to_value(&p).unwrap();
        extra["asing"] = serde_json::json!(1);
        assert!(serde_json::from_value::<KdfParams>(extra).is_err());

        let sealed = Sealed {
            nonce: "n".to_string(),
            ciphertext: "c".to_string(),
        };
        let value = serde_json::to_value(&sealed).unwrap();
        assert_eq!(value["nonce"], "n");
        assert_eq!(value["ciphertext"], "c");
        let back: Sealed = serde_json::from_value(value).unwrap();
        assert_eq!(back, sealed);

        let mut extra = serde_json::to_value(&sealed).unwrap();
        extra["asing"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Sealed>(extra).is_err());
    }
}
