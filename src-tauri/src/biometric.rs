use base64::{Engine as _, engine::general_purpose::STANDARD};
use tauri::AppHandle;
use tauri_plugin_biometric::{AuthOptions, CipherResult};
#[cfg(mobile)]
use tauri_plugin_biometric::BiometricExt;
use vault_core::key::{OsRandom, RandomSource};

use crate::service::BiometricGate;

const REASON_VERIFY: &str = "Verifikasi untuk mengakses rahasia";
const REASON_ENABLE: &str = "Aktifkan buka dengan sidik jari";
const REASON_UNLOCK: &str = "Buka brankas Kuroveil";
const CHALLENGE_LEN: usize = 32;
const WRAPPED_DEK_MAX_BYTES: usize = 1024;

pub struct PluginBiometric {
    app: AppHandle,
}

impl PluginBiometric {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    #[cfg(mobile)]
    fn cipher(&self, reason: &str, options: AuthOptions) -> Result<CipherResult, ()> {
        self.app
            .biometric()
            .biometric_cipher(reason.to_string(), options)
            .map_err(|_| ())
    }

    #[cfg(not(mobile))]
    fn cipher(&self, _reason: &str, _options: AuthOptions) -> Result<CipherResult, ()> {
        let _ = &self.app;
        Err(())
    }
}

impl BiometricGate for PluginBiometric {
    #[cfg(mobile)]
    fn is_available(&self) -> bool {
        self.app
            .biometric()
            .status()
            .is_ok_and(|status| status.is_available)
    }

    #[cfg(not(mobile))]
    fn is_available(&self) -> bool {
        false
    }

    fn verify_presence(&self) -> Result<(), ()> {
        let challenge = challenge_from(&mut OsRandom)?;
        let options = AuthOptions {
            data_to_encrypt: Some(challenge),
            ..Default::default()
        };
        self.cipher(REASON_VERIFY, options).map(|_| ())
    }

    fn encrypt_dek(&self, plaintext: &str) -> Result<String, ()> {
        let options = AuthOptions {
            data_to_encrypt: Some(plaintext.to_string()),
            ..Default::default()
        };
        let result = self.cipher(REASON_ENABLE, options)?;
        if is_valid_wrapped_dek(&result.data) {
            Ok(result.data)
        } else {
            Err(())
        }
    }

    fn decrypt_dek(&self, ciphertext: &str) -> Result<String, ()> {
        let options = AuthOptions {
            data_to_decrypt: Some(ciphertext.to_string()),
            ..Default::default()
        };
        self.cipher(REASON_UNLOCK, options).map(|result| result.data)
    }
}

pub(crate) fn is_valid_wrapped_dek(s: &str) -> bool {
    !s.is_empty() && s.len() <= WRAPPED_DEK_MAX_BYTES && !s.chars().any(char::is_control)
}

pub(crate) fn challenge_from(keys: &mut dyn RandomSource) -> Result<String, ()> {
    let mut challenge = [0u8; CHALLENGE_LEN];
    keys.fill_bytes(&mut challenge).map_err(|_| ())?;
    Ok(STANDARD.encode(challenge))
}

#[cfg(test)]
mod tests {
    use super::{challenge_from, is_valid_wrapped_dek};
    use vault_core::VaultError;
    use vault_core::key::RandomSource;

    struct ZeroRandom;

    impl RandomSource for ZeroRandom {
        fn fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), VaultError> {
            dest.fill(0);
            Ok(())
        }
    }

    struct FailingRandom;

    impl RandomSource for FailingRandom {
        fn fill_bytes(&mut self, _dest: &mut [u8]) -> Result<(), VaultError> {
            Err(VaultError::Internal)
        }
    }

    #[test]
    fn is_valid_wrapped_dek_menerima_teks_biasa_sampai_1024_byte() {
        assert!(is_valid_wrapped_dek("abc"));
        assert!(is_valid_wrapped_dek(&"a".repeat(1024)));
    }

    #[test]
    fn is_valid_wrapped_dek_menolak_kosong_kontrol_dan_lebih_dari_1024_byte() {
        assert!(!is_valid_wrapped_dek(""));
        assert!(!is_valid_wrapped_dek("\n"));
        assert!(!is_valid_wrapped_dek("\r"));
        assert!(!is_valid_wrapped_dek("abc\n"));
        assert!(!is_valid_wrapped_dek("a\0b"));
        assert!(!is_valid_wrapped_dek(&"a".repeat(1025)));
        assert!(!is_valid_wrapped_dek(&"é".repeat(513)));
    }

    #[test]
    fn challenge_from_menghasilkan_base64_44_karakter_untuk_32_byte_nol() {
        let mut rng = ZeroRandom;
        let challenge = challenge_from(&mut rng).unwrap();
        assert_eq!(challenge, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
        assert_eq!(challenge.len(), 44);
    }

    #[test]
    fn challenge_from_mengembalikan_galat_bila_rng_gagal() {
        let mut rng = FailingRandom;
        assert_eq!(challenge_from(&mut rng), Err(()));
    }
}
