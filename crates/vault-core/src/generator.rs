use std::sync::OnceLock;

use secrecy::SecretString;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::constants::{
    EFF_WORDLIST_LEN, PASSPHRASE_WORDS_MAX, PASSPHRASE_WORDS_MIN, PASSWORD_LEN_MAX,
    PASSWORD_LEN_MIN, SYMBOLS,
};
use crate::error::VaultError;
use crate::key::RandomSource;

const LOWERCASE: &[u8] = b"abcdefghijklmnopqrstuvwxyz";
const UPPERCASE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS: &[u8] = b"0123456789";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordOptions {
    pub length: usize,
    pub lowercase: bool,
    pub uppercase: bool,
    pub digits: bool,
    pub symbols: bool,
}

pub fn uniform_index(upper: u32, rng: &mut dyn RandomSource) -> Result<u32, VaultError> {
    if upper == 0 {
        return Err(VaultError::Internal);
    }
    let zone = ((1u64 << 32) / upper as u64) * upper as u64;
    let mut bytes = [0u8; 4];
    loop {
        rng.fill_bytes(&mut bytes)?;
        let value = u32::from_be_bytes(bytes);
        if (value as u64) < zone {
            return Ok((value as u64 % upper as u64) as u32);
        }
    }
}

pub fn generate_password(
    options: &PasswordOptions,
    rng: &mut dyn RandomSource,
) -> Result<SecretString, VaultError> {
    if !(PASSWORD_LEN_MIN..=PASSWORD_LEN_MAX).contains(&options.length) {
        return Err(VaultError::InvalidEntry(format!(
            "Panjang kata sandi harus {PASSWORD_LEN_MIN}–{PASSWORD_LEN_MAX} karakter."
        )));
    }

    let mut pools: Vec<&[u8]> = Vec::with_capacity(4);
    if options.lowercase {
        pools.push(LOWERCASE);
    }
    if options.uppercase {
        pools.push(UPPERCASE);
    }
    if options.digits {
        pools.push(DIGITS);
    }
    if options.symbols {
        pools.push(SYMBOLS.as_bytes());
    }
    if pools.is_empty() {
        return Err(VaultError::InvalidEntry(
            "Pilih minimal satu jenis karakter.".to_string(),
        ));
    }

    let mut combined = Vec::with_capacity(pools.iter().map(|pool| pool.len()).sum());
    for pool in &pools {
        combined.extend_from_slice(pool);
    }

    let mut chars = Zeroizing::new(Vec::with_capacity(options.length));
    for pool in &pools {
        let index = uniform_index(pool.len() as u32, rng)? as usize;
        chars.push(pool[index]);
    }
    while chars.len() < options.length {
        let index = uniform_index(combined.len() as u32, rng)? as usize;
        chars.push(combined[index]);
    }
    for i in (1..chars.len()).rev() {
        let index = uniform_index((i + 1) as u32, rng)? as usize;
        chars.swap(i, index);
    }

    let password: String = chars.iter().map(|&byte| byte as char).collect();
    Ok(SecretString::from(password))
}

pub fn generate_passphrase(
    words: usize,
    rng: &mut dyn RandomSource,
) -> Result<SecretString, VaultError> {
    if !(PASSPHRASE_WORDS_MIN..=PASSPHRASE_WORDS_MAX).contains(&words) {
        return Err(VaultError::InvalidEntry(format!(
            "Jumlah kata harus {PASSPHRASE_WORDS_MIN}–{PASSPHRASE_WORDS_MAX}."
        )));
    }

    let list = eff_wordlist();
    let mut chosen = Vec::with_capacity(words);
    for _ in 0..words {
        let index = uniform_index(EFF_WORDLIST_LEN as u32, rng)? as usize;
        chosen.push(*list.get(index).ok_or(VaultError::Internal)?);
    }
    Ok(SecretString::from(chosen.join("-")))
}

