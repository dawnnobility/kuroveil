use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::{Sha256, Sha512};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::constants::{
    TOTP_ALGORITHMS, TOTP_DIGITS, TOTP_PERIOD_SECONDS, TOTP_SECRET_MAX_BYTES, TOTP_SECRET_MIN_BYTES,
};
use crate::error::VaultError;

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

const SECRET_ERROR: &str =
    "Rahasia 2FA harus Base32 yang valid sepanjang 10–80 byte setelah didekode.";
const ALGORITHM_ERROR: &str = "Algoritma 2FA harus SHA1, SHA256, atau SHA512.";
const DIGITS_ERROR: &str = "Jumlah digit 2FA harus 6 atau 8.";
const PERIOD_ERROR: &str = "Periode 2FA harus 30 detik.";

fn invalid(message: &str) -> VaultError {
    VaultError::InvalidEntry(message.to_string())
}

fn clean_secret(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect::<String>()
        .trim_end_matches('=')
        .to_string()
}

/// Merapikan dan memvalidasi masukan 2FA dari pengguna sebelum disimpan.
pub fn normalize_config(input: &TotpInput) -> Result<TotpConfig, VaultError> {
    let secret = clean_secret(&input.secret);
    if secret.is_empty() {
        return Err(invalid(SECRET_ERROR));
    }
    let mut decoded = BASE32_NOPAD
        .decode(secret.as_bytes())
        .map_err(|_| invalid(SECRET_ERROR))?;
    let len = decoded.len();
    decoded.zeroize();
    if !(TOTP_SECRET_MIN_BYTES..=TOTP_SECRET_MAX_BYTES).contains(&len) {
        return Err(invalid(SECRET_ERROR));
    }

    let algorithm = input.algorithm.trim().to_ascii_uppercase();
    if !TOTP_ALGORITHMS.contains(&algorithm.as_str()) {
        return Err(invalid(ALGORITHM_ERROR));
    }
    if !TOTP_DIGITS.contains(&input.digits) {
        return Err(invalid(DIGITS_ERROR));
    }
    if input.period != TOTP_PERIOD_SECONDS {
        return Err(invalid(PERIOD_ERROR));
    }

    Ok(TotpConfig {
        secret,
        algorithm,
        digits: input.digits,
        period: input.period,
    })
}

/// Membuat kode 2FA saat ini beserta sisa detik sebelum kode berganti.
pub fn generate_code(config: &TotpConfig, now_ms: u64) -> Result<(String, u32), VaultError> {
    let mut key = BASE32_NOPAD
        .decode(config.secret.as_bytes())
        .map_err(|_| VaultError::Internal)?;
    let period = if config.period == 0 {
        TOTP_PERIOD_SECONDS
    } else {
        config.period
    };
    let seconds = now_ms / 1000;
    let counter = seconds / u64::from(period);
    let remaining = period - (seconds % u64::from(period)) as u32;
    let message = counter.to_be_bytes();
    let mac = match config.algorithm.as_str() {
        "SHA1" => {
            let mut mac =
                Hmac::<Sha1>::new_from_slice(&key).map_err(|_| VaultError::Internal)?;
            mac.update(&message);
            mac.finalize().into_bytes().to_vec()
        }
        "SHA256" => {
            let mut mac =
                Hmac::<Sha256>::new_from_slice(&key).map_err(|_| VaultError::Internal)?;
            mac.update(&message);
            mac.finalize().into_bytes().to_vec()
        }
        "SHA512" => {
            let mut mac =
                Hmac::<Sha512>::new_from_slice(&key).map_err(|_| VaultError::Internal)?;
            mac.update(&message);
            mac.finalize().into_bytes().to_vec()
        }
        _ => {
            key.zeroize();
            return Err(VaultError::Internal);
        }
    };
    key.zeroize();

    let offset = (mac[mac.len() - 1] & 0x0f) as usize;
    let binary = ((u32::from(mac[offset] & 0x7f)) << 24)
        | (u32::from(mac[offset + 1]) << 16)
        | (u32::from(mac[offset + 2]) << 8)
        | u32::from(mac[offset + 3]);
    let digits = if config.digits == 8 { 8 } else { 6 };
    let modulo = 10u32.pow(digits);
    let code = format!("{:0width$}", binary % modulo, width = digits as usize);
    Ok((code, remaining.max(1)))
}

