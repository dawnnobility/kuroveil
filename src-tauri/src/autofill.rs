use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use serde::Serialize;
use vault_core::autofill_candidates;
use vault_core::constants::{THROTTLE_FREE_ATTEMPTS, THROTTLE_MAX_DELAY_MS};
use vault_core::key::{OsRandom, random_hex};
use vault_core::model::{Entry, EntryKind};
use zeroize::{Zeroize, ZeroizeOnDrop};

const AUTOFILL_TTL_MS: u64 = 60_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AutofillError {
    InvalidCredentials,
    TooManyAttempts(u64),
    StorageFailed,
    SessionExpired,
    Internal,
}

impl AutofillError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidCredentials => "INVALID_CREDENTIALS",
            Self::TooManyAttempts(_) => "TOO_MANY_ATTEMPTS",
            Self::StorageFailed => "STORAGE_FAILED",
            Self::SessionExpired => "SESSION_EXPIRED",
            Self::Internal => "INTERNAL",
        }
    }

    pub fn retry_after_seconds(&self) -> Option<u64> {
        match self {
            Self::TooManyAttempts(seconds) => Some(*seconds),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutofillCandidate {
    pub id: String,
    pub title: String,
    pub username: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutofillUnlockOk {
    pub token: String,
    pub entries: Vec<AutofillCandidate>,
    pub site_mismatch: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AutofillFillOk {
    pub username: String,
    pub password: String,
}

pub trait AutofillControl: Send + Sync {
    fn unlock(
        &self,
        dir: &Path,
        password: &str,
        web_domain: &str,
        now_ms: u64,
    ) -> Result<AutofillUnlockOk, AutofillError>;
    fn fill(&self, token: &str, entry_id: &str, now_ms: u64)
        -> Result<AutofillFillOk, AutofillError>;
    fn cancel(&self, token: &str);
    fn cancel_active(&self);
}

#[derive(Zeroize, ZeroizeOnDrop)]
struct ActiveSession {
    token: String,
    expires_at_ms: u64,
    entries: Vec<Entry>,
}

#[derive(Default)]
struct State {
    active: Option<ActiveSession>,
    failed_attempts: u32,
    throttle_until_ms: u64,
}

#[derive(Default)]
pub struct AutofillSession {
    state: Mutex<State>,
}

impl AutofillSession {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn unlock(
        &self,
        dir: &Path,
        password: &str,
        web_domain: &str,
        now_ms: u64,
    ) -> Result<AutofillUnlockOk, AutofillError> {
        let mut state = self.lock_state();
        check_throttle(&state, now_ms)?;

        let candidates = crate::storage::load_candidates(dir);
        if candidates.is_empty() {
            return Err(AutofillError::StorageFailed);
        }

        let mut unlocked_vault = None;
        for candidate in candidates {
            if let Ok((vault, _key)) = candidate.envelope.unlock(password) {
                unlocked_vault = Some(vault);
                break;
            }
        }
        let Some(vault) = unlocked_vault else {
            register_failure(&mut state, now_ms);
            return Err(AutofillError::InvalidCredentials);
        };

        let (matched, site_mismatch) = autofill_candidates(&vault.entries, web_domain);
        let entries_meta = matched
            .iter()
            .map(|entry| AutofillCandidate {
                id: entry.id.clone(),
                title: entry.title.clone(),
                username: entry.username.clone(),
            })
            .collect();
        let stored = vault
            .entries
            .iter()
            .filter(|entry| entry.kind == EntryKind::Login)
            .cloned()
            .collect();
        let token = random_hex(16, &mut OsRandom).map_err(|_| AutofillError::Internal)?;

        state.active = Some(ActiveSession {
            token: token.clone(),
            expires_at_ms: now_ms.saturating_add(AUTOFILL_TTL_MS),
            entries: stored,
        });
        state.failed_attempts = 0;
        state.throttle_until_ms = 0;

        Ok(AutofillUnlockOk {
            token,
            entries: entries_meta,
            site_mismatch,
        })
    }

    pub fn fill(
        &self,
        token: &str,
        entry_id: &str,
        now_ms: u64,
    ) -> Result<AutofillFillOk, AutofillError> {
        let mut state = self.lock_state();
        let Some(active) = state.active.take() else {
            return Err(AutofillError::SessionExpired);
        };
        if active.token != token {
            state.active = Some(active);
            return Err(AutofillError::SessionExpired);
        }
        if now_ms >= active.expires_at_ms {
            return Err(AutofillError::SessionExpired);
        }
        let Some(entry) = active
            .entries
            .iter()
            .find(|entry| entry.id == entry_id && entry.kind == EntryKind::Login)
        else {
            return Err(AutofillError::SessionExpired);
        };
        Ok(AutofillFillOk {
            username: entry.username.clone(),
            password: entry.password.clone(),
        })
    }

    pub fn cancel(&self, token: &str) {
        let mut state = self.lock_state();
        if state
            .active
            .as_ref()
            .is_some_and(|active| active.token == token)
        {
            state.active = None;
        }
    }

    pub fn cancel_active(&self) {
        self.lock_state().active = None;
    }

    fn lock_state(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }
}

impl AutofillControl for AutofillSession {
    fn unlock(
        &self,
        dir: &Path,
        password: &str,
        web_domain: &str,
        now_ms: u64,
    ) -> Result<AutofillUnlockOk, AutofillError> {
        AutofillSession::unlock(self, dir, password, web_domain, now_ms)
    }

    fn fill(
        &self,
        token: &str,
        entry_id: &str,
        now_ms: u64,
    ) -> Result<AutofillFillOk, AutofillError> {
        AutofillSession::fill(self, token, entry_id, now_ms)
    }

    fn cancel(&self, token: &str) {
        AutofillSession::cancel(self, token);
    }

    fn cancel_active(&self) {
        AutofillSession::cancel_active(self);
    }
}

fn check_throttle(state: &State, now_ms: u64) -> Result<(), AutofillError> {
    if now_ms < state.throttle_until_ms {
        let remaining_ms = state.throttle_until_ms - now_ms;
        let seconds = remaining_ms.div_ceil(1000).max(1);
        return Err(AutofillError::TooManyAttempts(seconds));
    }
    Ok(())
}

fn register_failure(state: &mut State, now_ms: u64) {
    state.failed_attempts = state.failed_attempts.saturating_add(1);
    if state.failed_attempts >= THROTTLE_FREE_ATTEMPTS {
        let exponent = (state.failed_attempts - THROTTLE_FREE_ATTEMPTS).min(5);
        let delay_ms = (2000u64 << exponent).min(THROTTLE_MAX_DELAY_MS);
        state.throttle_until_ms = now_ms.saturating_add(delay_ms);
    }
}

pub fn global_autofill() -> Arc<dyn AutofillControl> {
    static GLOBAL: OnceLock<Arc<dyn AutofillControl>> = OnceLock::new();
    Arc::clone(GLOBAL.get_or_init(|| Arc::new(AutofillSession::new())))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use tempfile::tempdir;
    use vault_core::constants::{KDF_FLOOR_M_KIB, KDF_FLOOR_T, SCHEMA_VERSION};
    use vault_core::crypto::KdfCost;
    use vault_core::envelope::Envelope;
    use vault_core::key::OsRandom;
    use vault_core::model::{Entry, EntryKind, Vault, VaultSettings};

    use super::{
        AutofillCandidate, AutofillControl, AutofillError, AutofillFillOk, AutofillSession,
        AutofillUnlockOk, global_autofill,
    };

    const MASTER: &str = "frasa induk yang benar";
    const WRONG: &str = "frasa induk yang salah";
    const NOW: u64 = 1_700_000_000_000;

    fn fast_cost() -> KdfCost {
        KdfCost {
            m_cost_kib: KDF_FLOOR_M_KIB,
            t_cost: KDF_FLOOR_T,
            p_cost: 1,
        }
    }

    fn login(id: &str, title: &str, username: &str, password: &str, url: &str, favorite: bool) -> Entry {
        Entry {
            id: id.to_string(),
            kind: EntryKind::Login,
            title: title.to_string(),
            username: username.to_string(),
            password: password.to_string(),
            notes: String::new(),
            url: url.to_string(),
            favorite,
            created_at: Some(1),
            updated_at: Some(1),
            password_changed_at: Some(1),
            totp: None,
            tags: Vec::new(),
            card: None,
            password_history: Vec::new(),
        }
    }

    fn catatan(id: &str, title: &str, notes: &str) -> Entry {
        Entry {
            id: id.to_string(),
            kind: EntryKind::Note,
            title: title.to_string(),
            username: String::new(),
            password: String::new(),
            notes: notes.to_string(),
            url: String::new(),
            favorite: false,
            created_at: Some(1),
            updated_at: Some(1),
            password_changed_at: None,
            totp: None,
            tags: Vec::new(),
            card: None,
            password_history: Vec::new(),
        }
    }

    fn sample_entries() -> Vec<Entry> {
        vec![
            login("b", "Beta", "beta", "sandi-beta", "https://example.com/masuk", false),
            login("a", "Alpha", "alpha", "sandi-alpha", "https://login.example.com/masuk", false),
            login("f", "Zeta", "zeta", "sandi-zeta", "https://lain.id", true),
            login("c", "Gamma", "gamma", "sandi-gamma", "https://example.com", false),
            catatan("n", "Catatan", "isi catatan"),
        ]
    }

    fn write_envelope_file(dir: &Path, file: &str, master: &str, entries: Vec<Entry>) {
        write_envelope_file_named(dir, file, master, entries, true);
    }

    fn write_envelope_file_named(
        dir: &Path,
        file: &str,
        master: &str,
        entries: Vec<Entry>,
        create_dir: bool,
    ) -> String {
        if create_dir {
            fs::create_dir_all(dir).unwrap();
        }
        let (base, dek) = Envelope::create(master, fast_cost(), &mut OsRandom).unwrap();
        let vault = Vault {
            schema: SCHEMA_VERSION,
            entries,
            settings: VaultSettings::default(),
        };
        let sealed = base.seal_payload(&dek, &vault, &mut OsRandom).unwrap();
        let json = sealed.to_json().unwrap();
        fs::write(dir.join(file), &json).unwrap();
        json
    }

    fn setup(entries: Vec<Entry>) -> (tempfile::TempDir, std::path::PathBuf) {
        let tmp = tempdir().unwrap();
        let dir = tmp.path().join("data");
        write_envelope_file(&dir, "vault.json", MASTER, entries);
        (tmp, dir)
    }

    fn candidate_tuples(ok: &AutofillUnlockOk) -> Vec<(String, String, String)> {
        ok.entries
            .iter()
            .map(|item| (item.id.clone(), item.title.clone(), item.username.clone()))
            .collect()
    }

    #[test]
    fn unlock_benar_mengembalikan_token_32_hex_dan_kandidat_login_sesuai_urutan() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();

        let ok = session.unlock(&dir, MASTER, "example.com", NOW).unwrap();
        assert_eq!(ok.token.len(), 32);
        assert!(ok.token.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
        assert!(!ok.site_mismatch);
        assert_eq!(
            candidate_tuples(&ok),
            vec![
                ("a".to_string(), "Alpha".to_string(), "alpha".to_string()),
                ("b".to_string(), "Beta".to_string(), "beta".to_string()),
                ("c".to_string(), "Gamma".to_string(), "gamma".to_string()),
            ]
        );
        assert_eq!(
            ok.entries[0],
            AutofillCandidate {
                id: "a".to_string(),
                title: "Alpha".to_string(),
                username: "alpha".to_string(),
            }
        );

        let all = session.unlock(&dir, MASTER, "", NOW).unwrap();
        assert!(!all.site_mismatch);
        assert_eq!(
            candidate_tuples(&all),
            vec![
                ("f".to_string(), "Zeta".to_string(), "zeta".to_string()),
                ("a".to_string(), "Alpha".to_string(), "alpha".to_string()),
                ("b".to_string(), "Beta".to_string(), "beta".to_string()),
                ("c".to_string(), "Gamma".to_string(), "gamma".to_string()),
            ]
        );

        let mismatched = session.unlock(&dir, MASTER, "tidak-cocok.id", NOW).unwrap();
        assert!(mismatched.site_mismatch);
        assert_eq!(candidate_tuples(&mismatched).len(), 4);
        assert!(candidate_tuples(&mismatched).iter().all(|(id, _, _)| id != "n"));
    }

    #[test]
    fn unlock_sandi_salah_invalid_credentials() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();
        assert_eq!(
            session.unlock(&dir, WRONG, "", NOW),
            Err(AutofillError::InvalidCredentials)
        );
    }

    #[test]
    fn throttle_pola_sama_dengan_session() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();
        let mut now = NOW;

        for _ in 0..3 {
            assert_eq!(
                session.unlock(&dir, WRONG, "", now),
                Err(AutofillError::InvalidCredentials)
            );
        }
        assert_eq!(
            session.unlock(&dir, MASTER, "", now),
            Err(AutofillError::TooManyAttempts(2))
        );
        assert_eq!(
            session.unlock(&dir, MASTER, "", now + 1),
            Err(AutofillError::TooManyAttempts(2))
        );
        assert_eq!(
            session.unlock(&dir, MASTER, "", now + 1_000),
            Err(AutofillError::TooManyAttempts(1))
        );
        assert_eq!(
            session.unlock(&dir, MASTER, "", now + 1_999),
            Err(AutofillError::TooManyAttempts(1))
        );
        now += 2_000;

        let expected_delays = [4_000u64, 8_000, 16_000, 30_000, 30_000];
        for delay in expected_delays {
            assert_eq!(
                session.unlock(&dir, WRONG, "", now),
                Err(AutofillError::InvalidCredentials)
            );
            assert_eq!(
                session.unlock(&dir, MASTER, "", now),
                Err(AutofillError::TooManyAttempts(delay / 1000))
            );
            now += delay;
        }

        session.unlock(&dir, MASTER, "", now).unwrap();
        assert_eq!(
            session.unlock(&dir, WRONG, "", now),
            Err(AutofillError::InvalidCredentials)
        );
        session.unlock(&dir, MASTER, "", now).unwrap();
    }

    #[test]
    fn ttl_60000ms_batas_persis() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();

        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        let filled = session.fill(&ok.token, "b", NOW + 59_999).unwrap();
        assert_eq!(
            filled,
            AutofillFillOk {
                username: "beta".to_string(),
                password: "sandi-beta".to_string(),
            }
        );

        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        assert_eq!(
            session.fill(&ok.token, "b", NOW + 60_000),
            Err(AutofillError::SessionExpired)
        );
    }

    #[test]
    fn fill_mengembalikan_kredensial_dan_mengonsumsi_token() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();
        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();

        let filled = session.fill(&ok.token, "a", NOW + 1).unwrap();
        assert_eq!(filled.username, "alpha");
        assert_eq!(filled.password, "sandi-alpha");
        assert_eq!(
            session.fill(&ok.token, "a", NOW + 1),
            Err(AutofillError::SessionExpired)
        );
    }

    #[test]
    fn fill_entry_bukan_login_atau_asing_mengonsumsi_token() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();

        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        assert_eq!(
            session.fill(&ok.token, "n", NOW),
            Err(AutofillError::SessionExpired)
        );
        assert_eq!(
            session.fill(&ok.token, "b", NOW),
            Err(AutofillError::SessionExpired)
        );

        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        assert_eq!(
            session.fill(&ok.token, "tidak-ada", NOW),
            Err(AutofillError::SessionExpired)
        );
        assert_eq!(
            session.fill(&ok.token, "a", NOW),
            Err(AutofillError::SessionExpired)
        );

        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        assert_eq!(
            session.fill("token-salah", "a", NOW),
            Err(AutofillError::SessionExpired)
        );
        assert!(session.fill(&ok.token, "a", NOW).is_ok());
    }

    #[test]
    fn fill_bisa_mengambil_login_yang_tidak_cocok_domain() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();
        let ok = session.unlock(&dir, MASTER, "example.com", NOW).unwrap();
        assert!(
            candidate_tuples(&ok)
                .iter()
                .all(|(id, _, _)| id != "f")
        );
        let filled = session.fill(&ok.token, "f", NOW + 1).unwrap();
        assert_eq!(filled.username, "zeta");
        assert_eq!(filled.password, "sandi-zeta");
    }

    #[test]
    fn cancel_dan_cancel_active_idempoten() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();

        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        session.cancel("token-lain");
        session.cancel("");
        assert!(session.fill(&ok.token, "a", NOW).is_ok());

        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        session.cancel(&ok.token);
        session.cancel(&ok.token);
        assert_eq!(
            session.fill(&ok.token, "a", NOW),
            Err(AutofillError::SessionExpired)
        );

        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        session.cancel_active();
        session.cancel_active();
        assert_eq!(
            session.fill(&ok.token, "a", NOW),
            Err(AutofillError::SessionExpired)
        );
    }

    #[test]
    fn unlock_baru_mengganti_sesi_lama() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();

        let first = session.unlock(&dir, MASTER, "example.com", NOW).unwrap();
        let second = session.unlock(&dir, MASTER, "", NOW).unwrap();
        assert_ne!(first.token, second.token);
        assert_eq!(
            session.fill(&first.token, "a", NOW),
            Err(AutofillError::SessionExpired)
        );
        let filled = session.fill(&second.token, "f", NOW).unwrap();
        assert_eq!(filled.username, "zeta");
        assert_eq!(filled.password, "sandi-zeta");
    }

    #[test]
    fn fallback_backup_saat_primary_rusak_tanpa_menulis_berkas() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path().join("data");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("vault.json"), b"bukan json").unwrap();
        let backup_json = write_envelope_file_named(
            &dir,
            "vault.bak.json",
            MASTER,
            sample_entries(),
            false,
        );

        let session = AutofillSession::new();
        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        assert_eq!(candidate_tuples(&ok).len(), 4);
        assert_eq!(fs::read(dir.join("vault.json")).unwrap(), b"bukan json");
        assert_eq!(
            fs::read_to_string(dir.join("vault.bak.json")).unwrap(),
            backup_json
        );
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);

        let dir2 = tmp.path().join("kedua");
        write_envelope_file(&dir2, "vault.json", WRONG, sample_entries());
        write_envelope_file_named(&dir2, "vault.bak.json", MASTER, sample_entries(), false);
        let ok = session.unlock(&dir2, MASTER, "", NOW).unwrap();
        assert_eq!(candidate_tuples(&ok).len(), 4);
    }

    #[test]
    fn folder_tanpa_envelope_storage_failed_tanpa_menulis() {
        let tmp = tempdir().unwrap();
        let kosong = tmp.path().join("kosong");
        fs::create_dir_all(&kosong).unwrap();
        let session = AutofillSession::new();
        assert_eq!(
            session.unlock(&kosong, MASTER, "", NOW),
            Err(AutofillError::StorageFailed)
        );
        assert_eq!(fs::read_dir(&kosong).unwrap().count(), 0);

        let rusak = tmp.path().join("rusak");
        fs::create_dir_all(&rusak).unwrap();
        fs::write(rusak.join("vault.json"), b"{}").unwrap();
        assert_eq!(
            session.unlock(&rusak, MASTER, "", NOW),
            Err(AutofillError::StorageFailed)
        );
        assert_eq!(fs::read_dir(&rusak).unwrap().count(), 1);

        let tidak_ada = tmp.path().join("tidak-ada");
        assert_eq!(
            session.unlock(&tidak_ada, MASTER, "", NOW),
            Err(AutofillError::StorageFailed)
        );
        assert!(!tidak_ada.exists());
    }

    #[test]
    fn entri_rahasia_di_zeroize_saat_sesi_dibuang() {
        fn assert_zeroize_on_drop<T: zeroize::ZeroizeOnDrop>() {}
        fn assert_send_sync<T: Send + Sync>() {}
        assert_zeroize_on_drop::<Entry>();
        assert_zeroize_on_drop::<super::ActiveSession>();
        assert_send_sync::<AutofillSession>();

        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();
        let ok = session.unlock(&dir, MASTER, "", NOW).unwrap();
        session.cancel_active();
        assert_eq!(
            session.fill(&ok.token, "a", NOW),
            Err(AutofillError::SessionExpired)
        );
    }

    #[test]
    fn bentuk_json_sukses_camel_case() {
        let ok = AutofillUnlockOk {
            token: "abc".to_string(),
            entries: vec![AutofillCandidate {
                id: "a".to_string(),
                title: "Alpha".to_string(),
                username: "alpha".to_string(),
            }],
            site_mismatch: true,
        };
        assert_eq!(
            serde_json::to_value(&ok).unwrap(),
            serde_json::json!({
                "token": "abc",
                "entries": [{"id": "a", "title": "Alpha", "username": "alpha"}],
                "siteMismatch": true,
            })
        );
        let fill = AutofillFillOk {
            username: "alpha".to_string(),
            password: "rahasia".to_string(),
        };
        assert_eq!(
            serde_json::to_value(&fill).unwrap(),
            serde_json::json!({"username": "alpha", "password": "rahasia"})
        );
    }

    #[test]
    fn trait_autofill_control_dipanggil_lewat_dyn() {
        let (_tmp, dir) = setup(sample_entries());
        let session = AutofillSession::new();
        let control: &dyn AutofillControl = &session;
        let ok = control.unlock(&dir, MASTER, "", NOW).unwrap();
        assert_eq!(control.fill(&ok.token, "a", NOW).unwrap().username, "alpha");
        control.cancel("tidak-ada");
        control.cancel_active();
    }

    #[test]
    fn global_autofill_mengembalikan_instance_yang_sama() {
        let first = global_autofill();
        let second = global_autofill();
        assert!(std::sync::Arc::ptr_eq(&first, &second));
    }
}