pub fn eff_wordlist() -> &'static [&'static str] {
    static WORDS: OnceLock<Vec<&'static str>> = OnceLock::new();
    const RAW: &str = include_str!("eff_large_wordlist.txt");
    WORDS.get_or_init(|| {
        RAW.lines()
            .filter_map(|line| line.split_once('\t').map(|(_, word)| word))
            .collect()
    })
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use secrecy::ExposeSecret;
    use serde_json::json;

    use super::{
        PasswordOptions, eff_wordlist, generate_passphrase, generate_password, uniform_index,
    };
    use crate::constants::{EFF_WORDLIST_LEN, SYMBOLS};
    use crate::error::VaultError;
    use crate::key::{FakeRng, OsRandom};

    const LOWERCASE: &str = "abcdefghijklmnopqrstuvwxyz";
    const UPPERCASE: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const DIGITS: &str = "0123456789";

    fn all_enabled(length: usize) -> PasswordOptions {
        PasswordOptions {
            length,
            lowercase: true,
            uppercase: true,
            digits: true,
            symbols: true,
        }
    }

    fn invalid_entry(message: &str) -> VaultError {
        VaultError::InvalidEntry(message.to_string())
    }

    #[test]
    fn uniform_index_menolak_nilai_di_atas_zona() {
        let mut rng = FakeRng::from_u32s(&[u32::MAX, 5]);
        assert_eq!(uniform_index(3, &mut rng), Ok(2));

        let mut rng = FakeRng::from_u32s(&[u32::MAX - 1, 0]);
        assert_eq!(uniform_index(3, &mut rng), Ok(2));
    }

    #[test]
    fn uniform_index_upper_satu_selalu_nol() {
        let mut rng = FakeRng::from_u32s(&[0, 1, u32::MAX]);
        assert_eq!(uniform_index(1, &mut rng), Ok(0));
        assert_eq!(uniform_index(1, &mut rng), Ok(0));
        assert_eq!(uniform_index(1, &mut rng), Ok(0));
    }

    #[test]
    fn uniform_index_upper_nol_menghasilkan_internal() {
        let mut rng = FakeRng::zeros();
        assert_eq!(uniform_index(0, &mut rng), Err(VaultError::Internal));
    }

    #[test]
    fn eff_wordlist_berisi_7776_kata_unik() {
        let words = eff_wordlist();
        assert_eq!(words.len(), EFF_WORDLIST_LEN);
        let unique: HashSet<&str> = words.iter().copied().collect();
        assert_eq!(unique.len(), EFF_WORDLIST_LEN);
        assert_eq!(words[0], "abacus");
        assert_eq!(words[EFF_WORDLIST_LEN - 1], "zoom");
    }

    #[test]
    fn generate_passphrase_memilih_kata_dengan_indeks_seragam() {
        let mut rng = FakeRng::zeros();
        let phrase = generate_passphrase(4, &mut rng).unwrap();
        let first = eff_wordlist()[0];
        let expected = format!("{0}-{0}-{0}-{0}", first);
        assert_eq!(phrase.expose_secret(), expected.as_str());
    }

    #[test]
    fn generate_passphrase_menolak_jumlah_kata_di_luar_batas() {
        for words in [0, 3, 13, 100] {
            let mut rng = FakeRng::zeros();
            let err = generate_passphrase(words, &mut rng).unwrap_err();
            assert_eq!(err, invalid_entry("Jumlah kata harus 4–12."));
        }

        let mut rng = FakeRng::zeros();
        let phrase = generate_passphrase(12, &mut rng).unwrap();
        let expected = vec![eff_wordlist()[0]; 12].join("-");
        assert_eq!(phrase.expose_secret(), expected.as_str());
    }

    #[test]
    fn password_options_serde_memakai_camel_case() {
        let options = all_enabled(20);
        let value = serde_json::to_value(&options).unwrap();
        assert_eq!(
            value,
            json!({
                "length": 20,
                "lowercase": true,
                "uppercase": true,
                "digits": true,
                "symbols": true
            })
        );
        let decoded: PasswordOptions = serde_json::from_value(value).unwrap();
        assert_eq!(decoded, options);
    }

    #[test]
    fn generate_password_deterministik_memakai_gabungan_kelas_aktif() {
        let options = all_enabled(20);
        let mut rng = FakeRng::zeros();
        let password = generate_password(&options, &mut rng).unwrap();
        let password = password.expose_secret();
        assert_eq!(password.chars().count(), 20);
        let allowed = format!("{LOWERCASE}{UPPERCASE}{DIGITS}{SYMBOLS}");
        assert!(password.chars().all(|c| allowed.contains(c)));
        assert_eq!(password, format!("A0!{}", "a".repeat(17)));
    }

    #[test]
    fn generate_password_bawaan_dengan_os_random_memuat_semua_kelas() {
        let options = all_enabled(20);
        for _ in 0..100 {
            let mut rng = OsRandom;
            let password = generate_password(&options, &mut rng).unwrap();
            let password = password.expose_secret();
            assert_eq!(password.chars().count(), 20);
            assert!(password.chars().any(|c| LOWERCASE.contains(c)));
            assert!(password.chars().any(|c| UPPERCASE.contains(c)));
            assert!(password.chars().any(|c| DIGITS.contains(c)));
            assert!(password.chars().any(|c| SYMBOLS.contains(c)));
            assert!(!password.contains('"'));
            assert!(!password.contains('\\'));
        }
    }

    #[test]
    fn generate_password_hanya_angka() {
        let options = PasswordOptions {
            length: 12,
            lowercase: false,
            uppercase: false,
            digits: true,
            symbols: false,
        };
        let mut rng = FakeRng::zeros();
        let password = generate_password(&options, &mut rng).unwrap();
        let password = password.expose_secret();
        assert_eq!(password.chars().count(), 12);
        assert!(password.chars().all(|c| DIGITS.contains(c)));

        let mut rng = OsRandom;
        let password = generate_password(&options, &mut rng).unwrap();
        assert_eq!(password.expose_secret().chars().count(), 12);
        assert!(password.expose_secret().chars().all(|c| DIGITS.contains(c)));
    }

    #[test]
    fn generate_password_menolak_panjang_dan_kelas_tidak_valid() {
        for length in [0, 11, 129, 1000] {
            let mut rng = FakeRng::zeros();
            let err = generate_password(&all_enabled(length), &mut rng).unwrap_err();
            assert_eq!(
                err,
                invalid_entry("Panjang kata sandi harus 12–128 karakter.")
            );
        }

        let no_class = PasswordOptions {
            length: 12,
            lowercase: false,
            uppercase: false,
            digits: false,
            symbols: false,
        };
        let mut rng = FakeRng::zeros();
        let err = generate_password(&no_class, &mut rng).unwrap_err();
        assert_eq!(err, invalid_entry("Pilih minimal satu jenis karakter."));

        let short_without_class = PasswordOptions {
            length: 11,
            ..no_class
        };
        let mut rng = FakeRng::zeros();
        let err = generate_password(&short_without_class, &mut rng).unwrap_err();
        assert_eq!(
            err,
            invalid_entry("Panjang kata sandi harus 12–128 karakter.")
        );
    }

    #[test]
    fn generate_password_menerima_panjang_batas_12_dan_128() {
        for length in [12, 128] {
            let mut rng = FakeRng::zeros();
            let password = generate_password(&all_enabled(length), &mut rng).unwrap();
            let password = password.expose_secret();
            assert_eq!(password.chars().count(), length);
            assert!(password.chars().any(|c| LOWERCASE.contains(c)));
            assert!(password.chars().any(|c| UPPERCASE.contains(c)));
            assert!(password.chars().any(|c| DIGITS.contains(c)));
            assert!(password.chars().any(|c| SYMBOLS.contains(c)));
        }
    }
}