#[cfg(test)]
mod tests {
    use data_encoding::BASE32_NOPAD;

    use super::{TotpConfig, TotpInput, generate_code, normalize_config};
    use crate::error::VaultError;

    fn input(secret: &str, algorithm: &str, digits: u32, period: u32) -> TotpInput {
        TotpInput {
            secret: secret.to_string(),
            algorithm: algorithm.to_string(),
            digits,
            period,
        }
    }

    fn config_for(ascii: &[u8], algorithm: &str, digits: u32) -> TotpConfig {
        TotpConfig {
            secret: BASE32_NOPAD.encode(ascii),
            algorithm: algorithm.to_string(),
            digits,
            period: 30,
        }
    }

    #[test]
    fn normalize_merapikan_spasi_tanda_strip_dan_huruf_kecil() {
        let config = normalize_config(&input(
            "  gezd gnbv gy3t qojq gezd gnbv gy3t qojq  ",
            "sha1",
            6,
            30,
        ))
        .unwrap();
        assert_eq!(config.secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(config.algorithm, "SHA1");
        assert_eq!(config.digits, 6);
        assert_eq!(config.period, 30);
    }

    #[test]
    fn normalize_menolak_secret_algoritma_digit_dan_periode_salah() {
        for bad in ["", "bukan base32!", "MFRGG===", "GEZDGNBV"] {
            assert_eq!(
                normalize_config(&input(bad, "SHA1", 6, 30)),
                Err(VaultError::InvalidEntry(
                    "Rahasia 2FA harus Base32 yang valid sepanjang 10–80 byte setelah didekode."
                        .to_string()
                )),
                "secret {bad:?} seharusnya ditolak"
            );
        }
        let valid = BASE32_NOPAD.encode(&[7u8; 10]);
        for algorithm in ["MD5", ""] {
            assert_eq!(
                normalize_config(&input(&valid, algorithm, 6, 30)),
                Err(VaultError::InvalidEntry(
                    "Algoritma 2FA harus SHA1, SHA256, atau SHA512.".to_string()
                ))
            );
        }
        for digits in [5u32, 7, 0] {
            assert_eq!(
                normalize_config(&input(&valid, "SHA1", digits, 30)),
                Err(VaultError::InvalidEntry(
                    "Jumlah digit 2FA harus 6 atau 8.".to_string()
                ))
            );
        }
        assert_eq!(
            normalize_config(&input(&valid, "SHA1", 6, 60)),
            Err(VaultError::InvalidEntry(
                "Periode 2FA harus 30 detik.".to_string()
            ))
        );
    }

    #[test]
    fn kode_cocok_dengan_vektor_rfc_6238() {
        let sha1 = b"12345678901234567890";
        let sha256 = b"12345678901234567890123456789012";
        let sha512 = b"1234567890123456789012345678901234567890123456789012345678901234";
        let cases = [
            (59u64, "94287082", "46119246", "90693936"),
            (1_111_111_109, "07081804", "68084774", "25091201"),
            (1_234_567_890, "89005924", "91819424", "93441116"),
        ];
        for (seconds, c1, c256, c512) in cases {
            let now = seconds * 1000;
            assert_eq!(
                generate_code(&config_for(sha1, "SHA1", 8), now).unwrap().0,
                c1
            );
            assert_eq!(
                generate_code(&config_for(sha256, "SHA256", 8), now)
                    .unwrap()
                    .0,
                c256
            );
            assert_eq!(
                generate_code(&config_for(sha512, "SHA512", 8), now)
                    .unwrap()
                    .0,
                c512
            );
        }
        let six = generate_code(&config_for(sha1, "SHA1", 6), 59_000).unwrap();
        assert_eq!(six, ("287082".to_string(), 1));
    }

    #[test]
    fn sisa_detik_mengikuti_periode_30_detik() {
        let config = config_for(b"12345678901234567890", "SHA1", 6);
        assert_eq!(generate_code(&config, 0).unwrap().1, 30);
        assert_eq!(generate_code(&config, 1_000).unwrap().1, 29);
        assert_eq!(generate_code(&config, 29_999).unwrap().1, 1);
        assert_eq!(generate_code(&config, 30_000).unwrap().1, 30);
    }
}
