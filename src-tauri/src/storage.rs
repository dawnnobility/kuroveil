use std::fs::{self, File};
use std::io::Write;
use std::path::Path;

use serde::{Deserialize, Serialize};
use vault_core::VaultError;
use vault_core::constants::BACKUP_MAX_BYTES;
use vault_core::envelope::Envelope;
use vault_core::key::Key;
use vault_core::model::Vault;

const PRIMARY_FILE: &str = "vault.json";
const BACKUP_FILE: &str = "vault.bak.json";
const PRIMARY_TMP: &str = "vault.tmp";
const BACKUP_TMP: &str = "vault.bak.tmp";
const BIOMETRIC_FILE: &str = "biometric.json";
const BIOMETRIC_TMP: &str = "biometric.tmp";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiometricRecord {
    pub vault_id: String,
    pub wrapped_dek: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnvelopeSource {
    Primary,
    Backup,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoadedEnvelope {
    pub envelope: Envelope,
    pub source: EnvelopeSource,
}

pub fn vault_exists(dir: &Path) -> bool {
    dir.join(PRIMARY_FILE).exists() || dir.join(BACKUP_FILE).exists()
}

pub fn load_candidates(dir: &Path) -> Vec<LoadedEnvelope> {
    let mut candidates = Vec::new();
    for (name, source) in [
        (PRIMARY_FILE, EnvelopeSource::Primary),
        (BACKUP_FILE, EnvelopeSource::Backup),
    ] {
        let Ok(json) = fs::read_to_string(dir.join(name)) else {
            continue;
        };
        if let Some(envelope) = Envelope::from_json(&json) {
            candidates.push(LoadedEnvelope { envelope, source });
        }
    }
    candidates
}

/// Membuka kandidat pertama yang cocok dengan kata sandi induk.
pub fn unlock_candidate(
    candidates: &[LoadedEnvelope],
    master_password: &str,
) -> Result<(usize, Vault, Key), VaultError> {
    let mut last_error = None;
    for (index, candidate) in candidates.iter().enumerate() {
        match candidate.envelope.unlock(master_password) {
            Ok((vault, key)) => return Ok((index, vault, key)),
            Err(error) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or(VaultError::InvalidCredentials))
}

pub fn save_envelope(dir: &Path, envelope: &Envelope) -> Result<(), VaultError> {
    fs::create_dir_all(dir).map_err(|_| VaultError::StorageFailed)?;
    let json = envelope.to_json().map_err(|_| VaultError::StorageFailed)?;

    let primary = dir.join(PRIMARY_FILE);
    let tmp = dir.join(PRIMARY_TMP);
    write_synced(&tmp, json.as_bytes())?;

    let result = write_backup_and_primary(dir, &primary, &tmp);
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

fn write_backup_and_primary(dir: &Path, primary: &Path, tmp: &Path) -> Result<(), VaultError> {
    if primary.exists() {
        let existing = fs::read(primary).map_err(|_| VaultError::StorageFailed)?;
        let backup_tmp = dir.join(BACKUP_TMP);
        write_synced(&backup_tmp, &existing)?;
        if fs::rename(&backup_tmp, dir.join(BACKUP_FILE)).is_err() {
            let _ = fs::remove_file(&backup_tmp);
            return Err(VaultError::StorageFailed);
        }
    }
    if fs::rename(tmp, primary).is_err() {
        return Err(VaultError::StorageFailed);
    }
    Ok(())
}

/// Membaca isi berkas cadangan; berkas yang terlalu besar atau bukan envelope valid ditolak.
pub fn parse_backup_envelope(json: &str) -> Result<Envelope, VaultError> {
    if json.len() > BACKUP_MAX_BYTES {
        return Err(VaultError::InvalidBackup);
    }
    Envelope::from_json(json).ok_or(VaultError::InvalidBackup)
}

/// Menyimpan envelope ke berkas utama dan menimpa cadangannya dengan isi yang sama.
/// Dipakai saat kata sandi induk berganti atau brankas dipulihkan, supaya salinan lama
/// yang masih bisa dibuka dengan sandi lama tidak tertinggal di disk.
pub fn save_envelope_everywhere(dir: &Path, envelope: &Envelope) -> Result<(), VaultError> {
    fs::create_dir_all(dir).map_err(|_| VaultError::StorageFailed)?;
    let json = envelope.to_json().map_err(|_| VaultError::StorageFailed)?;
    let primary_tmp = dir.join(PRIMARY_TMP);
    let backup_tmp = dir.join(BACKUP_TMP);

    write_synced(&primary_tmp, json.as_bytes())?;
    if write_synced(&backup_tmp, json.as_bytes()).is_err() {
        let _ = fs::remove_file(&primary_tmp);
        return Err(VaultError::StorageFailed);
    }
    if fs::rename(&backup_tmp, dir.join(BACKUP_FILE)).is_err() {
        let _ = fs::remove_file(&primary_tmp);
        let _ = fs::remove_file(&backup_tmp);
        return Err(VaultError::StorageFailed);
    }
    if fs::rename(&primary_tmp, dir.join(PRIMARY_FILE)).is_err() {
        let _ = fs::remove_file(&primary_tmp);
        return Err(VaultError::StorageFailed);
    }
    Ok(())
}

pub fn restore_primary(dir: &Path, envelope: &Envelope) -> Result<(), VaultError> {
    let json = envelope.to_json().map_err(|_| VaultError::StorageFailed)?;
    let tmp = dir.join(PRIMARY_TMP);
    write_synced(&tmp, json.as_bytes())?;
    if fs::rename(&tmp, dir.join(PRIMARY_FILE)).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err(VaultError::StorageFailed);
    }
    Ok(())
}

pub fn read_biometric(dir: &Path) -> Option<BiometricRecord> {
    let raw = fs::read_to_string(dir.join(BIOMETRIC_FILE)).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn write_biometric(dir: &Path, record: &BiometricRecord) -> Result<(), VaultError> {
    let json = serde_json::to_string(record).map_err(|_| VaultError::StorageFailed)?;
    let tmp = dir.join(BIOMETRIC_TMP);
    write_synced(&tmp, json.as_bytes())?;
    if fs::rename(&tmp, dir.join(BIOMETRIC_FILE)).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err(VaultError::StorageFailed);
    }
    Ok(())
}

pub fn remove_biometric(dir: &Path) {
    let _ = fs::remove_file(dir.join(BIOMETRIC_FILE));
}

pub(crate) fn write_synced(path: &Path, bytes: &[u8]) -> Result<(), VaultError> {
    let mut file = File::create(path).map_err(|_| VaultError::StorageFailed)?;
    if file.write_all(bytes).and_then(|_| file.sync_all()).is_err() {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(VaultError::StorageFailed);
    }
    drop(file);
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use tempfile::tempdir;
    use vault_core::VaultError;
    use vault_core::crypto::{KdfCost, KdfParams, Sealed};
    use vault_core::envelope::Envelope;

    use super::{
        BiometricRecord, EnvelopeSource, LoadedEnvelope, load_candidates, read_biometric,
        remove_biometric, restore_primary, save_envelope, save_envelope_everywhere, vault_exists,
        write_biometric,
    };

    fn sample_envelope(seed: u8) -> Envelope {
        Envelope {
            format: 1,
            vault_id: format!("{seed:02x}").repeat(16),
            kdf: KdfParams::new(
                KdfCost {
                    m_cost_kib: 19_456,
                    t_cost: 2,
                    p_cost: 1,
                },
                [seed; 16],
            ),
            key_wrap: Sealed {
                nonce: STANDARD.encode([seed; 12]),
                ciphertext: STANDARD.encode([seed; 48]),
            },
            payload: Sealed {
                nonce: STANDARD.encode([seed.wrapping_add(1); 12]),
                ciphertext: STANDARD.encode([seed.wrapping_add(2); 32]),
            },
        }
    }

    fn read_envelope(path: &Path) -> Envelope {
        let json = fs::read_to_string(path).unwrap();
        Envelope::from_json(&json).expect("envelope valid")
    }

    fn candidates(envelopes: &[(&Envelope, EnvelopeSource)]) -> Vec<LoadedEnvelope> {
        envelopes
            .iter()
            .map(|(envelope, source)| LoadedEnvelope {
                envelope: (*envelope).clone(),
                source: *source,
            })
            .collect()
    }

    #[test]
    fn vault_exists_false_di_direktori_kosong_dan_true_untuk_primary_atau_backup_rusak() {
        let empty = tempdir().unwrap();
        assert!(!vault_exists(empty.path()));

        let with_primary = tempdir().unwrap();
        fs::write(with_primary.path().join("vault.json"), "rusak").unwrap();
        assert!(vault_exists(with_primary.path()));

        let with_backup = tempdir().unwrap();
        fs::write(with_backup.path().join("vault.bak.json"), "rusak").unwrap();
        assert!(vault_exists(with_backup.path()));
    }

    #[test]
    fn save_envelope_pertama_membuat_direktori_dan_hanya_vault_json() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path().join("data");
        let env = sample_envelope(0x11);

        save_envelope(&dir, &env).unwrap();

        assert!(dir.join("vault.json").is_file());
        assert!(!dir.join("vault.bak.json").exists());
        assert!(!dir.join("vault.tmp").exists());
        assert!(!dir.join("vault.bak.tmp").exists());
        assert_eq!(read_envelope(&dir.join("vault.json")), env);
        assert_eq!(
            load_candidates(&dir),
            candidates(&[(&env, EnvelopeSource::Primary)])
        );
    }

    #[test]
    fn save_envelope_kedua_mengisi_backup_dengan_envelope_pertama() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let first = sample_envelope(0x21);
        let second = sample_envelope(0x22);
        assert_ne!(first, second);

        save_envelope(dir, &first).unwrap();
        save_envelope(dir, &second).unwrap();

        assert_eq!(read_envelope(&dir.join("vault.json")), second);
        assert_eq!(read_envelope(&dir.join("vault.bak.json")), first);
        assert!(!dir.join("vault.tmp").exists());
        assert!(!dir.join("vault.bak.tmp").exists());
        assert_eq!(
            load_candidates(dir),
            candidates(&[
                (&second, EnvelopeSource::Primary),
                (&first, EnvelopeSource::Backup),
            ])
        );
    }

    #[test]
    fn vault_json_rusak_mengembalikan_backup_saja_dan_vault_exists_tetap_true() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let first = sample_envelope(0x31);
        let second = sample_envelope(0x32);
        save_envelope(dir, &first).unwrap();
        save_envelope(dir, &second).unwrap();

        fs::write(dir.join("vault.json"), "bukan json").unwrap();

        assert!(vault_exists(dir));
        assert_eq!(
            load_candidates(dir),
            candidates(&[(&first, EnvelopeSource::Backup)])
        );
    }

    #[test]
    fn keduanya_rusak_mengembalikan_kandidat_kosong() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        save_envelope(dir, &sample_envelope(0x41)).unwrap();
        save_envelope(dir, &sample_envelope(0x42)).unwrap();

        fs::write(dir.join("vault.json"), "bukan json").unwrap();
        fs::write(dir.join("vault.bak.json"), "{rusak").unwrap();

        assert!(vault_exists(dir));
        assert!(load_candidates(dir).is_empty());
    }

    #[test]
    fn load_candidates_melewati_envelope_dengan_format_asing() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let primary = sample_envelope(0x51);
        let backup = sample_envelope(0x52);
        let mut raw: serde_json::Value =
            serde_json::from_str(&primary.to_json().unwrap()).unwrap();
        raw["format"] = serde_json::json!(2);
        fs::write(dir.join("vault.json"), serde_json::to_string(&raw).unwrap()).unwrap();
        fs::write(dir.join("vault.bak.json"), backup.to_json().unwrap()).unwrap();

        assert_eq!(
            load_candidates(dir),
            candidates(&[(&backup, EnvelopeSource::Backup)])
        );
    }

    #[test]
    fn load_candidates_memuat_header_kdf_di_luar_batas_agar_unlock_yang_menolak() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let mut envelope = sample_envelope(0x61);
        envelope.kdf.m_cost_kib = 19_455;
        fs::write(dir.join("vault.json"), envelope.to_json().unwrap()).unwrap();

        let loaded = load_candidates(dir);
        assert_eq!(loaded, candidates(&[(&envelope, EnvelopeSource::Primary)]));
        assert_eq!(
            loaded[0].envelope.unlock("apa saja").err(),
            Some(VaultError::UnsupportedKdf)
        );
    }

    #[test]
    fn restore_primary_menimpa_primary_rusak_tanpa_mengubah_backup() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let first = sample_envelope(0x71);
        let second = sample_envelope(0x72);
        save_envelope(dir, &first).unwrap();
        save_envelope(dir, &second).unwrap();
        fs::write(dir.join("vault.json"), "bukan json").unwrap();
        let backup_before = fs::read(dir.join("vault.bak.json")).unwrap();

        restore_primary(dir, &second).unwrap();

        assert_eq!(fs::read(dir.join("vault.bak.json")).unwrap(), backup_before);
        assert_eq!(read_envelope(&dir.join("vault.json")), second);
        assert!(!dir.join("vault.tmp").exists());
        assert_eq!(
            load_candidates(dir),
            candidates(&[
                (&second, EnvelopeSource::Primary),
                (&first, EnvelopeSource::Backup),
            ])
        );
    }

    #[test]
    fn restore_primary_gagal_bila_vault_tmp_berupa_direktori() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let env = sample_envelope(0x73);
        save_envelope(dir, &env).unwrap();
        fs::write(dir.join("vault.json"), "bukan json").unwrap();
        fs::create_dir(dir.join("vault.tmp")).unwrap();

        assert_eq!(restore_primary(dir, &env), Err(VaultError::StorageFailed));
        assert_eq!(
            fs::read_to_string(dir.join("vault.json")).unwrap(),
            "bukan json"
        );
    }

    #[test]
    fn biometric_roundtrip_camel_case_dan_hapus() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        assert_eq!(read_biometric(dir), None);

        let record = BiometricRecord {
            vault_id: "0123456789abcdef0123456789abcdef".to_string(),
            wrapped_dek: "data-terenkripsi".to_string(),
        };
        write_biometric(dir, &record).unwrap();

        assert_eq!(read_biometric(dir), Some(record.clone()));
        assert!(!dir.join("biometric.tmp").exists());

        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("biometric.json")).unwrap()).unwrap();
        assert_eq!(raw["vaultId"], serde_json::json!(record.vault_id));
        assert_eq!(raw["wrappedDek"], serde_json::json!(record.wrapped_dek));
        assert!(raw.get("vault_id").is_none());

        remove_biometric(dir);
        assert!(!dir.join("biometric.json").exists());
        assert_eq!(read_biometric(dir), None);
        remove_biometric(dir);
    }

    #[test]
    fn biometric_json_rusak_atau_tidak_lengkap_menghasilkan_none() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        assert_eq!(read_biometric(dir), None);

        fs::write(dir.join("biometric.json"), "bukan json").unwrap();
        assert_eq!(read_biometric(dir), None);

        fs::write(dir.join("biometric.json"), r#"{"vaultId":"hanya-id"}"#).unwrap();
        assert_eq!(read_biometric(dir), None);
    }

    #[test]
    fn write_biometric_gagal_bila_biometric_tmp_berupa_direktori() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        fs::create_dir(dir.join("biometric.tmp")).unwrap();
        let record = BiometricRecord {
            vault_id: "id".to_string(),
            wrapped_dek: "dek".to_string(),
        };

        assert_eq!(
            write_biometric(dir, &record),
            Err(VaultError::StorageFailed)
        );
        assert!(!dir.join("biometric.json").exists());
    }

    #[test]
    fn save_envelope_gagal_bila_vault_tmp_berupa_direktori() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let env = sample_envelope(0x81);
        fs::create_dir(dir.join("vault.tmp")).unwrap();

        assert_eq!(save_envelope(dir, &env), Err(VaultError::StorageFailed));

        assert!(!dir.join("vault.json").exists());
        assert!(!dir.join("vault.bak.json").exists());
        assert!(dir.join("vault.tmp").is_dir());
    }

    #[test]
    fn save_envelope_gagal_dan_membersihkan_tmp_bila_vault_json_berupa_direktori() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let env = sample_envelope(0x82);
        fs::create_dir(dir.join("vault.json")).unwrap();

        assert_eq!(save_envelope(dir, &env), Err(VaultError::StorageFailed));

        assert!(!dir.join("vault.tmp").exists());
        assert!(!dir.join("vault.bak.json").exists());
        assert!(dir.join("vault.json").is_dir());
    }

    #[test]
    fn save_envelope_everywhere_menulis_isi_sama_ke_primary_dan_backup() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let first = sample_envelope(0x83);
        let second = sample_envelope(0x84);
        let replacement = sample_envelope(0x85);
        save_envelope(dir, &first).unwrap();
        save_envelope(dir, &second).unwrap();

        save_envelope_everywhere(dir, &replacement).unwrap();

        assert_eq!(read_envelope(&dir.join("vault.json")), replacement);
        assert_eq!(read_envelope(&dir.join("vault.bak.json")), replacement);
        assert!(!dir.join("vault.tmp").exists());
        assert!(!dir.join("vault.bak.tmp").exists());
    }

    #[test]
    fn save_envelope_everywhere_gagal_menulis_tmp_cadangan_tidak_mengubah_kedua_berkas() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();
        let first = sample_envelope(0x86);
        let second = sample_envelope(0x87);
        let replacement = sample_envelope(0x88);
        save_envelope(dir, &first).unwrap();
        save_envelope(dir, &second).unwrap();
        let primary_before = fs::read(dir.join("vault.json")).unwrap();
        let backup_before = fs::read(dir.join("vault.bak.json")).unwrap();
        fs::create_dir(dir.join("vault.bak.tmp")).unwrap();

        assert_eq!(
            save_envelope_everywhere(dir, &replacement),
            Err(VaultError::StorageFailed)
        );

        assert_eq!(fs::read(dir.join("vault.json")).unwrap(), primary_before);
        assert_eq!(fs::read(dir.join("vault.bak.json")).unwrap(), backup_before);
        assert!(!dir.join("vault.tmp").exists());
        assert!(dir.join("vault.bak.tmp").is_dir());
    }
}
