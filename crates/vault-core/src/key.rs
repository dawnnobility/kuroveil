use base64::{engine::general_purpose::STANDARD, Engine as _};
use secrecy::SecretString;
use zeroize::Zeroize;

use crate::constants::KEY_LEN;
use crate::error::VaultError;

pub trait RandomSource {
    fn fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), VaultError>;
}

pub struct OsRandom;

impl RandomSource for OsRandom {
    fn fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), VaultError> {
        getrandom::fill(dest).map_err(|_| VaultError::Internal)
    }
}

pub struct Key([u8; KEY_LEN]);

impl Key {
    pub fn from_bytes(bytes: [u8; KEY_LEN]) -> Self {
        Self(bytes)
    }

    pub fn expose(&self) -> &[u8; KEY_LEN] {
        &self.0
    }

    pub fn to_base64(&self) -> SecretString {
        SecretString::from(STANDARD.encode(self.0.as_slice()))
    }
}

impl Drop for Key {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

pub fn key_from_base64(s: &str) -> Option<Key> {
    let mut decoded = STANDARD.decode(s).ok()?;
    if decoded.len() != KEY_LEN {
        decoded.zeroize();
        return None;
    }
    let mut bytes = [0u8; KEY_LEN];
    bytes.copy_from_slice(&decoded);
    decoded.zeroize();
    let key = Key::from_bytes(bytes);
    bytes.zeroize();
    Some(key)
}

pub fn random_hex(bytes: usize, rng: &mut dyn RandomSource) -> Result<String, VaultError> {
    let mut buf = vec![0u8; bytes];
    rng.fill_bytes(&mut buf)?;
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes * 2);
    for &byte in &buf {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    buf.zeroize();
    Ok(out)
}

#[cfg(test)]
pub(crate) struct FakeRng {
    bytes: Vec<u8>,
    pos: usize,
    endless_zeros: bool,
}

#[cfg(test)]
impl FakeRng {
    pub(crate) fn new(bytes: impl Into<Vec<u8>>) -> Self {
        Self {
            bytes: bytes.into(),
            pos: 0,
            endless_zeros: false,
        }
    }

    pub(crate) fn from_u32s(values: &[u32]) -> Self {
        let mut bytes = Vec::with_capacity(values.len() * 4);
        for value in values {
            bytes.extend_from_slice(&value.to_be_bytes());
        }
        Self {
            bytes,
            pos: 0,
            endless_zeros: false,
        }
    }

    pub(crate) fn zeros() -> Self {
        Self {
            bytes: Vec::new(),
            pos: 0,
            endless_zeros: true,
        }
    }
}

#[cfg(test)]
impl RandomSource for FakeRng {
    fn fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), VaultError> {
        if self.endless_zeros {
            dest.fill(0);
            return Ok(());
        }
        let remaining = &self.bytes[self.pos..];
        if remaining.len() < dest.len() {
            return Err(VaultError::Internal);
        }
        dest.copy_from_slice(&remaining[..dest.len()]);
        self.pos += dest.len();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use secrecy::ExposeSecret;

    use super::{FakeRng, Key, OsRandom, RandomSource, key_from_base64, random_hex};
    use crate::constants::KEY_LEN;
    use crate::error::VaultError;

    #[test]
    fn key_base64_roundtrip_dan_menolak_panjang_salah() {
        let bytes = [0x5au8; KEY_LEN];
        let key = Key::from_bytes(bytes);
        assert_eq!(key.expose(), &bytes);

        let encoded = key.to_base64();
        let decoded = key_from_base64(encoded.expose_secret()).expect("base64 kunci valid");
        assert_eq!(decoded.expose(), &bytes);

        let short = STANDARD.encode([0u8; 31]);
        let long = STANDARD.encode([0u8; 43]);
        assert!(key_from_base64(&short).is_none());
        assert!(key_from_base64(&long).is_none());
        assert!(key_from_base64("bukan base64!!").is_none());
    }

    #[test]
    fn random_hex_panjang_32_dan_hanya_heksadesimal_kecil() {
        let mut rng = FakeRng::new((0u8..16).collect::<Vec<_>>());
        let hex = random_hex(16, &mut rng).unwrap();
        assert_eq!(hex.len(), 32);
        assert_eq!(hex, "000102030405060708090a0b0c0d0e0f");
        assert!(
            hex.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );

        let mut rng = FakeRng::from_u32s(&[0xdead_beef]);
        assert_eq!(random_hex(4, &mut rng).unwrap(), "deadbeef");
    }

    #[test]
    fn fake_rng_new_dan_from_u32s_mengisi_byte() {
        let mut rng = FakeRng::new([1u8, 2, 3, 4]);
        let mut out = [0u8; 4];
        rng.fill_bytes(&mut out).unwrap();
        assert_eq!(out, [1, 2, 3, 4]);

        let mut rng = FakeRng::from_u32s(&[0x0102_0304, 0xaabb_ccdd]);
        let mut out = [0u8; 8];
        rng.fill_bytes(&mut out).unwrap();
        assert_eq!(out, [1, 2, 3, 4, 0xaa, 0xbb, 0xcc, 0xdd]);
    }

    #[test]
    fn fake_rng_antrean_habis_mengembalikan_internal() {
        let mut rng = FakeRng::new(vec![1, 2]);
        let mut out = [0u8; 3];
        assert_eq!(rng.fill_bytes(&mut out), Err(VaultError::Internal));

        let mut rng = FakeRng::new(vec![1, 2]);
        let mut out = [0u8; 2];
        rng.fill_bytes(&mut out).unwrap();
        assert_eq!(out, [1, 2]);
        let mut more = [0u8; 1];
        assert_eq!(rng.fill_bytes(&mut more), Err(VaultError::Internal));
    }

    #[test]
    fn fake_rng_zeros_selalu_nol_tanpa_batas() {
        let mut rng = FakeRng::zeros();
        let mut out = [0xffu8; 64];
        rng.fill_bytes(&mut out).unwrap();
        assert!(out.iter().all(|&b| b == 0));

        let mut big = vec![0xffu8; 4096];
        rng.fill_bytes(&mut big).unwrap();
        assert!(big.iter().all(|&b| b == 0));
    }

    #[test]
    fn os_random_mengisi_buffer() {
        let mut rng = OsRandom;
        let mut out = [0u8; 32];
        rng.fill_bytes(&mut out).unwrap();
        assert_ne!(out, [0u8; 32]);
    }
}
