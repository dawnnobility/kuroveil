use std::collections::{BTreeMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use secrecy::ExposeSecret;
use serde_json::json;
use vault_core::PasswordOptions;
use vault_core::VaultError;
use vault_core::constants::{
    BACKGROUND_GRACE_MS, BACKUP_MAX_BYTES, CLIPBOARD_CLEAR_MS, IDLE_LOCK_MS, IMPORT_MAX_BYTES,
    KDF_FLOOR_M_KIB, KDF_FLOOR_T,
};
use vault_core::crypto::KdfCost;
use vault_core::envelope::Envelope;
use vault_core::key::RandomSource;
use vault_core::model::{
    CardFields, Entry, EntryFilter, EntryInput, EntryKind, EntrySort, SecretField, SyncConfig,
    Tombstone, TotpChange, TotpInput, Vault, VaultSettings,
};
use vault_core::sync::{
    ConnectCode, auth_hash, auth_key, format_connect_code, wrap_hash,
};
use vault_core::throttle::UnlockThrottle;
use zeroize::Zeroizing;

use crate::{
    BackupCheck, Clock, CommandError, CoreStatus, Engine, EnvelopeCandidate, HostState,
    ImportPreview, ImportResult, KdfChoice, Prepared, PreparedWrite, RestoreMode, RestoreOutcome,
    SYNC_MAX_ATTEMPTS, SyncAction, SyncHttpMethod, SyncHttpRequest, SyncMeta, SyncReply, SyncStatus,
    WrapChoice, parse_backup_envelope, parse_otpauth, sanitize_backup_name,
};

const MASTER: &str = "KataSandiInduk!1";
const NEW_MASTER: &str = "KataSandiBaru!2";
const WRONG_MASTER: &str = "KataSandiSalah!3";
const CSV_SATU: &[u8] = b"name,username,password,url\nGitHub,budi,rahasia123,https://github.com\n";
const CSV_NEW: &[u8] = b"title,username,password\nBaru,citra,kedua\n";
const CSV_DUA_BARU: &[u8] = b"title,username,password\nBaru,citra,kedua\nLain,budi,ketiga\n";
const CSV_DUPLIKAT: &[u8] =
    b"title,username,password,notes,url\nBank,budi,pertama,,\nBaru,citra,kedua,Kerja,\nKosong,,,,\n";

#[derive(Default)]
struct TestRng {
    next: u8,
}

impl TestRng {
    fn with_seed(seed: u8) -> Self {
        Self { next: seed }
    }
}

impl RandomSource for TestRng {
    fn fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), VaultError> {
        for byte in dest.iter_mut() {
            self.next = self.next.wrapping_add(1);
            *byte = self.next;
        }
        Ok(())
    }
}

struct TestClock {
    now: AtomicU64,
    mono: AtomicU64,
}

impl TestClock {
    fn new(start_ms: u64) -> Self {
        Self {
            now: AtomicU64::new(start_ms),
            mono: AtomicU64::new(0),
        }
    }

    fn set_now(&self, now_ms: u64) {
        self.now.store(now_ms, Ordering::SeqCst);
    }

    fn advance(&self, delta_ms: u64) {
        self.now.fetch_add(delta_ms, Ordering::SeqCst);
        self.mono.fetch_add(delta_ms, Ordering::SeqCst);
    }
}

impl Clock for TestClock {
    fn now_ms(&self) -> u64 {
        self.now.load(Ordering::SeqCst)
    }

    fn monotonic_ms(&self) -> u64 {
        self.mono.load(Ordering::SeqCst)
    }
}

fn cost_kecil() -> KdfCost {
    KdfCost {
        m_cost_kib: KDF_FLOOR_M_KIB,
        t_cost: KDF_FLOOR_T,
        p_cost: 1,
    }
}

fn engine(kdf: KdfChoice, clock: Arc<TestClock>) -> Engine {
    Engine::new(clock, Box::<TestRng>::default(), kdf)
}

fn test_engine(clock: Arc<TestClock>) -> Engine {
    engine(KdfChoice::Fixed(cost_kecil()), clock)
}

fn buat_dan_commit(engine: &mut Engine, throttle: &mut UnlockThrottle) -> String {
    let prepared = engine
        .create_vault(
            MASTER,
            &mut HostState {
                has_vault: false,
                candidates: &[],
                throttle,
                sync_meta: None,
            },
        )
        .unwrap();
    let Prepared::Write(write) = prepared else {
        panic!("harus Write");
    };
    let envelope_json = write.envelope_json.clone();
    engine.commit_write(write.tx_id, throttle).unwrap();
    envelope_json
}

fn input_login(title: &str, username: &str, password: &str) -> EntryInput {
    EntryInput {
        id: None,
        kind: EntryKind::Login,
        title: title.to_string(),
        username: username.to_string(),
        password: password.to_string(),
        notes: String::new(),
        url: String::new(),
        favorite: false,
        totp: TotpChange::Keep,
        tags: Vec::new(),
        card: None,
    }
}

fn input_card(title: &str) -> EntryInput {
    EntryInput {
        id: None,
        kind: EntryKind::Card,
        title: title.to_string(),
        username: String::new(),
        password: String::new(),
        notes: String::new(),
        url: String::new(),
        favorite: false,
        totp: TotpChange::Keep,
        tags: Vec::new(),
        card: Some(CardFields {
            holder: "Budi Santoso".to_string(),
            number: "4111 1111 1111 1111".to_string(),
            expiry: "12/30".to_string(),
            security_code: "123".to_string(),
        }),
    }
}

fn write_dari<T>(prepared: Prepared<T>) -> PreparedWrite<T> {
    match prepared {
        Prepared::Write(write) => write,
        Prepared::Unchanged(_) => panic!("harus Write"),
    }
}

fn opsi_sandi(length: usize) -> PasswordOptions {
    PasswordOptions {
        length,
        lowercase: true,
        uppercase: true,
        digits: true,
        symbols: true,
    }
}

#[test]
fn create_simpan_lalu_buka_dan_kunci() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle, sync_meta: None };
    let prepared = engine.create_vault("KataSandiInduk!1", &mut host).unwrap();
    let Prepared::Write(write) = prepared else { panic!("harus Write") };
    assert_eq!(write.result, CoreStatus { has_vault: true, unlocked: false });
    let envelope_json = write.envelope_json.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: true });
    engine.lock().unwrap();
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: false });

    let env = Envelope::from_json(&envelope_json).unwrap();
    let candidates = [EnvelopeCandidate { envelope: env, from_backup: false }];
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle, sync_meta: None };
    let outcome = engine.unlock("KataSandiInduk!1", &mut host).unwrap();
    assert!(!outcome.restored_from_backup);
    assert!(outcome.restore_envelope_json.is_none());
}

#[test]
fn export_dek_base64_dan_vault_id_mengikuti_status_sesi() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    assert_eq!(engine.export_dek_base64().unwrap_err().code, "LOCKED");
    assert_eq!(engine.vault_id().unwrap_err().code, "LOCKED");

    let envelope_json = buat_dan_commit(&mut engine, &mut throttle);
    let envelope = Envelope::from_json(&envelope_json).unwrap();
    assert_eq!(engine.vault_id().unwrap(), envelope.vault_id);
    let dek = engine.export_dek_base64().unwrap();
    assert_eq!(dek.expose_secret().len(), 44);

    engine.lock().unwrap();
    assert_eq!(engine.export_dek_base64().unwrap_err().code, "LOCKED");
    assert_eq!(engine.vault_id().unwrap_err().code, "LOCKED");
}

#[test]
fn create_dibatalkan_tidak_membuka_sesi() {
    let mut engine = test_engine(Arc::new(TestClock::new(1_000)));
    let mut throttle = UnlockThrottle::new();
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle, sync_meta: None };
    let Prepared::Write(write) = engine.create_vault("KataSandiInduk!1", &mut host).unwrap() else {
        panic!("harus Write");
    };
    engine.abort_write(write.tx_id);
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: false });
}

#[test]
fn unlock_dari_kandidat_cadangan_mengembalikan_envelope_pemulihan() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle, sync_meta: None };
    let Prepared::Write(write) = engine.create_vault("KataSandiInduk!1", &mut host).unwrap() else {
        panic!("harus Write");
    };
    let envelope_json = write.envelope_json.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    engine.lock().unwrap();

    let env = Envelope::from_json(&envelope_json).unwrap();
    let candidates = [EnvelopeCandidate { envelope: env, from_backup: true }];
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle, sync_meta: None };
    let outcome = engine.unlock("KataSandiInduk!1", &mut host).unwrap();
    assert!(outcome.restored_from_backup);
    assert_eq!(outcome.restore_envelope_json, Some(envelope_json));
}

#[test]
fn commit_dengan_tx_id_salah_ditolak_tanpa_mengubah_sesi() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle, sync_meta: None };
    let Prepared::Write(write) = engine.create_vault("KataSandiInduk!1", &mut host).unwrap() else {
        panic!("harus Write");
    };
    let error = engine.commit_write(write.tx_id + 1, &mut throttle).unwrap_err();
    assert_eq!(error.code, "INTERNAL");
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: false });
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: true });
}

#[test]
fn lock_dan_background_mengaktifkan_permintaan_bersihkan_klip_hanya_saat_sewa_aktif() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    let envelope_json = buat_dan_commit(&mut engine, &mut throttle);
    let env = Envelope::from_json(&envelope_json).unwrap();
    let candidates = [EnvelopeCandidate { envelope: env, from_backup: false }];
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle, sync_meta: None };
    engine.unlock(MASTER, &mut host).unwrap();
    engine.lock().unwrap();
    assert!(!engine.take_clipboard_clear_request());

    // Dengan sewa aktif: lock meminta pembersihan satu kali.
    engine.unlock(MASTER, &mut host).unwrap();
    let payload = engine.prepare_copy_generated("rahasia").unwrap();
    assert_eq!(payload.as_str(), "rahasia");
    engine.confirm_clipboard_write();
    engine.lock().unwrap();
    assert!(engine.take_clipboard_clear_request());
    assert!(!engine.take_clipboard_clear_request());

    // Dengan sewa aktif: latar yang melewati grace meminta pembersihan satu kali saat kembali.
    engine.unlock(MASTER, &mut host).unwrap();
    assert_eq!(
        engine.prepare_copy_generated("rahasia").unwrap().as_str(),
        "rahasia"
    );
    engine.confirm_clipboard_write();
    engine.on_background();
    clock.advance(BACKGROUND_GRACE_MS);
    engine.on_foreground();
    assert!(engine.take_clipboard_clear_request());
    assert!(!engine.take_clipboard_clear_request());
}

#[test]
fn unlock_menolak_kandidat_kosong_dan_mencatat_kegagalan_throttle() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    let empty: [EnvelopeCandidate; 0] = [];
    {
        let mut host = HostState { has_vault: false, candidates: &empty, throttle: &mut throttle, sync_meta: None };
        let error = engine.unlock(MASTER, &mut host).unwrap_err();
        assert_eq!(error.code, "NOT_FOUND");
    }
    {
        let mut host = HostState { has_vault: true, candidates: &empty, throttle: &mut throttle, sync_meta: None };
        let error = engine.unlock(MASTER, &mut host).unwrap_err();
        assert_eq!(error.code, "INVALID_CREDENTIALS");
    }

    let envelope_json = buat_dan_commit(&mut engine, &mut throttle);
    engine.lock().unwrap();
    let env = Envelope::from_json(&envelope_json).unwrap();
    let candidates = [EnvelopeCandidate { envelope: env, from_backup: false }];
    for _ in 0..3 {
        let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle, sync_meta: None };
        let error = engine.unlock("KataSandiSalah!1", &mut host).unwrap_err();
        assert_eq!(error.code, "INVALID_CREDENTIALS");
    }
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle, sync_meta: None };
    let error = engine.unlock(MASTER, &mut host).unwrap_err();
    assert_eq!(error.code, "TOO_MANY_ATTEMPTS");
    assert_eq!(error.retry_after_seconds, Some(2));
    assert!(!engine.status(true).unlocked);
}

#[test]
fn pending_write_menolak_penulisan_lain_dan_abort_salah_tidak_menghapusnya() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle, sync_meta: None };
    let Prepared::Write(first) = engine.create_vault(MASTER, &mut host).unwrap() else {
        panic!("harus Write");
    };
    let error = engine.create_vault(MASTER, &mut host).unwrap_err();
    assert_eq!(error.code, "SYNC_BUSY");
    engine.abort_write(first.tx_id + 1);
    engine.commit_write(first.tx_id, &mut throttle).unwrap();
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: true });
}

#[test]
fn kunci_idle_dan_latar_mengikuti_batas_waktu() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);

    clock.set_now(1_000 + IDLE_LOCK_MS - 1);
    assert!(engine.touch(true).unlocked);
    clock.advance(IDLE_LOCK_MS - 1);
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: true });
    clock.advance(1);
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: false });

    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    engine.on_background();
    clock.advance(BACKGROUND_GRACE_MS - 1);
    engine.on_foreground();
    assert!(engine.status(true).unlocked);
    engine.on_background();
    clock.advance(BACKGROUND_GRACE_MS);
    engine.housekeeping();
    assert_eq!(engine.status(true), CoreStatus { has_vault: true, unlocked: false });
}

#[test]
fn simpan_entri_baru_menjadi_write_dan_terlihat_setelah_commit() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);

    let write = write_dari(
        engine
            .save_entry(input_login("GitHub", "budi", "rahasia123"))
            .unwrap(),
    );
    assert_eq!(write.tx_id, 2);
    assert_eq!(write.result.title, "GitHub");
    assert_eq!(write.result.username, "budi");
    let saved_envelope = Envelope::from_json(&write.envelope_json).unwrap();
    assert!(engine
        .list_entries(EntryFilter::All, EntrySort::TitleAsc)
        .unwrap()
        .is_empty());

    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    let listed = engine
        .list_entries(EntryFilter::All, EntrySort::TitleAsc)
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].title, "GitHub");
    let id = listed[0].id.clone();

    // Envelope yang diserahkan ke host berisi entri baru setelah dibuka ulang.
    engine.lock().unwrap();
    let candidates = [EnvelopeCandidate { envelope: saved_envelope, from_backup: false }];
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle, sync_meta: None };
    engine.unlock(MASTER, &mut host).unwrap();
    assert_eq!(
        engine
            .list_entries(EntryFilter::All, EntrySort::TitleAsc)
            .unwrap()[0]
            .id,
        id
    );

    let write = write_dari(engine.set_favorite(&id, true).unwrap());
    assert!(write.result.favorite);
    assert!(!engine
        .list_entries(EntryFilter::All, EntrySort::TitleAsc)
        .unwrap()[0]
        .favorite);
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert!(engine
        .list_entries(EntryFilter::All, EntrySort::TitleAsc)
        .unwrap()[0]
        .favorite);

    assert_eq!(engine.delete_entry(&id).unwrap_err().code, "VERIFICATION_REQUIRED");
    engine.grant_secret(&id).unwrap();
    let write = write_dari(engine.delete_entry(&id).unwrap());
    let () = write.result;
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert!(engine
        .list_entries(EntryFilter::All, EntrySort::TitleAsc)
        .unwrap()
        .is_empty());
}

#[test]
fn perintah_tulis_kedua_saat_menunggu_commit_ditolak_sync_busy() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);

    let first = write_dari(
        engine
            .save_entry(input_login("GitHub", "budi", "rahasia123"))
            .unwrap(),
    );
    let error = engine
        .save_entry(input_login("Kedua", "sari", "rahasia456"))
        .unwrap_err();
    assert_eq!(error.code, "SYNC_BUSY");
    let error = engine.save_settings(VaultSettings::default()).unwrap_err();
    assert_eq!(error.code, "SYNC_BUSY");
    engine.abort_write(first.tx_id);

    let second = write_dari(
        engine
            .save_entry(input_login("Kedua", "sari", "rahasia456"))
            .unwrap(),
    );
    engine.commit_write(second.tx_id, &mut throttle).unwrap();
    let listed = engine
        .list_entries(EntryFilter::All, EntrySort::TitleAsc)
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].title, "Kedua");
}

#[test]
fn salin_rahasia_baru_aktif_setelah_konfirmasi() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    let write = write_dari(
        engine
            .save_entry(input_login("GitHub", "budi", "rahasia123"))
            .unwrap(),
    );
    let id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    engine.grant_secret(&id).unwrap();

    let payload = engine
        .prepare_copy_secret(&id, SecretField::Password)
        .unwrap();
    assert_eq!(payload.as_str(), "rahasia123");
    clock.advance(21_000);
    engine.housekeeping();
    assert!(!engine.take_clipboard_clear_request());

    engine.confirm_clipboard_write();
    clock.advance(21_000);
    engine.housekeeping();
    assert!(engine.take_clipboard_clear_request());
    engine.housekeeping();
    assert!(!engine.take_clipboard_clear_request());
}

#[test]
fn konfirmasi_salin_setelah_sesi_terkunci_meminta_pembersihan_tanpa_sewa() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    let envelope_json = buat_dan_commit(&mut engine, &mut throttle);

    // Sesi dikunci eksplisit di antara prepare dan confirm.
    engine.prepare_copy_generated("rahasia-klip").unwrap();
    engine.lock().unwrap();
    assert!(!engine.take_clipboard_clear_request());
    engine.confirm_clipboard_write();
    assert!(engine.take_clipboard_clear_request());
    assert!(!engine.take_clipboard_clear_request());

    // Sesi terkunci sendiri karena diam di antara prepare dan confirm.
    buka_dengan(&mut engine, &mut throttle, &envelope_json, MASTER);
    engine.prepare_copy_generated("rahasia-klip").unwrap();
    clock.advance(IDLE_LOCK_MS);
    engine.confirm_clipboard_write();
    assert!(engine.take_clipboard_clear_request());
    assert!(!engine.take_clipboard_clear_request());

    // Tidak ada sewa klip yang tercatat setelah konfirmasi saat terkunci.
    buka_dengan(&mut engine, &mut throttle, &envelope_json, MASTER);
    clock.advance(CLIPBOARD_CLEAR_MS + 1);
    engine.housekeeping();
    assert!(!engine.take_clipboard_clear_request());
}

#[test]
fn prepare_salin_tidak_pernah_mengaktifkan_lease_saat_rahasia_terkunci() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    let write = write_dari(
        engine
            .save_entry(input_login("GitHub", "budi", "rahasia123"))
            .unwrap(),
    );
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    let id = write.result.id.clone();
    engine.lock().unwrap();

    let errors = [
        engine
            .prepare_copy_secret(&id, SecretField::Password)
            .unwrap_err(),
        engine.prepare_copy_username(&id).unwrap_err(),
        engine.prepare_copy_url(&id).unwrap_err(),
        engine.prepare_copy_generated("abc").unwrap_err(),
        engine.prepare_copy_generated("").unwrap_err(),
    ];
    for error in errors {
        assert_eq!(error.code, "LOCKED");
        assert_eq!(error.message, "Brankas terkunci.");
    }
    clock.advance(21_000);
    engine.housekeeping();
    assert!(!engine.take_clipboard_clear_request());
}

#[test]
fn salin_teks_generated_menolak_kosong_atau_lebih_dari_1024_karakter() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);

    let error = engine.prepare_copy_generated("").unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(error.message, "Teks yang disalin kosong atau terlalu panjang.");

    let error = engine.prepare_copy_generated(&"a".repeat(1025)).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(error.message, "Teks yang disalin kosong atau terlalu panjang.");

    let batas = engine.prepare_copy_generated(&"a".repeat(1024)).unwrap();
    assert_eq!(batas.as_str(), "a".repeat(1024));

    let unicode = "é".repeat(1024);
    assert_eq!(
        engine.prepare_copy_generated(&unicode).unwrap().as_str(),
        unicode
    );
    let error = engine.prepare_copy_generated(&"é".repeat(1025)).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
}

#[test]
fn generator_dan_parse_otpauth_memakai_aturan_core() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);

    let password = engine.generate_password(opsi_sandi(20)).unwrap();
    assert_eq!(password.chars().count(), 20);
    let phrase = engine.generate_passphrase(6).unwrap();
    let words: Vec<&str> = phrase.split('-').collect();
    assert_eq!(words.len(), 6);
    assert!(words
        .iter()
        .all(|word| !word.is_empty() && word.chars().all(|c| c.is_ascii_lowercase())));

    let error = engine.generate_password(opsi_sandi(11)).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(error.message, "Panjang kata sandi harus 12–128 karakter.");
    let error = engine.generate_passphrase(3).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(error.message, "Jumlah kata harus 4–12.");

    let parsed = parse_otpauth(
        "otpauth://totp/Kuroveil:user?secret=JBSWY3DPEHPK3PXP&issuer=Kuroveil",
    )
    .unwrap();
    assert_eq!(parsed.secret, "JBSWY3DPEHPK3PXP");
    assert_eq!(parsed.algorithm, "SHA1");
    assert_eq!(parsed.digits, 6);
    assert_eq!(parsed.period, 30);
    let error = parse_otpauth("bukan tautan").unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(error.message, "Tautan otpauth:// tidak valid.");

    engine.lock().unwrap();
    assert_eq!(
        engine.generate_password(opsi_sandi(20)).unwrap_err().code,
        "LOCKED"
    );
    assert_eq!(engine.generate_passphrase(6).unwrap_err().code, "LOCKED");
}

#[test]
fn pengaturan_tersimpan_lewat_write_dan_health_report_terkunci_saat_locked() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    assert_eq!(engine.lock_settings().unwrap(), VaultSettings::default());

    let settings = VaultSettings {
        idle_lock_ms: 60_000,
        background_grace_ms: 15_000,
    };
    let write = write_dari(engine.save_settings(settings).unwrap());
    assert_eq!(write.result, settings);
    assert_eq!(engine.lock_settings().unwrap(), VaultSettings::default());
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(engine.lock_settings().unwrap(), settings);

    let invalid = VaultSettings {
        idle_lock_ms: 10_000,
        background_grace_ms: 15_000,
    };
    let error = engine.save_settings(invalid).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(engine.lock_settings().unwrap(), settings);

    let report = engine.health_report().unwrap();
    assert_eq!(report.total, 0);

    clock.set_now(1_000 + 59_999);
    assert!(engine.status(true).unlocked);
    clock.set_now(1_000 + 60_000);
    assert!(!engine.status(true).unlocked);
    assert_eq!(engine.health_report().unwrap_err().code, "LOCKED");
    assert_eq!(engine.lock_settings().unwrap_err().code, "LOCKED");
}

#[test]
fn salin_username_url_dan_generated_baru_aktif_setelah_konfirmasi() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    let mut input = input_login("Bank", "budi", "rahasia-bank");
    input.url = "https://bank.contoh.id/masuk".to_string();
    let write = write_dari(engine.save_entry(input).unwrap());
    let id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();

    assert_eq!(engine.prepare_copy_username(&id).unwrap().as_str(), "budi");
    assert_eq!(
        engine.prepare_copy_url(&id).unwrap().as_str(),
        "https://bank.contoh.id/masuk"
    );
    assert_eq!(
        engine.prepare_copy_generated("abc").unwrap().as_str(),
        "abc"
    );
    clock.advance(21_000);
    engine.housekeeping();
    assert!(!engine.take_clipboard_clear_request());

    engine.confirm_clipboard_write();
    clock.advance(21_000);
    engine.housekeeping();
    assert!(engine.take_clipboard_clear_request());
    assert!(!engine.take_clipboard_clear_request());
}

#[test]
fn prepare_copy_url_menolak_url_kosong_dan_entri_tak_ada() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    let write = write_dari(
        engine
            .save_entry(input_login("Bank", "budi", "rahasia123"))
            .unwrap(),
    );
    let id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();

    let error = engine.prepare_copy_url(&id).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(error.message, "Entri ini belum memiliki URL.");
    let error = engine.prepare_copy_url("tidak-ada").unwrap_err();
    assert_eq!(error.code, "ENTRY_NOT_FOUND");
    assert_eq!(error.message, "Entri tidak ditemukan.");
}

#[test]
fn entry_totp_butuh_verifikasi_dan_menghitung_kode_dalam_totp_view() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    let mut input = input_login("Surel", "budi", "rahasia-bank");
    input.totp = TotpChange::Set(TotpInput {
        secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ".to_string(),
        algorithm: "SHA1".to_string(),
        digits: 6,
        period: 30,
    });
    let write = write_dari(engine.save_entry(input).unwrap());
    assert!(write.result.has_totp);
    let id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();

    assert_eq!(
        engine.entry_totp(&id).unwrap_err().code,
        "VERIFICATION_REQUIRED"
    );
    engine.grant_secret(&id).unwrap();
    clock.set_now(59_000);
    let view = engine.entry_totp(&id).unwrap();
    assert_eq!(view.code, "287082");
    assert_eq!(view.seconds_remaining, 1);
    assert_eq!(
        serde_json::to_value(&view).unwrap(),
        serde_json::json!({"code": "287082", "secondsRemaining": 1})
    );

    let plain = write_dari(
        engine
            .save_entry(input_login("Tanpa 2FA", "sari", "rahasia"))
            .unwrap(),
    );
    let plain_id = plain.result.id.clone();
    engine.commit_write(plain.tx_id, &mut throttle).unwrap();
    engine.grant_secret(&plain_id).unwrap();
    let error = engine.entry_totp(&plain_id).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(error.message, "Entri ini tidak memiliki kode 2FA.");
}

#[test]
fn reveal_salin_dan_riwayat_mengikuti_izin_entri() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    let mut input = input_login("GitHub", "budi", "rahasia123");
    input.notes = "catatan".to_string();
    input.url = "https://github.com".to_string();
    let write = write_dari(engine.save_entry(input).unwrap());
    let id = write.result.id.clone();
    let meta = write.result.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();

    assert_eq!(
        engine.reveal(&id, SecretField::Password).unwrap_err().code,
        "VERIFICATION_REQUIRED"
    );
    assert_eq!(
        engine
            .prepare_copy_secret(&id, SecretField::Password)
            .unwrap_err()
            .code,
        "VERIFICATION_REQUIRED"
    );

    engine.grant_secret(&id).unwrap();
    assert_eq!(
        engine.reveal(&id, SecretField::Password).unwrap(),
        "rahasia123"
    );
    assert_eq!(engine.reveal(&id, SecretField::Notes).unwrap(), "catatan");
    let error = engine.reveal(&id, SecretField::CardNumber).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(
        error.message,
        "Rahasia ini tidak tersedia untuk entri tersebut."
    );
    assert_eq!(
        engine
            .prepare_copy_secret(&id, SecretField::Password)
            .unwrap()
            .as_str(),
        "rahasia123"
    );
    assert_eq!(
        engine.search_entries("budi", EntryFilter::All, EntrySort::TitleAsc).unwrap(),
        vec![meta]
    );
    assert!(engine.entry_history(&id).unwrap().is_empty());

    let mut update = input_login("GitHub", "budi", "rahasia456");
    update.id = Some(id.clone());
    update.notes = "catatan".to_string();
    update.url = "https://github.com".to_string();
    let write = write_dari(engine.save_entry(update).unwrap());
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    let history = engine.entry_history(&id).unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].password, "rahasia123");
    assert_eq!(history[0].replaced_at, 1_000);
}

#[test]
fn prepare_open_site_menormalkan_url_dan_menolak_jenis_lain() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);

    let mut login = input_login("Bank", "budi", "sandi");
    login.url = "contoh.id".to_string();
    let write = write_dari(engine.save_entry(login).unwrap());
    let login_id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(
        engine.prepare_open_site(&login_id).unwrap(),
        "https://contoh.id"
    );

    let write = write_dari(engine.save_entry(input_card("Kartu")).unwrap());
    let card_id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    let error = engine.prepare_open_site(&card_id).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(
        error.message,
        "Field ini tidak dipakai oleh jenis entri tersebut."
    );

    let mut ftp = input_login("FTP", "u", "p");
    ftp.url = "ftp://contoh.id".to_string();
    let write = write_dari(engine.save_entry(ftp).unwrap());
    let ftp_id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    let error = engine.prepare_open_site(&ftp_id).unwrap_err();
    assert_eq!(error.code, "INVALID_ENTRY");
    assert_eq!(error.message, "URL hanya boleh http atau https.");

    engine.lock().unwrap();
    assert_eq!(
        engine.prepare_open_site(&login_id).unwrap_err().code,
        "LOCKED"
    );
}

#[test]
fn verifikasi_kata_sandi_induk_memberi_izin_dan_throttle_milik_host() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    let write = write_dari(
        engine
            .save_entry(input_login("Bank", "budi", "rahasia-bank"))
            .unwrap(),
    );
    let id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();

    let candidates: [EnvelopeCandidate; 0] = [];
    for _ in 0..3 {
        let mut host = HostState {
            has_vault: true,
            candidates: &candidates,
            throttle: &mut throttle,
            sync_meta: None,
        };
        let error = engine
            .verify_master_password(&id, "KataSandiSalah!1", &mut host)
            .unwrap_err();
        assert_eq!(error.code, "INVALID_CREDENTIALS");
        assert_eq!(error.message, "Kata sandi induk salah atau berkas rusak.");
    }
    {
        let mut host = HostState {
            has_vault: true,
            candidates: &candidates,
            throttle: &mut throttle,
            sync_meta: None,
        };
        let error = engine.verify_master_password(&id, MASTER, &mut host).unwrap_err();
        assert_eq!(error.code, "TOO_MANY_ATTEMPTS");
        assert_eq!(error.retry_after_seconds, Some(2));
    }
    assert_eq!(
        engine.reveal(&id, SecretField::Password).unwrap_err().code,
        "VERIFICATION_REQUIRED"
    );

    clock.advance(2_001);
    {
        let mut host = HostState {
            has_vault: true,
            candidates: &candidates,
            throttle: &mut throttle,
            sync_meta: None,
        };
        engine.verify_master_password(&id, MASTER, &mut host).unwrap();
    }
    assert_eq!(
        engine.reveal(&id, SecretField::Password).unwrap(),
        "rahasia-bank"
    );

    engine.lock().unwrap();
    let mut host = HostState {
        has_vault: true,
        candidates: &candidates,
        throttle: &mut throttle,
        sync_meta: None,
    };
    assert_eq!(
        engine
            .verify_master_password(&id, MASTER, &mut host)
            .unwrap_err()
            .code,
        "LOCKED"
    );
}

#[test]
fn persiapan_verifikasi_dan_hibah_rahasia_memeriksa_sesi_dan_entri() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    let write = write_dari(
        engine
            .save_entry(input_login("Bank", "budi", "rahasia-bank"))
            .unwrap(),
    );
    let id = write.result.id.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();

    engine.ensure_unlocked().unwrap();
    engine.prepare_secret_verification(&id).unwrap();
    let error = engine.prepare_secret_verification("tidak-ada").unwrap_err();
    assert_eq!(error.code, "ENTRY_NOT_FOUND");
    assert_eq!(error.message, "Entri tidak ditemukan.");
    let error = engine.grant_secret("tidak-ada").unwrap_err();
    assert_eq!(error.code, "ENTRY_NOT_FOUND");
    engine.grant_secret(&id).unwrap();
    assert_eq!(
        engine.reveal(&id, SecretField::Password).unwrap(),
        "rahasia-bank"
    );

    engine.lock().unwrap();
    assert_eq!(
        engine
            .prepare_secret_verification(&id)
            .unwrap_err()
            .code,
        "LOCKED"
    );
    assert_eq!(engine.grant_secret(&id).unwrap_err().code, "LOCKED");
    let error = engine.ensure_unlocked().unwrap_err();
    assert_eq!(error.code, "LOCKED");
    assert_eq!(error.message, "Brankas terkunci.");
}

fn engine_seeded(kdf: KdfChoice, clock: Arc<TestClock>, seed: u8) -> Engine {
    Engine::new(clock, Box::new(TestRng::with_seed(seed)), kdf)
}

fn buat_dengan(engine: &mut Engine, throttle: &mut UnlockThrottle, master: &str) {
    let prepared = engine
        .create_vault(
            master,
            &mut HostState {
                has_vault: false,
                candidates: &[],
                throttle,
                sync_meta: None,
            },
        )
        .unwrap();
    let Prepared::Write(write) = prepared else {
        panic!("harus Write");
    };
    engine.commit_write(write.tx_id, throttle).unwrap();
}

fn siap() -> (Engine, Arc<TestClock>, UnlockThrottle) {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    buat_dan_commit(&mut engine, &mut throttle);
    (engine, clock, throttle)
}

fn host(throttle: &mut UnlockThrottle) -> HostState<'_> {
    HostState {
        has_vault: true,
        candidates: &[],
        throttle,
        sync_meta: None,
    }
}

fn ekspor(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    master: &str,
) -> Result<String, CommandError> {
    engine.export_backup(master, &mut host(throttle))
}

fn cek_cadangan(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    backup: &str,
    master: &str,
) -> Result<BackupCheck, CommandError> {
    engine.verify_backup(backup, master, &mut host(throttle))
}

fn pulihkan(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    backup: &str,
    master: &str,
    mode: RestoreMode,
) -> Result<Prepared<RestoreOutcome>, CommandError> {
    engine.restore_backup(backup, master, mode, &mut host(throttle))
}

fn terapkan_impor(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    token: &str,
    master: &str,
) -> Result<Prepared<ImportResult>, CommandError> {
    engine.apply_import(token, master, &mut host(throttle))
}

fn ganti_sandi(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    current: &str,
    new: &str,
) -> Result<Prepared<()>, CommandError> {
    engine.prepare_change_master_password(current, new, &mut host(throttle))
}

fn simpan(engine: &mut Engine, throttle: &mut UnlockThrottle, title: &str) -> String {
    let write = write_dari(
        engine
            .save_entry(input_login(title, "budi", "sandi-rahasia"))
            .unwrap(),
    );
    let id = write.result.id.clone();
    engine.commit_write(write.tx_id, throttle).unwrap();
    id
}

fn judul(engine: &mut Engine) -> Vec<String> {
    let mut titles: Vec<String> = engine
        .list_entries(EntryFilter::All, EntrySort::TitleAsc)
        .unwrap()
        .into_iter()
        .map(|meta| meta.title)
        .collect();
    titles.sort();
    titles
}

fn id_berjudul(engine: &mut Engine, title: &str) -> String {
    engine
        .list_entries(EntryFilter::All, EntrySort::TitleAsc)
        .unwrap()
        .into_iter()
        .find(|meta| meta.title == title)
        .expect("entri dengan judul tersebut harus ada")
        .id
}

fn buka_dengan(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    envelope_json: &str,
    master: &str,
) {
    let envelope = Envelope::from_json(envelope_json).unwrap();
    let candidates = [EnvelopeCandidate {
        envelope,
        from_backup: false,
    }];
    let mut host = HostState {
        has_vault: true,
        candidates: &candidates,
        throttle,
        sync_meta: None,
    };
    engine.unlock(master, &mut host).unwrap();
}

fn backup_entry(
    id: &str,
    title: &str,
    username: &str,
    password: &str,
    updated_at: Option<u64>,
) -> Entry {
    Entry {
        id: id.to_string(),
        kind: EntryKind::Login,
        title: title.to_string(),
        username: username.to_string(),
        password: password.to_string(),
        notes: String::new(),
        url: String::new(),
        favorite: false,
        created_at: Some(0),
        updated_at,
        password_changed_at: Some(0),
        totp: None,
        tags: Vec::new(),
        card: None,
        password_history: Vec::new(),
    }
}

fn backup_dari_vault(master_password: &str, vault: Vault) -> String {
    let mut envelope_rng = TestRng::with_seed(150);
    let (envelope, dek) = Envelope::create(master_password, cost_kecil(), &mut envelope_rng).unwrap();
    let mut payload_rng = TestRng::with_seed(180);
    envelope
        .seal_payload(&dek, &vault, &mut payload_rng)
        .unwrap()
        .to_json()
        .unwrap()
}

fn source_backup(master_password: &str, entries: &[(&str, &str, &str)]) -> String {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = engine_seeded(KdfChoice::Fixed(cost_kecil()), clock, 100);
    let mut throttle = UnlockThrottle::new();
    buat_dengan(&mut engine, &mut throttle, master_password);
    for (title, username, password) in entries {
        let write = write_dari(
            engine
                .save_entry(input_login(title, username, password))
                .unwrap(),
        );
        engine.commit_write(write.tx_id, &mut throttle).unwrap();
    }
    let mut host = HostState {
        has_vault: true,
        candidates: &[],
        throttle: &mut throttle,
        sync_meta: None,
    };
    engine.export_backup(master_password, &mut host).unwrap()
}

fn ubah_backup(json: &str, master_password: &str, f: impl FnOnce(&mut Vault)) -> String {
    let envelope = Envelope::from_json(json).unwrap();
    let (mut vault, dek) = envelope.unlock(master_password).unwrap();
    f(&mut vault);
    let mut rng = TestRng::with_seed(210);
    envelope
        .seal_payload(&dek, &vault, &mut rng)
        .unwrap()
        .to_json()
        .unwrap()
}

#[test]
fn nama_cadangan_dibersihkan_dan_envelope_rusak_ditolak() {
    assert_eq!(
        sanitize_backup_name("kuroveil-cadangan-20261229.json"),
        "kuroveil-cadangan-20261229.json"
    );
    assert_eq!(sanitize_backup_name("../../etc/passwd"), "etcpasswd.json");
    assert_eq!(sanitize_backup_name(""), "kuroveil-cadangan.json");
    assert_eq!(sanitize_backup_name("..."), "kuroveil-cadangan.json");
    assert_eq!(sanitize_backup_name("cadangan"), "cadangan.json");
    assert_eq!(sanitize_backup_name("a\\b/c:d"), "abcd.json");
    assert_eq!(
        sanitize_backup_name(&"a".repeat(100)),
        format!("{}.json", "a".repeat(80))
    );

    assert_eq!(
        parse_backup_envelope("bukan json").unwrap_err(),
        VaultError::InvalidBackup
    );
    assert_eq!(
        parse_backup_envelope("{}").unwrap_err(),
        VaultError::InvalidBackup
    );
    let too_big = "x".repeat(BACKUP_MAX_BYTES + 1);
    assert_eq!(
        parse_backup_envelope(&too_big).unwrap_err(),
        VaultError::InvalidBackup
    );
}

#[test]
fn impor_lebih_dari_batas_ditolak_import_too_large() {
    let (mut engine, _clock, _throttle) = siap();
    let bytes = vec![b'a'; IMPORT_MAX_BYTES + 1];
    let error = engine.preview_import(&bytes).unwrap_err();
    assert_eq!(error.code, "IMPORT_TOO_LARGE");
    assert_eq!(
        error.message,
        "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris."
    );
}

#[test]
fn impor_kosong_dan_json_rusak_ditolak_dengan_kode_tepat() {
    let (mut engine, _clock, _throttle) = siap();
    assert_eq!(engine.preview_import(&[]).unwrap_err().code, "IMPORT_EMPTY");
    assert_eq!(
        engine.preview_import(b"   \n").unwrap_err().code,
        "IMPORT_EMPTY"
    );
    assert_eq!(
        engine.preview_import(b"{rusak").unwrap_err().code,
        "IMPORT_UNSUPPORTED"
    );
    assert_eq!(
        engine.preview_import(b"bukan format impor").unwrap_err().code,
        "IMPORT_UNSUPPORTED"
    );
}

#[test]
fn impor_menghasilkan_preview_lalu_apply_menulis_sekali_dan_token_kedaluwarsa() {
    let (mut engine, _clock, mut throttle) = siap();
    let preview = engine.preview_import(CSV_SATU).unwrap();
    assert_eq!(
        preview,
        ImportPreview {
            token: preview.token.clone(),
            total_rows: 1,
            importable: 1,
            duplicates: 0,
            skipped: 0,
            totp_skipped: 0,
        }
    );
    assert_eq!(preview.token.len(), 32);
    assert!(
        preview
            .token
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    );
    assert_eq!(
        serde_json::to_value(&preview).unwrap(),
        json!({
            "token": preview.token,
            "totalRows": 1,
            "importable": 1,
            "duplicates": 0,
            "skipped": 0,
            "totpSkipped": 0,
        })
    );

    let write = write_dari(terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap());
    assert_eq!(
        write.result,
        ImportResult {
            imported: 1,
            skipped_duplicates: 0,
        }
    );
    assert_eq!(
        serde_json::to_value(&write.result).unwrap(),
        json!({"imported": 1, "skippedDuplicates": 0})
    );
    assert!(judul(&mut engine).is_empty());
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["GitHub"]);
    let id = id_berjudul(&mut engine, "GitHub");
    engine
        .verify_master_password(&id, MASTER, &mut host(&mut throttle))
        .unwrap();
    assert_eq!(
        engine.reveal(&id, SecretField::Password).unwrap(),
        "rahasia123"
    );
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
}

#[test]
fn apply_import_gagal_simpan_mempertahankan_token_tertunda() {
    let (mut engine, _clock, mut throttle) = siap();
    let preview = engine.preview_import(CSV_NEW).unwrap();
    let first = write_dari(terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap());
    engine.abort_write(first.tx_id);
    assert!(judul(&mut engine).is_empty());
    let second = write_dari(terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap());
    engine.commit_write(second.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Baru"]);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
}

#[test]
fn preview_import_baru_membatalkan_token_lama() {
    let (mut engine, _clock, mut throttle) = siap();
    let first = engine.preview_import(CSV_NEW).unwrap();
    let second = engine.preview_import(CSV_DUA_BARU).unwrap();
    assert_ne!(first.token, second.token);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &first.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
    engine.cancel_import(&first.token);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &second.token, WRONG_MASTER)
            .unwrap_err()
            .code,
        "INVALID_CREDENTIALS"
    );
    engine.cancel_import(&second.token);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &second.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
}

#[test]
fn preview_import_menghitung_duplikat_dan_menolak_masukan_rusak() {
    let (mut engine, clock, mut throttle) = siap();
    simpan(&mut engine, &mut throttle, "Bank");
    let own = ekspor(&mut engine, &mut throttle, MASTER).unwrap();

    let first = engine.preview_import(CSV_DUPLIKAT).unwrap();
    assert_eq!(first.total_rows, 3);
    assert_eq!(first.importable, 1);
    assert_eq!(first.duplicates, 1);
    assert_eq!(first.skipped, 1);
    assert_eq!(first.totp_skipped, 0);
    assert_eq!(
        first.total_rows,
        first.importable + first.duplicates + first.skipped + first.totp_skipped
    );

    let second = engine.preview_import(CSV_NEW).unwrap();
    assert_ne!(second.token, first.token);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &first.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );

    engine.cancel_import(&second.token);
    engine.cancel_import(&second.token);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &second.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
    assert_eq!(engine.preview_import(b"").unwrap_err().code, "IMPORT_EMPTY");
    assert_eq!(
        engine.preview_import(b"{rusak").unwrap_err().code,
        "IMPORT_UNSUPPORTED"
    );
    assert_eq!(
        engine
            .preview_import(&vec![b'x'; IMPORT_MAX_BYTES + 1])
            .unwrap_err()
            .code,
        "IMPORT_TOO_LARGE"
    );

    let third = engine.preview_import(CSV_NEW).unwrap();
    clock.set_now(1_000 + IDLE_LOCK_MS);
    assert_eq!(engine.preview_import(CSV_NEW).unwrap_err().code, "LOCKED");
    assert!(!engine.status(true).unlocked);
    buka_dengan(&mut engine, &mut throttle, &own, MASTER);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &third.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
}

#[test]
fn preview_import_terkunci_menolak_tanpa_token() {
    let mut engine = test_engine(Arc::new(TestClock::new(1_000)));
    let mut throttle = UnlockThrottle::new();
    assert_eq!(engine.preview_import(CSV_NEW).unwrap_err().code, "LOCKED");
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, "token-apa-saja", MASTER)
            .unwrap_err()
            .code,
        "LOCKED"
    );
}

#[test]
fn apply_import_token_salah_jeda_dan_abort_mempertahankan_token() {
    let (mut engine, clock, mut throttle) = siap();
    simpan(&mut engine, &mut throttle, "Bank");
    let own = ekspor(&mut engine, &mut throttle, MASTER).unwrap();

    let error = terapkan_impor(&mut engine, &mut throttle, "token-tidak-ada", MASTER).unwrap_err();
    assert_eq!(error.code, "IMPORT_SESSION_EXPIRED");
    assert_eq!(error.message, "Sesi impor sudah berakhir. Pilih ulang berkas.");

    let preview = engine.preview_import(CSV_NEW).unwrap();
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, "token-lain", MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
    for _ in 0..3 {
        let error = terapkan_impor(&mut engine, &mut throttle, &preview.token, WRONG_MASTER)
            .unwrap_err();
        assert_eq!(error.code, "INVALID_CREDENTIALS");
        assert_eq!(error.message, "Kata sandi induk salah atau berkas rusak.");
        assert_eq!(judul(&mut engine), vec!["Bank"]);
    }
    let error = terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap_err();
    assert_eq!(error.code, "TOO_MANY_ATTEMPTS");
    assert_eq!(error.retry_after_seconds, Some(2));

    clock.set_now(3_000);
    let first = write_dari(terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap());
    engine.abort_write(first.tx_id);
    assert_eq!(judul(&mut engine), vec!["Bank"]);
    let second = write_dari(terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap());
    engine.commit_write(second.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Bank", "Baru"]);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );

    let next = engine.preview_import(CSV_NEW).unwrap();
    engine.lock().unwrap();
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &next.token, MASTER)
            .unwrap_err()
            .code,
        "LOCKED"
    );
    buka_dengan(&mut engine, &mut throttle, &own, MASTER);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &next.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );

    let last = engine.preview_import(CSV_NEW).unwrap();
    clock.set_now(clock.now_ms() + IDLE_LOCK_MS);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &last.token, MASTER)
            .unwrap_err()
            .code,
        "LOCKED"
    );
    assert!(!engine.status(true).unlocked);
    buka_dengan(&mut engine, &mut throttle, &own, MASTER);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &last.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
}

#[test]
fn apply_import_menghitung_duplikat_baru_dan_semua_duplikat_tanpa_tulis() {
    let (mut engine, _clock, mut throttle) = siap();
    let preview = engine.preview_import(CSV_DUA_BARU).unwrap();
    assert_eq!(preview.importable, 2);
    let write = write_dari(engine.save_entry(input_login("Baru", "citra", "lokal")).unwrap());
    engine.commit_write(write.tx_id, &mut throttle).unwrap();

    let write = write_dari(terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap());
    assert_eq!(
        write.result,
        ImportResult {
            imported: 1,
            skipped_duplicates: 1,
        }
    );
    assert_eq!(judul(&mut engine), vec!["Baru"]);
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Baru", "Lain"]);
    let lain = id_berjudul(&mut engine, "Lain");
    engine
        .verify_master_password(&lain, MASTER, &mut host(&mut throttle))
        .unwrap();
    assert_eq!(
        engine.reveal(&lain, SecretField::Password).unwrap(),
        "ketiga"
    );
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );

    let (mut engine, _clock, mut throttle) = siap();
    let preview = engine.preview_import(CSV_NEW).unwrap();
    let write = write_dari(engine.save_entry(input_login("Baru", "citra", "lokal")).unwrap());
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    let Prepared::Unchanged(result) =
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap()
    else {
        panic!("harus Unchanged");
    };
    assert_eq!(
        result,
        ImportResult {
            imported: 0,
            skipped_duplicates: 1,
        }
    );
    assert_eq!(judul(&mut engine), vec!["Baru"]);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
    let follow_up = engine.save_entry(input_login("Sesudah", "a", "b")).unwrap();
    let write = write_dari(follow_up);
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Baru", "Sesudah"]);
}

#[test]
fn verifikasi_cadangan_menghitung_isi_dan_mencatat_gagal_sandi() {
    let (mut engine, clock, mut throttle) = siap();
    let bank = simpan(&mut engine, &mut throttle, "Bank");
    let own = ekspor(&mut engine, &mut throttle, MASTER).unwrap();
    let entries_before = judul(&mut engine);
    assert!(parse_backup_envelope(&own).is_ok());

    engine.lock().unwrap();
    assert_eq!(
        cek_cadangan(&mut engine, &mut throttle, &own, MASTER)
            .unwrap_err()
            .code,
        "LOCKED"
    );
    assert_eq!(
        cek_cadangan(&mut engine, &mut throttle, "{rusak", MASTER)
            .unwrap_err()
            .code,
        "LOCKED"
    );
    assert_eq!(
        ekspor(&mut engine, &mut throttle, MASTER)
            .unwrap_err()
            .code,
        "LOCKED"
    );
    buka_dengan(&mut engine, &mut throttle, &own, MASTER);

    for bad in [
        "bukan json".to_string(),
        "{}".to_string(),
        "x".repeat(BACKUP_MAX_BYTES + 1),
    ] {
        let error = cek_cadangan(&mut engine, &mut throttle, &bad, MASTER).unwrap_err();
        assert_eq!(error.code, "INVALID_BACKUP");
        assert_eq!(error.message, "Berkas cadangan tidak valid.");
    }
    let checked = cek_cadangan(&mut engine, &mut throttle, &own, MASTER).unwrap();
    assert_eq!(
        checked,
        BackupCheck {
            entries: 1,
            schema: 4,
            same_vault: true,
        }
    );
    assert_eq!(
        serde_json::to_value(&checked).unwrap(),
        json!({"entries": 1, "schema": 4, "sameVault": true})
    );
    assert_eq!(judul(&mut engine), entries_before);
    assert_eq!(
        engine
            .reveal(&bank, SecretField::Password)
            .unwrap_err()
            .code,
        "VERIFICATION_REQUIRED"
    );

    let other = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
    assert_eq!(
        cek_cadangan(&mut engine, &mut throttle, &other, NEW_MASTER).unwrap(),
        BackupCheck {
            entries: 1,
            schema: 4,
            same_vault: false,
        }
    );
    let legacy = ubah_backup(&own, MASTER, |vault| vault.schema = 2);
    assert_eq!(
        cek_cadangan(&mut engine, &mut throttle, &legacy, MASTER).unwrap(),
        BackupCheck {
            entries: 1,
            schema: 2,
            same_vault: true,
        }
    );

    clock.set_now(10_000);
    for _ in 0..3 {
        let error = cek_cadangan(&mut engine, &mut throttle, &own, WRONG_MASTER).unwrap_err();
        assert_eq!(error.code, "INVALID_CREDENTIALS");
    }
    assert_eq!(
        cek_cadangan(&mut engine, &mut throttle, &own, MASTER)
            .unwrap_err()
            .code,
        "TOO_MANY_ATTEMPTS"
    );
    clock.set_now(12_001);
    assert!(cek_cadangan(&mut engine, &mut throttle, &own, MASTER).is_ok());
    assert_eq!(
        engine
            .reveal(&bank, SecretField::Password)
            .unwrap_err()
            .code,
        "VERIFICATION_REQUIRED"
    );
    let t = clock.now_ms();
    clock.set_now(t + IDLE_LOCK_MS - 1);
    assert!(cek_cadangan(&mut engine, &mut throttle, &own, MASTER).is_ok());
    clock.set_now(clock.now_ms() + IDLE_LOCK_MS);
    assert!(!engine.status(true).unlocked);
}

#[test]
fn restore_merge_tanpa_perubahan_menghasilkan_unchanged_dan_menutup_sewa_klip() {
    let (mut engine, clock, mut throttle) = siap();
    let local = simpan(&mut engine, &mut throttle, "Lokal");
    let own = ekspor(&mut engine, &mut throttle, MASTER).unwrap();
    assert_eq!(
        cek_cadangan(&mut engine, &mut throttle, &own, MASTER).unwrap(),
        BackupCheck {
            entries: 1,
            schema: 4,
            same_vault: true,
        }
    );
    engine
        .verify_master_password(&local, MASTER, &mut host(&mut throttle))
        .unwrap();
    engine.prepare_copy_generated("rahasia-klip").unwrap();
    engine.confirm_clipboard_write();
    let preview = engine.preview_import(CSV_NEW).unwrap();
    let backup = backup_dari_vault(
        NEW_MASTER,
        Vault {
            schema: 4,
            entries: vec![backup_entry(
                &local,
                "Lokal",
                "budi",
                "cadangan-kalah",
                Some(0),
            )],
            settings: VaultSettings::default(),
            tombstones: Vec::new(),
            sync: None,
        },
    );

    clock.set_now(1_000 + IDLE_LOCK_MS - 10_000);
    let Prepared::Unchanged(outcome) =
        pulihkan(&mut engine, &mut throttle, &backup, NEW_MASTER, RestoreMode::Merge).unwrap()
    else {
        panic!("harus Unchanged");
    };
    assert_eq!(
        outcome,
        RestoreOutcome::Merge {
            added: 0,
            updated: 0,
            unchanged: 1,
            removed: 0,
        }
    );
    assert!(engine.take_clipboard_clear_request());
    assert!(!engine.take_clipboard_clear_request());
    assert_eq!(
        engine
            .reveal(&local, SecretField::Password)
            .unwrap_err()
            .code,
        "VERIFICATION_REQUIRED"
    );
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
    assert_eq!(judul(&mut engine), vec!["Lokal"]);
    let touched = clock.now_ms();
    clock.set_now(touched + IDLE_LOCK_MS - 1);
    assert!(engine.status(true).unlocked);
    clock.set_now(clock.now_ms() + 1);
    assert!(!engine.status(true).unlocked);
}

#[test]
fn restore_merge_terkunci_sandi_salah_abort_dan_throttle() {
    let (mut engine, clock, mut throttle) = siap();
    let local = simpan(&mut engine, &mut throttle, "Lokal");
    let own = ekspor(&mut engine, &mut throttle, MASTER).unwrap();
    let backup = backup_dari_vault(
        NEW_MASTER,
        Vault {
            schema: 4,
            entries: vec![backup_entry(
                "entri-baru",
                "Tambahan",
                "sari",
                "sandi-tambahan",
                Some(1_000),
            )],
            settings: VaultSettings::default(),
            tombstones: Vec::new(),
            sync: None,
        },
    );
    engine.lock().unwrap();
    assert_eq!(
        pulihkan(&mut engine, &mut throttle, &backup, NEW_MASTER, RestoreMode::Merge)
            .unwrap_err()
            .code,
        "LOCKED"
    );
    assert_eq!(
        pulihkan(&mut engine, &mut throttle, "{}", NEW_MASTER, RestoreMode::Merge)
            .unwrap_err()
            .code,
        "LOCKED"
    );
    buka_dengan(&mut engine, &mut throttle, &own, MASTER);
    engine
        .verify_master_password(&local, MASTER, &mut host(&mut throttle))
        .unwrap();
    engine.prepare_copy_generated("rahasia-klip").unwrap();
    engine.confirm_clipboard_write();
    let preview = engine.preview_import(CSV_NEW).unwrap();

    for _ in 0..3 {
        assert_eq!(
            pulihkan(
                &mut engine,
                &mut throttle,
                &backup,
                WRONG_MASTER,
                RestoreMode::Merge
            )
            .unwrap_err()
            .code,
            "INVALID_CREDENTIALS"
        );
    }
    let error = pulihkan(
        &mut engine,
        &mut throttle,
        &backup,
        NEW_MASTER,
        RestoreMode::Merge,
    )
    .unwrap_err();
    assert_eq!(error.code, "TOO_MANY_ATTEMPTS");
    assert_eq!(error.retry_after_seconds, Some(2));
    assert_eq!(judul(&mut engine), vec!["Lokal"]);
    assert!(!engine.take_clipboard_clear_request());
    assert_eq!(
        engine.reveal(&local, SecretField::Password).unwrap(),
        "sandi-rahasia"
    );

    clock.set_now(3_000);
    let write = write_dari(
        pulihkan(&mut engine, &mut throttle, &backup, NEW_MASTER, RestoreMode::Merge).unwrap(),
    );
    assert_eq!(
        write.result,
        RestoreOutcome::Merge {
            added: 1,
            updated: 0,
            unchanged: 1,
            removed: 0,
        }
    );
    engine.abort_write(write.tx_id);
    assert_eq!(judul(&mut engine), vec!["Lokal"]);
    assert_eq!(
        engine.reveal(&local, SecretField::Password).unwrap(),
        "sandi-rahasia"
    );

    let import = write_dari(terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER).unwrap());
    engine.commit_write(import.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Baru", "Lokal"]);
    let write = write_dari(
        pulihkan(&mut engine, &mut throttle, &backup, NEW_MASTER, RestoreMode::Merge).unwrap(),
    );
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Baru", "Lokal", "Tambahan"]);
    assert!(engine.take_clipboard_clear_request());
    assert_eq!(
        engine
            .reveal(&local, SecretField::Password)
            .unwrap_err()
            .code,
        "VERIFICATION_REQUIRED"
    );
}

#[test]
fn restore_merge_menambah_memperbarui_dan_mempertahankan_header() {
    let (mut engine, clock, mut throttle) = siap();
    let update = simpan(&mut engine, &mut throttle, "Update");
    clock.set_now(10_000);
    engine
        .verify_master_password(&update, MASTER, &mut host(&mut throttle))
        .unwrap();
    let mut input = input_login("Update", "budi", "lokal-baru");
    input.id = Some(update.clone());
    input.notes = "catatan".to_string();
    let write = write_dari(engine.save_entry(input).unwrap());
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    let tetap = simpan(&mut engine, &mut throttle, "Tetap");
    engine
        .verify_master_password(&update, MASTER, &mut host(&mut throttle))
        .unwrap();
    assert_eq!(
        engine.reveal(&update, SecretField::Password).unwrap(),
        "lokal-baru"
    );
    engine.prepare_copy_generated("rahasia-klip").unwrap();
    engine.confirm_clipboard_write();
    let preview = engine.preview_import(CSV_NEW).unwrap();
    let before = Envelope::from_json(&ekspor(&mut engine, &mut throttle, MASTER).unwrap()).unwrap();
    let backup = backup_dari_vault(
        NEW_MASTER,
        Vault {
            schema: 4,
            entries: vec![
                backup_entry(&update, "Update", "budi", "dari-cadangan", Some(20_000)),
                backup_entry(&tetap, "Tetap", "budi", "cadangan-kalah", Some(10_000)),
                backup_entry(
                    "entri-baru-dari-cadangan",
                    "Tambahan",
                    "sari",
                    "sandi-tambahan",
                    Some(5_000),
                ),
            ],
            settings: VaultSettings::default(),
            tombstones: Vec::new(),
            sync: None,
        },
    );

    clock.set_now(20_000);
    let write = write_dari(
        pulihkan(&mut engine, &mut throttle, &backup, NEW_MASTER, RestoreMode::Merge).unwrap(),
    );
    assert_eq!(
        write.result,
        RestoreOutcome::Merge {
            added: 1,
            updated: 1,
            unchanged: 1,
            removed: 0,
        }
    );
    assert_eq!(judul(&mut engine), vec!["Tetap", "Update"]);
    assert!(!engine.take_clipboard_clear_request());

    let after = Envelope::from_json(&write.envelope_json).unwrap();
    assert_eq!(after.vault_id, before.vault_id);
    assert_eq!(
        serde_json::to_string(&after.kdf).unwrap(),
        serde_json::to_string(&before.kdf).unwrap()
    );
    assert_eq!(
        serde_json::to_string(&after.key_wrap).unwrap(),
        serde_json::to_string(&before.key_wrap).unwrap()
    );
    assert_ne!(
        serde_json::to_string(&after.payload).unwrap(),
        serde_json::to_string(&before.payload).unwrap()
    );

    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Tambahan", "Tetap", "Update"]);
    assert!(engine.take_clipboard_clear_request());
    assert!(!engine.take_clipboard_clear_request());
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
    assert_eq!(
        engine
            .reveal(&update, SecretField::Password)
            .unwrap_err()
            .code,
        "VERIFICATION_REQUIRED"
    );
    engine
        .verify_master_password(&update, MASTER, &mut host(&mut throttle))
        .unwrap();
    assert_eq!(
        engine.reveal(&update, SecretField::Password).unwrap(),
        "dari-cadangan"
    );
    engine
        .verify_master_password(&tetap, MASTER, &mut host(&mut throttle))
        .unwrap();
    assert_eq!(
        engine.reveal(&tetap, SecretField::Password).unwrap(),
        "sandi-rahasia"
    );
    let added = id_berjudul(&mut engine, "Tambahan");
    engine
        .verify_master_password(&added, MASTER, &mut host(&mut throttle))
        .unwrap();
    assert_eq!(
        engine.reveal(&added, SecretField::Password).unwrap(),
        "sandi-tambahan"
    );
}

#[test]
fn restore_merge_tombstone_cadangan_menghapus_entri_lokal_dan_menulis() {
    let (mut engine, _clock, mut throttle) = siap();
    let keep = simpan(&mut engine, &mut throttle, "Tetap");
    let removed_id = simpan(&mut engine, &mut throttle, "Hapus");
    let backup = backup_dari_vault(
        NEW_MASTER,
        Vault {
            schema: 4,
            entries: vec![backup_entry(
                &keep,
                "Tetap",
                "budi",
                "sandi-rahasia",
                Some(500),
            )],
            settings: VaultSettings::default(),
            tombstones: vec![Tombstone {
                id: removed_id.clone(),
                deleted_at: 1_500,
            }],
            sync: None,
        },
    );

    let write = write_dari(
        pulihkan(
            &mut engine,
            &mut throttle,
            &backup,
            NEW_MASTER,
            RestoreMode::Merge,
        )
        .unwrap(),
    );
    assert_eq!(
        write.result,
        RestoreOutcome::Merge {
            added: 0,
            updated: 0,
            unchanged: 1,
            removed: 1,
        }
    );
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Tetap"]);
    assert!(
        engine
            .list_entries(EntryFilter::All, EntrySort::TitleAsc)
            .unwrap()
            .iter()
            .all(|meta| meta.id != removed_id)
    );
}

#[test]
fn restore_replace_menjadi_write_dan_mengganti_isi_setelah_commit() {
    let (mut engine, _clock, mut throttle) = siap();
    let local = simpan(&mut engine, &mut throttle, "Lain");
    engine
        .verify_master_password(&local, MASTER, &mut host(&mut throttle))
        .unwrap();
    assert_eq!(
        engine.reveal(&local, SecretField::Password).unwrap(),
        "sandi-rahasia"
    );
    engine.prepare_copy_generated("rahasia-klip").unwrap();
    engine.confirm_clipboard_write();
    let preview = engine.preview_import(CSV_NEW).unwrap();
    let backup = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
    let source_vault_id = Envelope::from_json(&backup).unwrap().vault_id;

    let write = write_dari(
        pulihkan(
            &mut engine,
            &mut throttle,
            &backup,
            NEW_MASTER,
            RestoreMode::Replace,
        )
        .unwrap(),
    );
    assert_eq!(
        write.result,
        RestoreOutcome::Replace {
            status: CoreStatus {
                has_vault: true,
                unlocked: true,
            },
        }
    );
    assert_eq!(
        serde_json::to_value(&write.result).unwrap(),
        json!({
            "mode": "replace",
            "status": {"hasVault": true, "unlocked": true},
        })
    );
    assert_eq!(
        Envelope::from_json(&write.envelope_json).unwrap(),
        Envelope::from_json(&backup).unwrap()
    );
    assert_eq!(judul(&mut engine), vec!["Lain"]);
    assert_eq!(
        engine.reveal(&local, SecretField::Password).unwrap(),
        "sandi-rahasia"
    );
    assert!(!engine.take_clipboard_clear_request());

    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Sumber"]);
    assert!(engine.take_clipboard_clear_request());
    assert!(!engine.take_clipboard_clear_request());
    assert_eq!(
        Envelope::from_json(&write.envelope_json).unwrap().vault_id,
        source_vault_id
    );
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );
    let restored = id_berjudul(&mut engine, "Sumber");
    assert_eq!(
        engine
            .reveal(&restored, SecretField::Password)
            .unwrap_err()
            .code,
        "VERIFICATION_REQUIRED"
    );
    engine.grant_secret(&restored).unwrap();
    assert_eq!(
        engine.reveal(&restored, SecretField::Password).unwrap(),
        "sandi-sumber"
    );

    engine.lock().unwrap();
    buka_dengan(&mut engine, &mut throttle, &write.envelope_json, NEW_MASTER);
    assert!(engine.status(true).unlocked);
}

#[test]
fn restore_replace_terkunci_tetap_bisa_dan_abort_tidak_menyentuh_sesi() {
    let (mut engine, _clock, mut throttle) = siap();
    simpan(&mut engine, &mut throttle, "Lain");
    let backup = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
    engine.lock().unwrap();
    assert_eq!(
        pulihkan(
            &mut engine,
            &mut throttle,
            "{}",
            NEW_MASTER,
            RestoreMode::Replace
        )
        .unwrap_err()
        .code,
        "INVALID_BACKUP"
    );
    let write = write_dari(
        pulihkan(
            &mut engine,
            &mut throttle,
            &backup,
            NEW_MASTER,
            RestoreMode::Replace,
        )
        .unwrap(),
    );
    assert!(!engine.status(true).unlocked);
    engine.abort_write(write.tx_id);
    assert!(!engine.status(true).unlocked);
    assert!(!engine.take_clipboard_clear_request());
    assert_eq!(
        engine
            .list_entries(EntryFilter::All, EntrySort::TitleAsc)
            .unwrap_err()
            .code,
        "LOCKED"
    );

    let write = write_dari(
        pulihkan(
            &mut engine,
            &mut throttle,
            &backup,
            NEW_MASTER,
            RestoreMode::Replace,
        )
        .unwrap(),
    );
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Sumber"]);
    assert_eq!(
        engine.status(true),
        CoreStatus {
            has_vault: true,
            unlocked: true,
        }
    );
}

#[test]
fn restore_salah_sandi_kena_jeda_tanpa_menulis() {
    let (mut engine, clock, mut throttle) = siap();
    let backup = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
    for _ in 0..3 {
        assert_eq!(
            pulihkan(
                &mut engine,
                &mut throttle,
                &backup,
                WRONG_MASTER,
                RestoreMode::Replace
            )
            .unwrap_err()
            .code,
            "INVALID_CREDENTIALS"
        );
    }
    let error = pulihkan(
        &mut engine,
        &mut throttle,
        &backup,
        NEW_MASTER,
        RestoreMode::Replace,
    )
    .unwrap_err();
    assert_eq!(error.code, "TOO_MANY_ATTEMPTS");
    assert_eq!(error.retry_after_seconds, Some(2));
    assert!(judul(&mut engine).is_empty());
    clock.set_now(3_000);
    let write = write_dari(
        pulihkan(
            &mut engine,
            &mut throttle,
            &backup,
            NEW_MASTER,
            RestoreMode::Replace,
        )
        .unwrap(),
    );
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Sumber"]);
}

#[test]
fn ganti_kata_sandi_mengembalikan_write_dan_reset_jeda_setelah_commit() {
    let (mut engine, clock, mut throttle) = siap();
    simpan(&mut engine, &mut throttle, "Bank");
    let before = Envelope::from_json(&ekspor(&mut engine, &mut throttle, MASTER).unwrap()).unwrap();
    let preview = engine.preview_import(CSV_NEW).unwrap();

    let error = ganti_sandi(&mut engine, &mut throttle, WRONG_MASTER, NEW_MASTER).unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    let write = write_dari(ganti_sandi(&mut engine, &mut throttle, MASTER, NEW_MASTER).unwrap());
    assert_eq!(write.result, ());
    let wrapped = Envelope::from_json(&write.envelope_json).unwrap();
    assert_eq!(wrapped.vault_id, before.vault_id);
    assert_ne!(
        serde_json::to_string(&wrapped.key_wrap).unwrap(),
        serde_json::to_string(&before.key_wrap).unwrap()
    );
    engine.abort_write(write.tx_id);

    for _ in 0..2 {
        assert_eq!(
            ganti_sandi(&mut engine, &mut throttle, WRONG_MASTER, NEW_MASTER)
                .unwrap_err()
                .code,
            "INVALID_CREDENTIALS"
        );
    }
    let error = ganti_sandi(&mut engine, &mut throttle, MASTER, NEW_MASTER).unwrap_err();
    assert_eq!(error.code, "TOO_MANY_ATTEMPTS");
    assert_eq!(error.retry_after_seconds, Some(2));

    clock.set_now(3_000);
    let write = write_dari(ganti_sandi(&mut engine, &mut throttle, MASTER, NEW_MASTER).unwrap());
    let wrapped_json = write.envelope_json.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(
        ganti_sandi(&mut engine, &mut throttle, WRONG_MASTER, NEW_MASTER)
            .unwrap_err()
            .code,
        "INVALID_CREDENTIALS"
    );
    assert_eq!(
        ekspor(&mut engine, &mut throttle, NEW_MASTER).unwrap(),
        wrapped_json
    );
    assert_eq!(
        ekspor(&mut engine, &mut throttle, MASTER)
            .unwrap_err()
            .code,
        "INVALID_CREDENTIALS"
    );

    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "INVALID_CREDENTIALS"
    );
    let write = write_dari(terapkan_impor(&mut engine, &mut throttle, &preview.token, NEW_MASTER).unwrap());
    assert_eq!(
        write.result,
        ImportResult {
            imported: 1,
            skipped_duplicates: 0,
        }
    );
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Bank", "Baru"]);
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, NEW_MASTER)
            .unwrap_err()
            .code,
        "IMPORT_SESSION_EXPIRED"
    );

    engine.lock().unwrap();
    let envelope = Envelope::from_json(&wrapped_json).unwrap();
    let candidates = [EnvelopeCandidate {
        envelope,
        from_backup: false,
    }];
    {
        let mut host = HostState {
            has_vault: true,
            candidates: &candidates,
            throttle: &mut throttle,
            sync_meta: None,
        };
        assert_eq!(
            engine.unlock(MASTER, &mut host).unwrap_err().code,
            "INVALID_CREDENTIALS"
        );
    }
    {
        let mut host = HostState {
            has_vault: true,
            candidates: &candidates,
            throttle: &mut throttle,
            sync_meta: None,
        };
        engine.unlock(NEW_MASTER, &mut host).unwrap();
    }
}

#[test]
fn ganti_kata_sandi_dibatalkan_dan_memvalidasi_masukan() {
    let (mut engine, _clock, mut throttle) = siap();
    let before = ekspor(&mut engine, &mut throttle, MASTER).unwrap();
    let error = ganti_sandi(&mut engine, &mut throttle, WRONG_MASTER, NEW_MASTER).unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    let error = ganti_sandi(&mut engine, &mut throttle, MASTER, "pendek").unwrap_err();
    assert_eq!(error.code, "INVALID_MASTER_PASSWORD");
    assert_eq!(
        error.message,
        "Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi."
    );
    let write = write_dari(ganti_sandi(&mut engine, &mut throttle, MASTER, NEW_MASTER).unwrap());
    engine.abort_write(write.tx_id);
    assert_eq!(ekspor(&mut engine, &mut throttle, MASTER).unwrap(), before);
    assert_eq!(
        ekspor(&mut engine, &mut throttle, NEW_MASTER)
            .unwrap_err()
            .code,
        "INVALID_CREDENTIALS"
    );
    engine.lock().unwrap();
    assert_eq!(
        ganti_sandi(&mut engine, &mut throttle, MASTER, NEW_MASTER)
            .unwrap_err()
            .code,
        "LOCKED"
    );
}

#[test]
fn perintah_cadangan_impor_dan_ganti_sandi_menolak_pending_write() {
    let (mut engine, _clock, mut throttle) = siap();
    let backup = ekspor(&mut engine, &mut throttle, MASTER).unwrap();
    let preview = engine.preview_import(CSV_NEW).unwrap();
    let write = write_dari(engine.save_entry(input_login("Baru", "x", "y")).unwrap());
    assert_eq!(
        pulihkan(
            &mut engine,
            &mut throttle,
            &backup,
            MASTER,
            RestoreMode::Replace
        )
        .unwrap_err()
        .code,
        "SYNC_BUSY"
    );
    assert_eq!(
        pulihkan(&mut engine, &mut throttle, &backup, MASTER, RestoreMode::Merge)
            .unwrap_err()
            .code,
        "SYNC_BUSY"
    );
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "SYNC_BUSY"
    );
    assert_eq!(
        ganti_sandi(&mut engine, &mut throttle, MASTER, NEW_MASTER)
            .unwrap_err()
            .code,
        "SYNC_BUSY"
    );
    engine.abort_write(write.tx_id);
    let write = write_dari(
        pulihkan(
            &mut engine,
            &mut throttle,
            &backup,
            MASTER,
            RestoreMode::Replace,
        )
        .unwrap(),
    );
    engine.abort_write(write.tx_id);
}

const KUNCI_LAIN: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const SANDI_AWAN: &str = "KataSandiAwan!7";

fn failed_attempts(throttle: &UnlockThrottle) -> u64 {
    serde_json::to_value(throttle).unwrap()["failedAttempts"]
        .as_u64()
        .unwrap()
}

fn wrap_hash_of_envelope(envelope: &Envelope) -> String {
    wrap_hash(&envelope.kdf, &envelope.key_wrap)
}

fn http_error(status: u16, body: &str) -> SyncReply {
    SyncReply::Http {
        status,
        body: Some(body.to_string()),
    }
}

fn json_body(value: serde_json::Value) -> Option<String> {
    Some(value.to_string())
}

struct FakeCloud {
    envelope: Option<String>,
    revision: u64,
    auth_hash: Option<String>,
    offline: bool,
    force_status: Option<u16>,
    always_conflict: bool,
    conflict_envelopes: Vec<String>,
    conflict_index: usize,
    puts: usize,
    gets: usize,
    rotates: usize,
    deletes: usize,
    rotate_fail_status: Option<u16>,
    rotate_apply_then_status: Option<u16>,
    put_fail_status: Option<u16>,
    delete_always_conflict: bool,
    requests: Vec<SyncHttpRequest>,
}

impl FakeCloud {
    fn new() -> Self {
        Self {
            envelope: None,
            revision: 0,
            auth_hash: None,
            offline: false,
            force_status: None,
            always_conflict: false,
            conflict_envelopes: Vec::new(),
            conflict_index: 0,
            puts: 0,
            gets: 0,
            rotates: 0,
            deletes: 0,
            rotate_fail_status: None,
            rotate_apply_then_status: None,
            put_fail_status: None,
            delete_always_conflict: false,
            requests: Vec::new(),
        }
    }

    fn conflict(&self) -> SyncReply {
        SyncReply::Http {
            status: 409,
            body: json_body(json!({
                "revision": self.revision,
                "updatedAt": 1,
                "envelope": self.envelope.clone().unwrap_or_default(),
            })),
        }
    }

    fn unauthorized() -> SyncReply {
        http_error(401, r#"{"error":"UNAUTHORIZED"}"#)
    }

    fn respond(&mut self, request: &SyncHttpRequest) -> SyncReply {
        self.requests.push(request.clone());
        if self.offline {
            return SyncReply::Http {
                status: 0,
                body: None,
            };
        }
        let Some(token) = request
            .headers
            .get("Authorization")
            .and_then(|value| value.strip_prefix("Bearer "))
        else {
            return Self::unauthorized();
        };
        let token_hash = auth_hash(token);
        match request.method {
            SyncHttpMethod::Get => {
                self.gets += 1;
                let Some(stored_hash) = self.auth_hash.as_deref() else {
                    return Self::unauthorized();
                };
                if stored_hash != token_hash || self.envelope.is_none() {
                    return Self::unauthorized();
                }
                if let Some(if_none_match) = request.headers.get("If-None-Match") {
                    if *if_none_match == format!("\"{}\"", self.revision) {
                        return SyncReply::Http {
                            status: 304,
                            body: None,
                        };
                    }
                }
                SyncReply::Http {
                    status: 200,
                    body: json_body(json!({
                        "revision": self.revision,
                        "updatedAt": 1,
                        "envelope": self.envelope.clone().unwrap(),
                    })),
                }
            }
            SyncHttpMethod::Put => {
                self.puts += 1;
                if let Some(status) = self.put_fail_status.take() {
                    return SyncReply::Http { status, body: None };
                }
                let Some(body) = request.body.clone() else {
                    return http_error(400, r#"{"error":"BAD_REQUEST"}"#);
                };
                if let Some(status) = self.force_status {
                    return http_error(status, r#"{"error":"TEST"}"#);
                }
                if let Some(if_none_match) = request.headers.get("If-None-Match") {
                    if if_none_match != "*" || request.headers.contains_key("If-Match") {
                        return http_error(400, r#"{"error":"BAD_REQUEST"}"#);
                    }
                    if self.envelope.is_none() {
                        self.envelope = Some(body);
                        self.revision = 1;
                        self.auth_hash = Some(token_hash);
                        return SyncReply::Http {
                            status: 201,
                            body: json_body(json!({ "revision": 1 })),
                        };
                    }
                    if self.auth_hash.as_deref() != Some(token_hash.as_str()) {
                        return Self::unauthorized();
                    }
                    return self.conflict();
                }
                let Some(if_match) = request.headers.get("If-Match") else {
                    return http_error(400, r#"{"error":"BAD_REQUEST"}"#);
                };
                if self.auth_hash.as_deref() != Some(token_hash.as_str())
                    || self.envelope.is_none()
                {
                    return Self::unauthorized();
                }
                if self.always_conflict {
                    self.revision += 1;
                    if !self.conflict_envelopes.is_empty() {
                        let index = self.conflict_index % self.conflict_envelopes.len();
                        self.conflict_index += 1;
                        self.envelope = Some(self.conflict_envelopes[index].clone());
                    }
                    return self.conflict();
                }
                let expected: Option<u64> = if_match
                    .trim()
                    .trim_matches('"')
                    .parse::<u64>()
                    .ok();
                if expected != Some(self.revision) {
                    return self.conflict();
                }
                self.envelope = Some(body);
                self.revision += 1;
                SyncReply::Http {
                    status: 200,
                    body: json_body(json!({ "revision": self.revision })),
                }
            }
            SyncHttpMethod::Post => {
                self.rotates += 1;
                if !request.path.ends_with("/rotate-key") {
                    return http_error(404, r#"{"error":"NOT_FOUND"}"#);
                }
                if let Some(status) = self.rotate_fail_status.take() {
                    return SyncReply::Http { status, body: None };
                }
                if self.auth_hash.as_deref() != Some(token_hash.as_str())
                    || self.envelope.is_none()
                {
                    return Self::unauthorized();
                }
                let Some(body) = request.body.as_deref() else {
                    return http_error(400, r#"{"error":"BAD_REQUEST"}"#);
                };
                let Ok(parsed) = serde_json::from_str::<serde_json::Value>(body) else {
                    return http_error(400, r#"{"error":"BAD_REQUEST"}"#);
                };
                let Some(new_hash) = parsed.get("newAuthHash").and_then(|v| v.as_str()) else {
                    return http_error(400, r#"{"error":"BAD_REQUEST"}"#);
                };
                if new_hash.len() != 64
                    || !new_hash
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                {
                    return http_error(400, r#"{"error":"BAD_REQUEST"}"#);
                }
                self.auth_hash = Some(new_hash.to_string());
                if let Some(status) = self.rotate_apply_then_status.take() {
                    return SyncReply::Http { status, body: None };
                }
                SyncReply::Http {
                    status: 200,
                    body: json_body(json!({ "revision": self.revision })),
                }
            }
            SyncHttpMethod::Delete => {
                self.deletes += 1;
                if request.path.ends_with("/rotate-key") {
                    return http_error(404, r#"{"error":"NOT_FOUND"}"#);
                }
                if self.auth_hash.as_deref() != Some(token_hash.as_str())
                    || self.envelope.is_none()
                {
                    return Self::unauthorized();
                }
                let Some(if_match) = request.headers.get("If-Match") else {
                    return http_error(400, r#"{"error":"BAD_REQUEST"}"#);
                };
                let expected = if_match.trim().trim_matches('"').parse::<u64>().ok();
                if self.delete_always_conflict {
                    self.revision += 1;
                    return self.conflict();
                }
                if expected != Some(self.revision) {
                    return self.conflict();
                }
                self.envelope = None;
                self.auth_hash = None;
                self.revision = 0;
                SyncReply::Http {
                    status: 204,
                    body: None,
                }
            }
        }
    }
}

fn drive(
    engine: &mut Engine,
    cloud: &mut FakeCloud,
    host: &mut HostState<'_>,
    mut action: SyncAction,
    stored: &mut Option<String>,
    choices: &mut VecDeque<WrapChoice>,
) -> Result<SyncAction, CommandError> {
    loop {
        match action {
            SyncAction::Http(request) => {
                let reply = cloud.respond(&request);
                action = engine.sync_resume(reply, host)?;
            }
            SyncAction::Write {
                tx_id,
                envelope_json,
                sync_meta,
            } => {
                *stored = Some(envelope_json);
                host.has_vault = true;
                host.sync_meta = sync_meta;
                let next = engine
                    .commit_any_write(tx_id, host)?
                    .expect("tulis sinkron harus mengembalikan langkah");
                action = next;
            }
            SyncAction::AskWrapChoice { .. } => {
                if let Some(choice) = choices.pop_front() {
                    action = engine.sync_resume(SyncReply::WrapChoice(choice), host)?;
                } else {
                    return Ok(action);
                }
            }
            SyncAction::AskPassword => return Ok(action),
            SyncAction::Done { .. } => return Ok(action),
        }
    }
}

fn simpan_ke(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    title: &str,
    stored: &mut Option<String>,
) -> String {
    let write = write_dari(
        engine
            .save_entry(input_login(title, "budi", "sandi-rahasia"))
            .unwrap(),
    );
    let id = write.result.id.clone();
    *stored = Some(write.envelope_json.clone());
    engine.commit_write(write.tx_id, throttle).unwrap();
    id
}

fn tambah_lokal(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    stored: &mut String,
    title: &str,
) {
    let write = write_dari(
        engine
            .save_entry(input_login(title, "lokal", "sandi-lokal"))
            .unwrap(),
    );
    *stored = write.envelope_json.clone();
    engine.commit_write(write.tx_id, throttle).unwrap();
}

fn samakan_sandi_lokal(
    engine: &mut Engine,
    throttle: &mut UnlockThrottle,
    stored: &mut String,
    current: &str,
    new: &str,
) {
    let write = write_dari(ganti_sandi(engine, throttle, current, new).unwrap());
    *stored = write.envelope_json.clone();
    engine.commit_write(write.tx_id, throttle).unwrap();
}

fn segel_dengan_entri(
    template_json: &str,
    master: &str,
    titles: &[&str],
    now: u64,
    rng: &mut TestRng,
) -> String {
    let template = Envelope::from_json(template_json).unwrap();
    let (mut vault, dek) = template.unlock(master).unwrap();
    for title in titles {
        vault
            .upsert(input_login(title, "awan", "sandi-awan"), now, rng)
            .unwrap();
    }
    template
        .seal_payload(&dek, &vault, rng)
        .unwrap()
        .to_json()
        .unwrap()
}

fn segel_dengan_sandi_baru(
    template_json: &str,
    old_master: &str,
    new_master: &str,
    titles: &[&str],
    now: u64,
    rng: &mut TestRng,
) -> (String, Envelope) {
    let template = Envelope::from_json(template_json).unwrap();
    let (mut vault, dek) = template.unlock(old_master).unwrap();
    for title in titles {
        vault
            .upsert(input_login(title, "awan", "sandi-awan"), now, rng)
            .unwrap();
    }
    let wrapped = template
        .rewrap_with_password(&dek, new_master, cost_kecil(), rng)
        .unwrap();
    let sealed = wrapped.seal_payload(&dek, &vault, rng).unwrap();
    let json = sealed.to_json().unwrap();
    (json, sealed)
}

fn rusakkan_tag(json: &str) -> String {
    let mut envelope = Envelope::from_json(json).unwrap();
    let mut chars: Vec<char> = envelope.payload.ciphertext.chars().collect();
    let middle = chars.len() / 2;
    chars[middle] = if chars[middle] == 'A' { 'B' } else { 'A' };
    envelope.payload.ciphertext = chars.into_iter().collect();
    envelope.to_json().unwrap()
}

struct Rig {
    engine: Engine,
    clock: Arc<TestClock>,
    cloud: FakeCloud,
    stored: String,
    meta: SyncMeta,
    code: ConnectCode,
}

fn sync_aktif() -> Rig {
    let clock = Arc::new(TestClock::new(10_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    let mut stored = Some(buat_dan_commit(&mut engine, &mut throttle));
    simpan_ke(&mut engine, &mut throttle, "awal", &mut stored);
    let mut cloud = FakeCloud::new();
    let mut host = self::host(&mut throttle);
    let action = engine.sync_enable(MASTER, &mut host).unwrap();
    let SyncAction::Write { envelope_json, .. } = &action else {
        panic!("harus Write");
    };
    let envelope = Envelope::from_json(envelope_json).unwrap();
    let (vault, _) = envelope.unlock(MASTER).unwrap();
    let config = vault.sync.clone().expect("config sync harus ada");
    let code = ConnectCode {
        room_id: config.room_id.clone(),
        key: config.key.clone(),
    };
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    let meta = host.sync_meta.clone().unwrap();
    assert_eq!(meta.revision, Some(1));
    assert!(!meta.dirty);
    drop(host);
    Rig {
        engine,
        clock,
        cloud,
        stored: stored.unwrap(),
        meta,
        code,
    }
}

#[test]
fn aktifkan_sinkronisasi_menulis_config_lalu_push_pertama_201() {
    let clock = Arc::new(TestClock::new(10_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    let mut stored = Some(buat_dan_commit(&mut engine, &mut throttle));
    simpan_ke(&mut engine, &mut throttle, "awal", &mut stored);
    let mut cloud = FakeCloud::new();
    let mut host = self::host(&mut throttle);
    clock.advance(500);
    let now = clock.now_ms();

    let action = engine.sync_enable(MASTER, &mut host).unwrap();
    let SyncAction::Write {
        envelope_json,
        sync_meta,
        ..
    } = &action
    else {
        panic!("enable harus menghasilkan Write");
    };
    assert_eq!(
        sync_meta,
        &Some(SyncMeta {
            revision: None,
            dirty: true,
            last_synced_at: None,
            base_wrap_hash: None,
        })
    );
    let envelope = Envelope::from_json(envelope_json).unwrap();
    let (vault, _) = envelope.unlock(MASTER).unwrap();
    assert_eq!(vault.entries.len(), 1);
    let config = vault.sync.clone().expect("sync harus tersimpan di payload");
    assert_eq!(config.room_id.len(), 32);
    assert!(
        config
            .room_id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    );
    assert_eq!(config.key.len(), 43);
    assert!(!config.key.contains('='));
    assert!(config.pending_key.is_none());
    assert!(!envelope_json.contains(MASTER));
    assert!(!envelope_json.contains("sandi-rahasia"));
    assert!(!envelope_json.contains(config.key.as_str()));

    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.puts, 1);
    assert_eq!(cloud.gets, 0);
    assert_eq!(cloud.revision, 1);
    assert_eq!(cloud.envelope.as_deref(), stored.as_deref());

    let request = &cloud.requests[0];
    assert_eq!(request.method, SyncHttpMethod::Put);
    assert_eq!(request.path, format!("/api/v1/vault/{}", config.room_id));
    assert_eq!(
        request.headers.get("If-None-Match").map(String::as_str),
        Some("*")
    );
    assert_eq!(
        request.headers.get("Content-Type").map(String::as_str),
        Some("application/json")
    );
    let bearer = auth_key(config.key.as_str(), &config.room_id).unwrap();
    let expected_authorization = format!("Bearer {}", bearer.as_str());
    assert_eq!(
        request.headers.get("Authorization").map(String::as_str),
        Some(expected_authorization.as_str())
    );
    assert_eq!(request.body.as_deref(), stored.as_deref());
    let printed = format!("{request:?}");
    assert!(!printed.contains(bearer.as_str()));
    assert!(printed.contains("<disamarkan>"));
    for secret in [MASTER, "sandi-rahasia", config.key.as_str()] {
        assert!(!request.body.as_deref().unwrap().contains(secret));
        assert!(!printed.contains(secret));
    }

    let expected_hash = wrap_hash_of_envelope(&envelope);
    let final_meta = SyncMeta {
        revision: Some(1),
        dirty: false,
        last_synced_at: Some(now),
        base_wrap_hash: Some(expected_hash),
    };
    assert_eq!(host.sync_meta.as_ref(), Some(&final_meta));
    let status = engine.sync_status(&host);
    assert_eq!(
        status,
        SyncStatus {
            active: true,
            revision: Some(1),
            dirty: false,
            last_synced_at: Some(now),
            pending_key: false,
            needs_wrap_choice: false,
        }
    );
    let status_json = serde_json::to_value(&status).unwrap();
    assert_eq!(status_json["lastSyncedAt"], now);
    assert_eq!(status_json["needsWrapChoice"], false);

    let code = engine.sync_connect_code(MASTER, &mut host).unwrap();
    let expected_code = format_connect_code(&ConnectCode {
        room_id: config.room_id.clone(),
        key: config.key.clone(),
    });
    assert_eq!(code, expected_code.as_str());
    assert_eq!(failed_attempts(host.throttle), 0);
    assert_eq!(code.matches('.').count(), 2);
    assert!(!code.contains(MASTER));

    let error = engine.sync_connect_code(WRONG_MASTER, &mut host).unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    assert_eq!(failed_attempts(host.throttle), 1);
    engine.sync_connect_code(MASTER, &mut host).unwrap();
    assert_eq!(failed_attempts(host.throttle), 0);
    let error = engine.sync_connect_code(WRONG_MASTER, &mut host).unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    assert_eq!(failed_attempts(host.throttle), 1);
}

#[test]
fn aktifkan_saat_jaringan_gagal_mempertahankan_room_dan_kunci_untuk_diulang() {
    let clock = Arc::new(TestClock::new(10_000));
    let mut engine = test_engine(clock.clone());
    let mut throttle = UnlockThrottle::new();
    let mut stored = Some(buat_dan_commit(&mut engine, &mut throttle));
    simpan_ke(&mut engine, &mut throttle, "awal", &mut stored);
    let mut cloud = FakeCloud::new();
    cloud.offline = true;
    let mut host = self::host(&mut throttle);

    let action = engine.sync_enable(MASTER, &mut host).unwrap();
    let configured = {
        let SyncAction::Write { envelope_json, .. } = &action else {
            panic!("harus Write");
        };
        Envelope::from_json(envelope_json).unwrap().unlock(MASTER).unwrap()
    };
    let config = configured.0.sync.clone().unwrap();

    let mut choices = VecDeque::new();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_OFFLINE");
    assert!(cloud.envelope.is_none());
    assert_eq!(cloud.revision, 0);
    assert_eq!(cloud.requests.len(), 1);
    assert_eq!(
        cloud.requests[0]
            .headers
            .get("If-None-Match")
            .map(String::as_str),
        Some("*")
    );
    assert_eq!(
        cloud.requests[0].path,
        format!("/api/v1/vault/{}", config.room_id)
    );
    assert_eq!(
        host.sync_meta,
        Some(SyncMeta {
            revision: None,
            dirty: true,
            last_synced_at: None,
            base_wrap_hash: None,
        })
    );
    assert!(engine.sync_status(&host).active);
    assert!(engine.sync_status(&host).dirty);
    let persisted_json = stored.clone().unwrap();
    let persisted = Envelope::from_json(&persisted_json).unwrap();
    let (persisted_vault, _) = persisted.unlock(MASTER).unwrap();
    let persisted_config = persisted_vault.sync.clone().unwrap();
    assert_eq!(persisted_config.room_id, config.room_id);
    assert_eq!(persisted_config.key.as_str(), config.key.as_str());
    let persisted_meta = host.sync_meta.clone();
    drop(host);

    let mut engine2 = test_engine(clock.clone());
    let mut throttle2 = UnlockThrottle::new();
    let candidates = [EnvelopeCandidate {
        envelope: persisted,
        from_backup: false,
    }];
    let mut host2 = HostState {
        has_vault: true,
        candidates: &candidates,
        throttle: &mut throttle2,
        sync_meta: persisted_meta,
    };
    engine2.unlock(MASTER, &mut host2).unwrap();
    let retry = engine2.sync_start(&mut host2).unwrap();
    let SyncAction::Http(request) = &retry else {
        panic!("harus Http");
    };
    assert_eq!(request.method, SyncHttpMethod::Put);
    assert_eq!(request.path, format!("/api/v1/vault/{}", config.room_id));
    assert_eq!(
        request.headers.get("If-None-Match").map(String::as_str),
        Some("*")
    );
    assert_eq!(request.body.as_deref(), Some(persisted_json.as_str()));
    let retried_auth = auth_key(config.key.as_str(), &config.room_id).unwrap();
    let expected_authorization = format!("Bearer {}", retried_auth.as_str());
    assert_eq!(
        request.headers.get("Authorization").map(String::as_str),
        Some(expected_authorization.as_str())
    );

    cloud.offline = false;
    let mut stored2 = Some(persisted_json.clone());
    let done = drive(
        &mut engine2,
        &mut cloud,
        &mut host2,
        retry,
        &mut stored2,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.revision, 1);
    assert_eq!(cloud.envelope, stored2);
    assert_eq!(host2.sync_meta.as_ref().unwrap().revision, Some(1));
    assert!(!host2.sync_meta.as_ref().unwrap().dirty);
    let final_env = Envelope::from_json(stored2.as_ref().unwrap()).unwrap();
    let (final_vault, _) = final_env.unlock(MASTER).unwrap();
    let final_config = final_vault.sync.clone().unwrap();
    assert_eq!(final_config.room_id, config.room_id);
    assert_eq!(final_config.key.as_str(), config.key.as_str());
}

#[test]
fn sync_bersih_tanpa_perubahan_cloud_selesai_tanpa_push() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let stored_before = stored;

    let action = engine.sync_start(&mut host).unwrap();
    let SyncAction::Http(request) = &action else {
        panic!("harus Http");
    };
    assert_eq!(request.method, SyncHttpMethod::Get);
    assert_eq!(request.path, format!("/api/v1/vault/{}", code.room_id));
    assert_eq!(
        request.headers.get("If-None-Match").map(String::as_str),
        Some("\"1\"")
    );
    assert!(request.body.is_none());
    assert!(!request.headers.contains_key("Content-Type"));

    clock.advance(100);
    let mut stored_after = Some(stored_before.clone());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_after,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: false });
    assert_eq!(cloud.gets, 1);
    assert_eq!(cloud.puts, 1);
    assert_eq!(stored_after.as_deref(), Some(stored_before.as_str()));
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));
    assert_eq!(judul(&mut engine), vec!["awal".to_string()]);
}

#[test]
fn push_409_menggabung_entri_cloud_dan_lokal_lalu_push_ulang() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let base_json = stored.clone();
    tambah_lokal(&mut engine, &mut throttle, &mut stored, "a");
    let mut rng = TestRng::with_seed(11);
    let cloud_json = segel_dengan_entri(&base_json, MASTER, &["b"], clock.now_ms(), &mut rng);
    cloud.envelope = Some(cloud_json);
    cloud.revision = 2;

    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let SyncAction::Http(request) = &action else {
        panic!("harus Http");
    };
    assert_eq!(request.method, SyncHttpMethod::Put);
    assert_eq!(
        request.headers.get("If-Match").map(String::as_str),
        Some("\"1\"")
    );
    assert_eq!(request.body.as_deref(), Some(stored.as_str()));

    clock.advance(2_000);
    let now = clock.now_ms();
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.unwrap();
    assert_eq!(cloud.puts, 3);
    assert_eq!(cloud.revision, 3);
    assert_eq!(cloud.envelope.as_deref(), Some(stored.as_str()));
    assert_eq!(judul(&mut engine), vec!["a", "awal", "b"]);
    let final_meta = host.sync_meta.clone().unwrap();
    let expected_hash = wrap_hash_of_envelope(&Envelope::from_json(&stored).unwrap());
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(expected_hash.as_str()));

    let last_put = cloud
        .requests
        .iter()
        .rev()
        .find(|req| req.method == SyncHttpMethod::Put)
        .unwrap();
    assert_eq!(last_put.path, format!("/api/v1/vault/{}", code.room_id));
    assert_eq!(
        last_put.headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    let merged = Envelope::from_json(&stored).unwrap();
    let (vault, _) = merged.unlock(MASTER).unwrap();
    let mut titles: Vec<String> = vault.entries.iter().map(|entry| entry.title.clone()).collect();
    titles.sort();
    assert_eq!(titles, vec!["a", "awal", "b"]);
}

#[test]
fn cloud_beda_vault_id_atau_tag_rusak_tidak_pernah_ditimpa() {
    // Vault id asing.
    let Rig {
        mut engine,
        clock: _,
        mut cloud,
        mut stored,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    tambah_lokal(&mut engine, &mut throttle, &mut stored, "a");
    let before_stored = stored.clone();
    let mut rng = TestRng::with_seed(21);
    let mut bad = Envelope::from_json(&segel_dengan_entri(
        &before_stored,
        MASTER,
        &["b"],
        20_000,
        &mut rng,
    ))
    .unwrap();
    bad.vault_id = "f".repeat(32);
    let bad_json = bad.to_json().unwrap();
    cloud.envelope = Some(bad_json.clone());
    cloud.revision = 2;
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_CLOUD_MISMATCH");
    assert_eq!(stored_now.as_deref(), Some(before_stored.as_str()));
    assert_eq!(cloud.envelope.as_deref(), Some(bad_json.as_str()));
    assert_eq!(cloud.revision, 2);
    assert_eq!(cloud.puts, 2);
    assert_eq!(judul(&mut engine), vec!["a", "awal"]);
    let status = engine.sync_status(&host);
    assert!(!status.needs_wrap_choice);
    assert!(status.dirty);
    assert_eq!(status.revision, Some(1));
    assert_eq!(cloud.requests.last().unwrap().path, format!("/api/v1/vault/{}", code.room_id));
    drop(host);

    // Ciphertext payload dirusak (tag AEAD gagal).
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    tambah_lokal(&mut engine, &mut throttle, &mut stored, "a");
    let before_stored = stored.clone();
    let mut rng = TestRng::with_seed(31);
    let good_json = segel_dengan_entri(&before_stored, MASTER, &["b"], clock.now_ms(), &mut rng);
    let corrupt_json = rusakkan_tag(&good_json);
    assert!(Envelope::from_json(&corrupt_json).is_some());
    cloud.envelope = Some(corrupt_json.clone());
    cloud.revision = 2;
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let mut stored_now = Some(stored.clone());
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_CLOUD_UNREADABLE");
    assert_eq!(stored_now.as_deref(), Some(before_stored.as_str()));
    assert_eq!(cloud.envelope.as_deref(), Some(corrupt_json.as_str()));
    assert_eq!(cloud.revision, 2);
    assert_eq!(cloud.puts, 2);
    assert_eq!(judul(&mut engine), vec!["a", "awal"]);
    let status = engine.sync_status(&host);
    assert!(!status.needs_wrap_choice);
    assert_eq!(status.revision, Some(1));
}

#[test]
fn konflik_409_terus_menerus_berhenti_setelah_tiga_percobaan_tanpa_loop() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let base_json = stored.clone();
    tambah_lokal(&mut engine, &mut throttle, &mut stored, "a");
    let mut rng = TestRng::with_seed(41);
    let mut conflicts = Vec::new();
    for (index, title) in ["awan-1", "awan-2", "awan-3", "awan-4"].iter().enumerate() {
        conflicts.push(segel_dengan_entri(
            &base_json,
            MASTER,
            &[title],
            clock.now_ms() + index as u64,
            &mut rng,
        ));
    }
    cloud.always_conflict = true;
    cloud.conflict_envelopes = conflicts;
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let puts_before = cloud.puts;
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_CONFLICT");
    assert_eq!(cloud.puts - puts_before, 3);
    assert_eq!(cloud.revision, 4);
    assert_eq!(
        cloud.envelope.as_deref(),
        Some(cloud.conflict_envelopes[2].as_str())
    );
    let status = engine.sync_status(&host);
    assert!(!status.needs_wrap_choice);
    assert!(status.active);
    assert!(matches!(engine.sync_start(&mut host), Ok(SyncAction::Http(_))));
    engine.sync_cancel();
}

#[test]
fn status_401_menghasilkan_sync_unauthorized_dan_offline_sync_offline() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    tambah_lokal(&mut engine, &mut throttle, &mut stored, "a");
    let stored_before = stored.clone();
    let dirty_meta = SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    };
    let good_hash = cloud.auth_hash.clone();
    cloud.auth_hash = Some("0".repeat(64));
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(dirty_meta.clone());
    let action = engine.sync_start(&mut host).unwrap();
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_UNAUTHORIZED");
    assert_eq!(stored_now.as_deref(), Some(stored_before.as_str()));
    assert_eq!(cloud.revision, 1);
    assert_eq!(judul(&mut engine), vec!["a", "awal"]);
    assert_eq!(host.sync_meta.as_ref(), Some(&dirty_meta));
    assert_eq!(cloud.puts, 2);

    cloud.auth_hash = good_hash;
    cloud.offline = true;
    let action = engine.sync_start(&mut host).unwrap();
    assert!(matches!(&action, SyncAction::Http(req) if req.method == SyncHttpMethod::Put));
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_OFFLINE");
    assert_eq!(stored_now.as_deref(), Some(stored_before.as_str()));
    assert_eq!(host.sync_meta.as_ref(), Some(&dirty_meta));
    cloud.offline = false;

    for status in [400u16, 413, 500] {
        cloud.force_status = Some(status);
        let action = engine.sync_start(&mut host).unwrap();
        let error = drive(
            &mut engine,
            &mut cloud,
            &mut host,
            action,
            &mut stored_now,
            &mut choices,
        )
        .unwrap_err();
        assert_eq!(error.code, "SYNC_REJECTED", "status {status}");
        assert_eq!(stored_now.as_deref(), Some(stored_before.as_str()));
        assert_eq!(cloud.revision, 1);
    }
    cloud.force_status = None;

    clock.advance(1_500);
    let now = clock.now_ms();
    let action = engine.sync_start(&mut host).unwrap();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.clone().unwrap();
    assert_eq!(cloud.revision, 2);
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(2));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert!(!final_meta.base_wrap_hash.is_none());

    // GET bersih dengan bearer ditolak juga menghasilkan SYNC_UNAUTHORIZED tanpa Write.
    cloud.auth_hash = Some("0".repeat(64));
    let action = engine.sync_start(&mut host).unwrap();
    assert!(matches!(&action, SyncAction::Http(req) if req.method == SyncHttpMethod::Get));
    let stored_clean = stored.clone();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_UNAUTHORIZED");
    assert_eq!(cloud.requests.last().unwrap().path, format!("/api/v1/vault/{}", code.room_id));
    assert_eq!(cloud.revision, 2);
    assert_eq!(cloud.envelope.as_deref(), Some(stored_clean.as_str()));
    assert_eq!(host.sync_meta.as_ref(), Some(&final_meta));
}

#[test]
fn hanya_cloud_mengganti_kata_sandi_mengadopsi_kdf_dan_keywrap_cloud() {
    // Skenario pull: lokal bersih, cloud berubah sandi di revisi 2.
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let base_json = stored.clone();
    let base_env = Envelope::from_json(&base_json).unwrap();
    let base_hash = wrap_hash_of_envelope(&base_env);
    let mut rng = TestRng::with_seed(51);
    let (cloud_json, cloud_env) = segel_dengan_sandi_baru(
        &base_json,
        MASTER,
        NEW_MASTER,
        &["dari-cloud"],
        clock.now_ms(),
        &mut rng,
    );
    let cloud_hash = wrap_hash_of_envelope(&cloud_env);
    assert_ne!(cloud_hash, base_hash);
    cloud.envelope = Some(cloud_json);
    cloud.revision = 2;
    clock.advance(2_400);
    let now = clock.now_ms();

    let action = engine.sync_start(&mut host).unwrap();
    assert!(matches!(&action, SyncAction::Http(req) if req.method == SyncHttpMethod::Get));
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.unwrap();
    assert_eq!(cloud.puts, 2);
    assert_eq!(cloud.revision, 3);
    assert_eq!(cloud.envelope.as_deref(), Some(stored.as_str()));
    let final_env = Envelope::from_json(&stored).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), cloud_hash);
    assert_eq!(final_env.kdf, cloud_env.kdf);
    assert_eq!(final_env.key_wrap, cloud_env.key_wrap);
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(cloud_hash.as_str()));
    assert_eq!(judul(&mut engine), vec!["awal", "dari-cloud"]);
    let (vault_new, _) = final_env.unlock(NEW_MASTER).unwrap();
    let mut titles: Vec<String> = vault_new.entries.iter().map(|entry| entry.title.clone()).collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud"]);
    assert!(final_env.unlock(MASTER).is_err());
    let last_put = cloud
        .requests
        .iter()
        .rev()
        .find(|req| req.method == SyncHttpMethod::Put)
        .unwrap();
    assert_eq!(last_put.path, format!("/api/v1/vault/{}", code.room_id));
    assert_eq!(
        last_put.headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    assert_eq!(last_put.body.as_deref(), Some(stored.as_str()));
    drop(host);

    // Skenario push 409: lokal dirty, cloud berubah sandi di revisi 2.
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    tambah_lokal(&mut engine, &mut throttle, &mut stored, "a");
    let mut rng = TestRng::with_seed(61);
    let (cloud_json, cloud_env) = segel_dengan_sandi_baru(
        &base_json,
        MASTER,
        NEW_MASTER,
        &["dari-cloud"],
        clock.now_ms(),
        &mut rng,
    );
    let cloud_hash = wrap_hash_of_envelope(&cloud_env);
    assert_ne!(cloud_hash, base_hash);
    cloud.envelope = Some(cloud_json);
    cloud.revision = 2;
    clock.advance(1_200);
    let now = clock.now_ms();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let mut stored_now = Some(stored.clone());
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.unwrap();
    assert_eq!(cloud.puts, 3);
    assert_eq!(cloud.revision, 3);
    assert_eq!(judul(&mut engine), vec!["a", "awal", "dari-cloud"]);
    let final_env = Envelope::from_json(&stored).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), cloud_hash);
    assert_eq!(final_env.kdf, cloud_env.kdf);
    assert_eq!(final_env.key_wrap, cloud_env.key_wrap);
    let (vault_new, _) = final_env.unlock(NEW_MASTER).unwrap();
    let mut titles: Vec<String> = vault_new.entries.iter().map(|entry| entry.title.clone()).collect();
    titles.sort();
    assert_eq!(titles, vec!["a", "awal", "dari-cloud"]);
    assert!(final_env.unlock(MASTER).is_err());
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(cloud_hash.as_str()));
}

#[test]
fn kedua_sisi_mengganti_kata_sandi_berhenti_di_ask_wrap_choice() {
    // Skenario pilihan Cloud.
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    samakan_sandi_lokal(&mut engine, &mut throttle, &mut stored, MASTER, NEW_MASTER);
    let local_env = Envelope::from_json(&stored).unwrap();
    let local_hash = wrap_hash_of_envelope(&local_env);
    assert_ne!(local_hash, base_hash);
    let mut rng = TestRng::with_seed(71);
    let (cloud_json, cloud_env) = segel_dengan_sandi_baru(
        &base_json,
        MASTER,
        SANDI_AWAN,
        &["dari-cloud"],
        clock.now_ms(),
        &mut rng,
    );
    let cloud_hash = wrap_hash_of_envelope(&cloud_env);
    assert_ne!(cloud_hash, base_hash);
    assert_ne!(cloud_hash, local_hash);
    cloud.envelope = Some(cloud_json);
    cloud.revision = 2;
    clock.advance(3_000);
    let now = clock.now_ms();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let stop = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    let SyncAction::AskWrapChoice {
        local_wrap_hash,
        cloud_wrap_hash,
    } = stop
    else {
        panic!("harus AskWrapChoice");
    };
    assert_eq!(local_wrap_hash, local_hash);
    assert_eq!(cloud_wrap_hash, cloud_hash);
    assert_eq!(cloud.puts, 1);
    assert_eq!(cloud.gets, 1);
    assert_eq!(cloud.revision, 2);
    let ask_meta = host.sync_meta.clone().unwrap();
    assert_eq!(ask_meta.revision, Some(2));
    assert!(ask_meta.dirty);
    assert_eq!(ask_meta.last_synced_at, Some(now));
    assert_eq!(ask_meta.base_wrap_hash.as_deref(), Some(base_hash.as_str()));
    assert!(engine.sync_status(&host).needs_wrap_choice);
    let ask_stored = Envelope::from_json(stored_now.as_ref().unwrap()).unwrap();
    assert_eq!(wrap_hash_of_envelope(&ask_stored), local_hash);
    let (ask_vault, _) = ask_stored.unlock(NEW_MASTER).unwrap();
    let mut ask_titles: Vec<String> = ask_vault.entries.iter().map(|entry| entry.title.clone()).collect();
    ask_titles.sort();
    assert_eq!(ask_titles, vec!["awal", "dari-cloud"]);

    let chosen = engine
        .sync_resume(SyncReply::WrapChoice(WrapChoice::Cloud), &mut host)
        .unwrap();
    let SyncAction::Write {
        tx_id: _,
        envelope_json,
        sync_meta,
    } = &chosen
    else {
        panic!("pilihan Cloud harus Write");
    };
    let chosen_envelope = Envelope::from_json(envelope_json).unwrap();
    assert_eq!(wrap_hash_of_envelope(&chosen_envelope), cloud_hash);
    assert_eq!(chosen_envelope.kdf, cloud_env.kdf);
    assert_eq!(chosen_envelope.key_wrap, cloud_env.key_wrap);
    assert_eq!(
        sync_meta,
        &Some(SyncMeta {
            revision: Some(2),
            dirty: true,
            last_synced_at: Some(now),
            base_wrap_hash: Some(base_hash.clone()),
        })
    );
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        chosen,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.unwrap();
    assert_eq!(cloud.puts, 2);
    assert_eq!(cloud.revision, 3);
    assert_eq!(cloud.envelope.as_deref(), Some(stored.as_str()));
    assert!(!engine.sync_status(&host).needs_wrap_choice);
    let final_env = Envelope::from_json(&stored).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), cloud_hash);
    let (vault_new, _) = final_env.unlock(SANDI_AWAN).unwrap();
    let mut titles: Vec<String> = vault_new.entries.iter().map(|entry| entry.title.clone()).collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud"]);
    assert!(final_env.unlock(NEW_MASTER).is_err());
    assert!(final_env.unlock(MASTER).is_err());
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(cloud_hash.as_str()));
    assert_eq!(judul(&mut engine), vec!["awal", "dari-cloud"]);
    let last_put = cloud
        .requests
        .iter()
        .rev()
        .find(|req| req.method == SyncHttpMethod::Put)
        .unwrap();
    assert_eq!(last_put.path, format!("/api/v1/vault/{}", code.room_id));
    assert_eq!(
        last_put.headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    assert_eq!(last_put.body.as_deref(), Some(stored.as_str()));
    drop(host);

    // Skenario pilihan Local.
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    tambah_lokal(&mut engine, &mut throttle, &mut stored, "lokal-baru");
    samakan_sandi_lokal(&mut engine, &mut throttle, &mut stored, MASTER, NEW_MASTER);
    let local_env = Envelope::from_json(&stored).unwrap();
    let local_hash = wrap_hash_of_envelope(&local_env);
    assert_ne!(local_hash, base_hash);
    let mut rng = TestRng::with_seed(81);
    let (cloud_json, cloud_env) = segel_dengan_sandi_baru(
        &base_json,
        MASTER,
        SANDI_AWAN,
        &["dari-cloud"],
        clock.now_ms(),
        &mut rng,
    );
    let cloud_hash = wrap_hash_of_envelope(&cloud_env);
    assert_ne!(cloud_hash, base_hash);
    assert_ne!(cloud_hash, local_hash);
    cloud.envelope = Some(cloud_json);
    cloud.revision = 2;
    clock.advance(2_200);
    let now = clock.now_ms();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let stop = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    let SyncAction::AskWrapChoice {
        local_wrap_hash,
        cloud_wrap_hash,
    } = stop
    else {
        panic!("harus AskWrapChoice");
    };
    assert_eq!(local_wrap_hash, local_hash);
    assert_eq!(cloud_wrap_hash, cloud_hash);
    assert_eq!(cloud.puts, 1);
    assert_eq!(cloud.gets, 1);
    assert!(engine.sync_status(&host).needs_wrap_choice);
    let chosen = engine
        .sync_resume(SyncReply::WrapChoice(WrapChoice::Local), &mut host)
        .unwrap();
    let SyncAction::Http(request) = &chosen else {
        panic!("pilihan Local harus langsung Http");
    };
    assert_eq!(request.method, SyncHttpMethod::Put);
    assert_eq!(
        request.headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    let request_envelope = Envelope::from_json(request.body.as_deref().unwrap()).unwrap();
    assert_eq!(wrap_hash_of_envelope(&request_envelope), local_hash);
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        chosen,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.unwrap();
    assert_eq!(cloud.puts, 2);
    assert_eq!(cloud.revision, 3);
    let final_env = Envelope::from_json(&stored).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), local_hash);
    assert_eq!(final_env.kdf, local_env.kdf);
    assert_eq!(final_env.key_wrap, local_env.key_wrap);
    let (vault_new, _) = final_env.unlock(NEW_MASTER).unwrap();
    let mut titles: Vec<String> = vault_new.entries.iter().map(|entry| entry.title.clone()).collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud", "lokal-baru"]);
    assert!(final_env.unlock(SANDI_AWAN).is_err());
    let (cloud_vault, _) = Envelope::from_json(cloud.envelope.as_ref().unwrap())
        .unwrap()
        .unlock(NEW_MASTER)
        .unwrap();
    let mut cloud_titles: Vec<String> = cloud_vault.entries.iter().map(|entry| entry.title.clone()).collect();
    cloud_titles.sort();
    assert_eq!(cloud_titles, vec!["awal", "dari-cloud", "lokal-baru"]);
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(local_hash.as_str()));
    assert_eq!(judul(&mut engine), vec!["awal", "dari-cloud", "lokal-baru"]);
}

#[test]
fn enable_ditolak_saat_sinkron_sudah_aktif_dan_password_salah_menambah_throttle() {
    let Rig {
        mut engine,
        clock,
        cloud: _,
        stored: _,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta);
    let error = engine.sync_enable(MASTER, &mut host).unwrap_err();
    assert_eq!(error.code, "SYNC_BUSY");
    assert_eq!(failed_attempts(host.throttle), 0);
    let error = engine.sync_enable(WRONG_MASTER, &mut host).unwrap_err();
    assert_eq!(error.code, "SYNC_BUSY");
    assert_eq!(failed_attempts(host.throttle), 0);
    drop(host);

    let mut engine2 = test_engine(clock);
    let mut throttle2 = UnlockThrottle::new();
    let stored = Some(buat_dan_commit(&mut engine2, &mut throttle2));
    let before = stored.clone();
    let mut host2 = self::host(&mut throttle2);
    let error = engine2.sync_enable(WRONG_MASTER, &mut host2).unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    assert_eq!(failed_attempts(host2.throttle), 1);
    assert_eq!(stored, before);
    assert!(!engine2.sync_status(&host2).active);
    let action = engine2.sync_enable(MASTER, &mut host2).unwrap();
    assert!(matches!(action, SyncAction::Write { .. }));
    assert_eq!(failed_attempts(host2.throttle), 0);
    engine2.sync_cancel();
    assert!(!engine2.sync_status(&host2).active);
    assert_eq!(stored, before);
    assert!(engine2.sync_start(&mut host2).is_ok());
}

#[test]
fn join_kode_salah_ditolak_sebelum_http_dan_kode_benar_menyimpan_envelope_lalu_membuka_sesi() {
    let Rig {
        engine: mut source_engine,
        clock: _,
        mut cloud,
        stored: _,
        meta: source_meta,
        code,
    } = sync_aktif();
    let mut source_throttle = UnlockThrottle::new();
    let mut source_host = self::host(&mut source_throttle);
    source_host.sync_meta = Some(source_meta);
    let code_str = source_engine.sync_connect_code(MASTER, &mut source_host).unwrap();
    let cloud_envelope_json = cloud.envelope.clone().unwrap();
    let requests_before_join = cloud.requests.len();

    let join_clock = Arc::new(TestClock::new(25_000));
    let mut join_engine = test_engine(join_clock.clone());
    let mut join_throttle = UnlockThrottle::new();
    let mut host_join = HostState {
        has_vault: false,
        candidates: &[],
        throttle: &mut join_throttle,
        sync_meta: None,
    };
    let error = join_engine.sync_join_start("KV1.pendek", &mut host_join).unwrap_err();
    assert_eq!(error.code, "SYNC_CODE_INVALID");
    assert_eq!(cloud.requests.len(), requests_before_join);
    assert!(!join_engine.status(false).unlocked);

    let action = join_engine.sync_join_start(&code_str, &mut host_join).unwrap();
    let SyncAction::Http(request) = action else {
        panic!("join harus Http GET");
    };
    assert_eq!(request.method, SyncHttpMethod::Get);
    assert_eq!(request.path, format!("/api/v1/vault/{}", code.room_id));
    let expected_auth = auth_key(code.key.as_str(), &code.room_id).unwrap();
    let expected_authorization = format!("Bearer {}", expected_auth.as_str());
    assert_eq!(
        request.headers.get("Authorization").map(String::as_str),
        Some(expected_authorization.as_str())
    );
    assert!(request.headers.get("If-None-Match").is_none());
    assert!(request.body.is_none());
    let reply = cloud.respond(&request);
    let next = join_engine.sync_resume(reply, &mut host_join).unwrap();
    assert_eq!(next, SyncAction::AskPassword);
    assert!(!join_engine.status(false).unlocked);
    assert_eq!(failed_attempts(host_join.throttle), 0);

    let requests_before_password = cloud.requests.len();
    let error = join_engine
        .sync_resume(SyncReply::Password(WRONG_MASTER.to_string()), &mut host_join)
        .unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    assert_eq!(failed_attempts(host_join.throttle), 1);
    assert_eq!(cloud.requests.len(), requests_before_password);
    assert!(!join_engine.status(false).unlocked);
    assert!(!host_join.has_vault);

    // Sandi salah mengosongkan flow join; kode yang sama bisa dikirim ulang.
    let action = join_engine.sync_join_start(&code_str, &mut host_join).unwrap();
    let SyncAction::Http(request) = action else {
        panic!("join ulang harus Http GET");
    };
    assert_eq!(request.method, SyncHttpMethod::Get);
    let reply = cloud.respond(&request);
    let next = join_engine.sync_resume(reply, &mut host_join).unwrap();
    assert_eq!(next, SyncAction::AskPassword);

    let action = join_engine
        .sync_resume(SyncReply::Password(MASTER.to_string()), &mut host_join)
        .unwrap();
    let SyncAction::Write {
        tx_id,
        envelope_json,
        sync_meta,
    } = action
    else {
        panic!("kata sandi benar harus Write");
    };
    assert_eq!(failed_attempts(host_join.throttle), 0);
    assert_eq!(envelope_json, cloud_envelope_json);
    let cloud_env = Envelope::from_json(&envelope_json).unwrap();
    let cloud_wrap = wrap_hash_of_envelope(&cloud_env);
    assert_eq!(
        sync_meta,
        Some(SyncMeta {
            revision: Some(1),
            dirty: false,
            last_synced_at: Some(join_clock.now_ms()),
            base_wrap_hash: Some(cloud_wrap.clone()),
        })
    );
    let stored_join = Some(envelope_json.clone());
    host_join.has_vault = true;
    host_join.sync_meta = sync_meta;
    let next = join_engine.commit_any_write(tx_id, &mut host_join).unwrap().unwrap();
    assert_eq!(next, SyncAction::Done { changed: true });
    assert!(join_engine.status(true).unlocked);
    assert_eq!(judul(&mut join_engine), vec!["awal"]);
    assert_eq!(
        join_engine.sync_status(&host_join),
        SyncStatus {
            active: true,
            revision: Some(1),
            dirty: false,
            last_synced_at: Some(join_clock.now_ms()),
            pending_key: false,
            needs_wrap_choice: false,
        }
    );
    assert_eq!(stored_join.as_deref(), Some(cloud_envelope_json.as_str()));
    drop(host_join);
    drop(stored_join);

    // GET 401 karena kunci turunan kode tidak cocok.
    let mut cloud_401 = FakeCloud {
        envelope: cloud.envelope.clone(),
        revision: cloud.revision,
        auth_hash: cloud.auth_hash.clone(),
        offline: false,
        force_status: None,
        always_conflict: false,
        conflict_envelopes: Vec::new(),
        conflict_index: 0,
        puts: 0,
        gets: 0,
        ..FakeCloud::new()
    };
    let wrong_code = format!("KV1.{}.{}", code.room_id, KUNCI_LAIN);
    let mut engine_401 = test_engine(join_clock.clone());
    let mut throttle_401 = UnlockThrottle::new();
    let mut host_401 = HostState {
        has_vault: false,
        candidates: &[],
        throttle: &mut throttle_401,
        sync_meta: None,
    };
    let action = engine_401.sync_join_start(&wrong_code, &mut host_401).unwrap();
    let SyncAction::Http(request) = action else {
        panic!("harus Http");
    };
    let reply = cloud_401.respond(&request);
    let error = engine_401.sync_resume(reply, &mut host_401).unwrap_err();
    assert_eq!(error.code, "SYNC_UNAUTHORIZED");
    assert_eq!(cloud_401.revision, 1);
    assert_eq!(cloud_401.gets, 1);
    assert!(!engine_401.status(false).unlocked);
    assert!(!host_401.has_vault);
    assert!(cloud_401.requests.iter().all(|req| req.method == SyncHttpMethod::Get));

    // Payload cloud terbuka dengan sandi benar tetapi sync di payload beda dari kode.
    let base_env = Envelope::from_json(&cloud_envelope_json).unwrap();
    let (mut vault, dek) = base_env.unlock(MASTER).unwrap();
    vault.sync = Some(SyncConfig {
        room_id: code.room_id.clone(),
        key: Zeroizing::new(KUNCI_LAIN.to_string()),
        pending_key: None,
    });
    let mut rng = TestRng::with_seed(91);
    let mismatch_json = base_env
        .seal_payload(&dek, &vault, &mut rng)
        .unwrap()
        .to_json()
        .unwrap();
    cloud.envelope = Some(mismatch_json.clone());
    let mut engine_mismatch = test_engine(join_clock.clone());
    let mut throttle_mismatch = UnlockThrottle::new();
    let mut host_mismatch = HostState {
        has_vault: false,
        candidates: &[],
        throttle: &mut throttle_mismatch,
        sync_meta: None,
    };
    let action = engine_mismatch
        .sync_join_start(&code_str, &mut host_mismatch)
        .unwrap();
    let SyncAction::Http(request) = action else {
        panic!("harus Http");
    };
    let reply = cloud.respond(&request);
    let next = engine_mismatch.sync_resume(reply, &mut host_mismatch).unwrap();
    assert_eq!(next, SyncAction::AskPassword);
    let error = engine_mismatch
        .sync_resume(SyncReply::Password(MASTER.to_string()), &mut host_mismatch)
        .unwrap_err();
    assert_eq!(error.code, "SYNC_CLOUD_MISMATCH");
    assert!(!engine_mismatch.status(false).unlocked);
    assert!(!host_mismatch.has_vault);
    assert_eq!(cloud.envelope.as_deref(), Some(mismatch_json.as_str()));
    assert_eq!(cloud.revision, 1);
}

#[test]
fn sandi_awan_salah_atau_throttle_mengosongkan_join_sehingga_kode_bisa_dikirim_ulang() {
    let Rig {
        engine: mut source_engine,
        clock: _,
        mut cloud,
        stored: _,
        meta: source_meta,
        code: _,
    } = sync_aktif();
    let mut source_throttle = UnlockThrottle::new();
    let mut source_host = self::host(&mut source_throttle);
    source_host.sync_meta = Some(source_meta);
    let code_str = source_engine
        .sync_connect_code(MASTER, &mut source_host)
        .unwrap();
    drop(source_host);

    let join_clock = Arc::new(TestClock::new(40_000));
    let mut engine = test_engine(join_clock.clone());
    let mut throttle = UnlockThrottle::new();
    let mut host = HostState {
        has_vault: false,
        candidates: &[],
        throttle: &mut throttle,
        sync_meta: None,
    };

    let action = engine.sync_join_start(&code_str, &mut host).unwrap();
    let SyncAction::Http(request) = action else {
        panic!("join harus Http GET");
    };
    let reply = cloud.respond(&request);
    assert_eq!(
        engine.sync_resume(reply, &mut host).unwrap(),
        SyncAction::AskPassword
    );
    let error = engine
        .sync_resume(SyncReply::Password(WRONG_MASTER.to_string()), &mut host)
        .unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    assert_eq!(failed_attempts(host.throttle), 1);

    // Kode yang sama bisa dikirim ulang tanpa SYNC_BUSY setelah sandi salah.
    let action = engine.sync_join_start(&code_str, &mut host).unwrap();
    let SyncAction::Http(request) = action else {
        panic!("join ulang harus Http GET");
    };
    assert_eq!(request.method, SyncHttpMethod::Get);
    let reply = cloud.respond(&request);
    assert_eq!(
        engine.sync_resume(reply, &mut host).unwrap(),
        SyncAction::AskPassword
    );

    // Tiga kegagalan memicu throttle; check yang menolak tidak boleh menyisakan flow.
    host.throttle.register_failure(40_000);
    host.throttle.register_failure(40_000);
    let error = engine
        .sync_resume(SyncReply::Password(MASTER.to_string()), &mut host)
        .unwrap_err();
    assert_eq!(error.code, "TOO_MANY_ATTEMPTS");
    assert_eq!(failed_attempts(host.throttle), 3);
    let action = engine.sync_join_start(&code_str, &mut host).unwrap();
    let SyncAction::Http(request) = action else {
        panic!("join setelah throttle harus Http GET");
    };

    // Setelah jeda lewat, kode yang sama bisa diselesaikan dengan sandi benar.
    join_clock.advance(2_000);
    let reply = cloud.respond(&request);
    assert_eq!(
        engine.sync_resume(reply, &mut host).unwrap(),
        SyncAction::AskPassword
    );
    let action = engine
        .sync_resume(SyncReply::Password(MASTER.to_string()), &mut host)
        .unwrap();
    assert!(matches!(action, SyncAction::Write { .. }));
    assert_eq!(failed_attempts(host.throttle), 0);
}

#[test]
fn join_ditolak_bila_sudah_ada_brankas_lokal() {
    let code = format!("KV1.{}.{}", "0123456789abcdef0123456789abcdef", KUNCI_LAIN);
    let (mut engine, _clock, mut throttle) = siap();
    let mut host = HostState {
        has_vault: true,
        candidates: &[],
        throttle: &mut throttle,
        sync_meta: None,
    };
    let error = engine.sync_join_start(&code, &mut host).unwrap_err();
    assert_eq!(error.code, "ALREADY_EXISTS");
    assert!(!engine.sync_status(&host).active);
    drop(host);

    let mut engine_locked = test_engine(Arc::new(TestClock::new(1_000)));
    let mut throttle_locked = UnlockThrottle::new();
    let mut host_locked = HostState {
        has_vault: true,
        candidates: &[],
        throttle: &mut throttle_locked,
        sync_meta: None,
    };
    let error = engine_locked.sync_join_start(&code, &mut host_locked).unwrap_err();
    assert_eq!(error.code, "ALREADY_EXISTS");
    assert!(!engine_locked.status(true).unlocked);
}

#[test]
fn batal_abort_dan_commit_gabungan_menjaga_sesi_dan_tx_id() {
    let clock = Arc::new(TestClock::new(10_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    let mut host = HostState {
        has_vault: false,
        candidates: &[],
        throttle: &mut throttle,
        sync_meta: None,
    };
    let write = write_dari(engine.create_vault(MASTER, &mut host).unwrap());
    host.has_vault = true;
    assert!(engine.commit_any_write(write.tx_id, &mut host).unwrap().is_none());
    assert!(engine.status(true).unlocked);
    assert_eq!(
        engine.commit_any_write(999_999, &mut host).unwrap_err().code,
        "INTERNAL"
    );
    engine.abort_any_write(999_999);

    let write = write_dari(engine.save_entry(input_login("biasa", "u", "p")).unwrap());
    engine.abort_any_write(write.tx_id);
    assert!(judul(&mut engine).is_empty());

    let action = engine.sync_enable(MASTER, &mut host).unwrap();
    let SyncAction::Write { tx_id, .. } = action else {
        panic!("harus Write");
    };
    assert_eq!(
        engine
            .save_entry(input_login("blokir", "u", "p"))
            .unwrap_err()
            .code,
        "SYNC_BUSY"
    );
    engine.sync_abort(tx_id + 1);
    assert_eq!(
        engine
            .save_entry(input_login("blokir-lagi", "u", "p"))
            .unwrap_err()
            .code,
        "SYNC_BUSY"
    );
    engine.sync_abort(tx_id);
    assert!(!engine.sync_status(&host).active);
    assert_eq!(
        engine.sync_start(&mut host).unwrap(),
        SyncAction::Done { changed: false }
    );

    let action = engine.sync_enable(MASTER, &mut host).unwrap();
    let SyncAction::Write { tx_id, .. } = action else {
        panic!("harus Write");
    };
    engine.abort_any_write(tx_id);
    assert!(!engine.sync_status(&host).active);
    let write = write_dari(engine.save_entry(input_login("bebas", "u", "p")).unwrap());
    engine.commit_any_write(write.tx_id, &mut host).unwrap();
    assert_eq!(judul(&mut engine), vec!["bebas"]);

    let action = engine.sync_enable(MASTER, &mut host).unwrap();
    assert!(matches!(action, SyncAction::Write { .. }));
    engine.sync_cancel();
    assert!(!engine.sync_status(&host).active);
    assert_eq!(
        engine.sync_start(&mut host).unwrap(),
        SyncAction::Done { changed: false }
    );
    let write = write_dari(engine.save_entry(input_login("setelah-cancel", "u", "p")).unwrap());
    engine.commit_any_write(write.tx_id, &mut host).unwrap();
    assert_eq!(judul(&mut engine), vec!["bebas", "setelah-cancel"]);
}

#[test]
fn bentuk_kabel_langkah_dan_status_sinkron() {
    let request = SyncHttpRequest {
        method: SyncHttpMethod::Put,
        path: "/api/v1/vault/abc".to_string(),
        headers: BTreeMap::from([
            ("Authorization".to_string(), "Bearer rahasia-auth".to_string()),
            ("If-Match".to_string(), "\"2\"".to_string()),
        ]),
        body: Some("{\"format\":4}".to_string()),
    };
    let http = serde_json::to_value(SyncAction::Http(request.clone())).unwrap();
    assert_eq!(http["type"], "http");
    assert_eq!(http["request"]["method"], "PUT");
    assert_eq!(http["request"]["path"], "/api/v1/vault/abc");
    assert_eq!(http["request"]["headers"]["Authorization"], "Bearer rahasia-auth");
    assert_eq!(http["request"]["body"], "{\"format\":4}");
    let printed_request = format!("{request:?}");
    assert!(!printed_request.contains("rahasia-auth"));
    assert_eq!(
        serde_json::to_value(SyncHttpMethod::Get).unwrap(),
        serde_json::json!("GET")
    );
    assert_eq!(
        serde_json::to_value(SyncHttpMethod::Post).unwrap(),
        serde_json::json!("POST")
    );
    assert_eq!(
        serde_json::to_value(SyncHttpMethod::Delete).unwrap(),
        serde_json::json!("DELETE")
    );

    let meta = SyncMeta {
        revision: Some(3),
        dirty: true,
        last_synced_at: Some(99),
        base_wrap_hash: Some("hash".to_string()),
    };
    let write = serde_json::to_value(SyncAction::Write {
        tx_id: 7,
        envelope_json: "{}".to_string(),
        sync_meta: Some(meta.clone()),
    })
    .unwrap();
    assert_eq!(write["type"], "write");
    assert_eq!(write["txId"], 7);
    assert_eq!(write["envelopeJson"], "{}");
    assert_eq!(write["syncMeta"]["revision"], 3);
    assert_eq!(write["syncMeta"]["dirty"], true);
    assert_eq!(write["syncMeta"]["lastSyncedAt"], 99);
    assert_eq!(write["syncMeta"]["baseWrapHash"], "hash");
    let roundtrip: SyncMeta = serde_json::from_value(write["syncMeta"].clone()).unwrap();
    assert_eq!(roundtrip, meta);

    let ask = serde_json::to_value(SyncAction::AskWrapChoice {
        local_wrap_hash: "lokal".to_string(),
        cloud_wrap_hash: "awan".to_string(),
    })
    .unwrap();
    assert_eq!(ask["type"], "askWrapChoice");
    assert_eq!(ask["localWrapHash"], "lokal");
    assert_eq!(ask["cloudWrapHash"], "awan");
    assert_eq!(
        serde_json::to_value(SyncAction::AskPassword).unwrap(),
        serde_json::json!({"type": "askPassword"})
    );
    assert_eq!(
        serde_json::to_value(SyncAction::Done { changed: false }).unwrap(),
        serde_json::json!({"type": "done", "changed": false})
    );
    assert_eq!(
        serde_json::from_str::<WrapChoice>("\"cloud\"").unwrap(),
        WrapChoice::Cloud
    );
    assert_eq!(
        serde_json::from_str::<WrapChoice>("\"local\"").unwrap(),
        WrapChoice::Local
    );
    assert_eq!(SYNC_MAX_ATTEMPTS, 3);
    let status_json = serde_json::to_value(SyncStatus {
        active: true,
        revision: Some(2),
        dirty: true,
        last_synced_at: Some(5),
        pending_key: false,
        needs_wrap_choice: true,
    })
    .unwrap();
    assert_eq!(status_json["lastSyncedAt"], 5);
    assert_eq!(status_json["pendingKey"], false);
    assert_eq!(status_json["needsWrapChoice"], true);
    let reply_printed = format!("{:?}", SyncReply::Password("sandi-rahasia".to_string()));
    assert!(!reply_printed.contains("sandi-rahasia"));
}

fn siapkan_konflik_pembungkus() -> (Rig, UnlockThrottle, String, String, String) {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    tambah_lokal(&mut engine, &mut throttle, &mut stored, "lokal-baru");
    samakan_sandi_lokal(&mut engine, &mut throttle, &mut stored, MASTER, NEW_MASTER);
    let local_hash = wrap_hash_of_envelope(&Envelope::from_json(&stored).unwrap());
    assert_ne!(local_hash, base_hash);
    let mut rng = TestRng::with_seed(101);
    let (cloud_json, cloud_env) = segel_dengan_sandi_baru(
        &base_json,
        MASTER,
        SANDI_AWAN,
        &["dari-cloud"],
        clock.now_ms(),
        &mut rng,
    );
    let cloud_hash = wrap_hash_of_envelope(&cloud_env);
    assert_ne!(cloud_hash, base_hash);
    assert_ne!(cloud_hash, local_hash);
    cloud.envelope = Some(cloud_json);
    cloud.revision = 2;
    let rig = Rig {
        engine,
        clock,
        cloud,
        stored,
        meta,
        code,
    };
    (rig, throttle, base_hash, local_hash, cloud_hash)
}

#[test]
fn batal_setelah_konflik_pembungkus_lalu_sync_start_menarik_cloud_dan_bertanya_lagi() {
    let (rig, mut throttle, base_hash, local_hash, cloud_hash) = siapkan_konflik_pembungkus();
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code,
    } = rig;
    clock.advance(3_000);
    let first_now = clock.now_ms();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let stop = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert!(matches!(stop, SyncAction::AskWrapChoice { .. }));
    assert_eq!(cloud.puts, 1);
    assert_eq!(cloud.gets, 1);
    assert_eq!(cloud.revision, 2);
    let ask_meta = host.sync_meta.clone().unwrap();
    assert_eq!(ask_meta.revision, Some(2));
    assert!(ask_meta.dirty);
    assert_eq!(ask_meta.last_synced_at, Some(first_now));
    assert_eq!(ask_meta.base_wrap_hash.as_deref(), Some(base_hash.as_str()));
    assert!(engine.sync_status(&host).needs_wrap_choice);

    engine.sync_cancel();
    assert!(!engine.sync_status(&host).needs_wrap_choice);
    assert!(engine.sync_status(&host).dirty);
    let puts_before = cloud.puts;
    let gets_before = cloud.gets;
    let retry = engine.sync_start(&mut host).unwrap();
    let SyncAction::Http(request) = &retry else {
        panic!("harus Http");
    };
    assert_eq!(request.method, SyncHttpMethod::Get);
    assert_eq!(request.path, format!("/api/v1/vault/{}", code.room_id));
    assert!(request.headers.get("If-None-Match").is_none());
    assert!(request.headers.get("If-Match").is_none());
    assert!(request.body.is_none());
    assert_eq!(cloud.puts, puts_before);
    assert_eq!(cloud.gets, gets_before);

    clock.advance(700);
    let second_now = clock.now_ms();
    let asked_again = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        retry,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    let SyncAction::AskWrapChoice {
        local_wrap_hash,
        cloud_wrap_hash,
    } = asked_again
    else {
        panic!("harus AskWrapChoice lagi");
    };
    assert_eq!(local_wrap_hash, local_hash);
    assert_eq!(cloud_wrap_hash, cloud_hash);
    assert_eq!(cloud.puts, puts_before);
    assert_eq!(cloud.gets, gets_before + 1);
    assert_eq!(cloud.revision, 2);
    let ask_meta_again = host.sync_meta.clone().unwrap();
    assert_eq!(ask_meta_again.revision, Some(2));
    assert!(ask_meta_again.dirty);
    assert_eq!(ask_meta_again.last_synced_at, Some(second_now));
    assert_eq!(
        ask_meta_again.base_wrap_hash.as_deref(),
        Some(base_hash.as_str())
    );
    assert!(engine.sync_status(&host).needs_wrap_choice);

    let chosen = engine
        .sync_resume(SyncReply::WrapChoice(WrapChoice::Cloud), &mut host)
        .unwrap();
    assert!(matches!(chosen, SyncAction::Write { .. }));
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        chosen,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.unwrap();
    assert_eq!(cloud.puts, puts_before + 1);
    assert_eq!(cloud.revision, 3);
    assert_eq!(cloud.envelope.as_deref(), Some(stored.as_str()));
    let final_env = Envelope::from_json(&stored).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), cloud_hash);
    assert!(final_env.unlock(SANDI_AWAN).is_ok());
    assert!(final_env.unlock(NEW_MASTER).is_err());
    let (vault_awan, _) = final_env.unlock(SANDI_AWAN).unwrap();
    let mut titles: Vec<String> = vault_awan
        .entries
        .iter()
        .map(|entry| entry.title.clone())
        .collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud", "lokal-baru"]);
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(second_now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(cloud_hash.as_str()));
    let last_put = cloud
        .requests
        .iter()
        .rev()
        .find(|req| req.method == SyncHttpMethod::Put)
        .unwrap();
    assert_eq!(last_put.path, format!("/api/v1/vault/{}", code.room_id));
    assert_eq!(
        last_put.headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    assert_eq!(last_put.body.as_deref(), Some(stored.as_str()));
}

#[test]
fn muat_ulang_setelah_konflik_pembungkus_lalu_sync_start_menarik_cloud_dan_bertanya_lagi() {
    let (rig, mut throttle, base_hash, local_hash, cloud_hash) = siapkan_konflik_pembungkus();
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored,
        meta,
        code: _,
    } = rig;
    clock.advance(3_000);
    let first_now = clock.now_ms();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let stop = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert!(matches!(stop, SyncAction::AskWrapChoice { .. }));
    let persisted_json = stored_now.clone().unwrap();
    let persisted_meta = host.sync_meta.clone();
    assert_eq!(persisted_meta.as_ref().unwrap().revision, Some(2));
    assert!(persisted_meta.as_ref().unwrap().dirty);
    assert_eq!(persisted_meta.as_ref().unwrap().last_synced_at, Some(first_now));
    assert_eq!(
        persisted_meta.as_ref().unwrap().base_wrap_hash.as_deref(),
        Some(base_hash.as_str())
    );
    drop(host);
    drop(engine);

    // Muat ulang dari penyimpanan lokal: state pilihan pembungkus di memori hilang.
    clock.advance(500);
    let second_now = clock.now_ms();
    let mut engine2 = test_engine(clock.clone());
    let mut throttle2 = UnlockThrottle::new();
    let candidates = [EnvelopeCandidate {
        envelope: Envelope::from_json(&persisted_json).unwrap(),
        from_backup: false,
    }];
    let mut host2 = HostState {
        has_vault: true,
        candidates: &candidates,
        throttle: &mut throttle2,
        sync_meta: persisted_meta,
    };
    engine2.unlock(NEW_MASTER, &mut host2).unwrap();
    assert_eq!(judul(&mut engine2), vec!["awal", "dari-cloud", "lokal-baru"]);
    assert!(!engine2.sync_status(&host2).needs_wrap_choice);
    assert!(engine2.sync_status(&host2).dirty);

    let puts_before = cloud.puts;
    let gets_before = cloud.gets;
    let retry = engine2.sync_start(&mut host2).unwrap();
    let SyncAction::Http(request) = &retry else {
        panic!("harus Http");
    };
    assert_eq!(request.method, SyncHttpMethod::Get);
    assert!(request.headers.get("If-None-Match").is_none());
    assert!(request.headers.get("If-Match").is_none());
    assert!(request.body.is_none());
    assert_eq!(cloud.puts, puts_before);
    assert_eq!(cloud.gets, gets_before);

    let mut stored2 = Some(persisted_json.clone());
    let mut choices2 = VecDeque::new();
    let asked_again = drive(
        &mut engine2,
        &mut cloud,
        &mut host2,
        retry,
        &mut stored2,
        &mut choices2,
    )
    .unwrap();
    let SyncAction::AskWrapChoice {
        local_wrap_hash,
        cloud_wrap_hash,
    } = asked_again
    else {
        panic!("harus AskWrapChoice lagi");
    };
    assert_eq!(local_wrap_hash, local_hash);
    assert_eq!(cloud_wrap_hash, cloud_hash);
    assert_eq!(cloud.puts, puts_before);
    assert_eq!(cloud.gets, gets_before + 1);
    assert_eq!(cloud.revision, 2);
    assert!(engine2.sync_status(&host2).needs_wrap_choice);
    let ask_meta_again = host2.sync_meta.clone().unwrap();
    assert_eq!(ask_meta_again.revision, Some(2));
    assert_eq!(ask_meta_again.last_synced_at, Some(second_now));

    let chosen = engine2
        .sync_resume(SyncReply::WrapChoice(WrapChoice::Local), &mut host2)
        .unwrap();
    let SyncAction::Http(request) = &chosen else {
        panic!("pilihan Local harus langsung Http");
    };
    assert_eq!(request.method, SyncHttpMethod::Put);
    assert_eq!(
        request.headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    let done = drive(
        &mut engine2,
        &mut cloud,
        &mut host2,
        chosen,
        &mut stored2,
        &mut choices2,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    let final_stored = stored2.unwrap();
    assert_eq!(cloud.puts, puts_before + 1);
    assert_eq!(cloud.revision, 3);
    assert_eq!(cloud.envelope.as_deref(), Some(final_stored.as_str()));
    let final_env = Envelope::from_json(&final_stored).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), local_hash);
    let (vault_new, _) = final_env.unlock(NEW_MASTER).unwrap();
    let mut titles: Vec<String> = vault_new
        .entries
        .iter()
        .map(|entry| entry.title.clone())
        .collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud", "lokal-baru"]);
    assert!(final_env.unlock(SANDI_AWAN).is_err());
    let final_meta = host2.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(second_now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(local_hash.as_str()));
    assert_eq!(judul(&mut engine2), vec!["awal", "dari-cloud", "lokal-baru"]);
}

#[test]
fn hanya_lokal_mengganti_pembungkus_menarik_cloud_lalu_push_dengan_pembungkus_lokal() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    samakan_sandi_lokal(&mut engine, &mut throttle, &mut stored, MASTER, NEW_MASTER);
    let local_hash = wrap_hash_of_envelope(&Envelope::from_json(&stored).unwrap());
    assert_ne!(local_hash, base_hash);
    let mut rng = TestRng::with_seed(111);
    let cloud_json = segel_dengan_entri(
        &base_json,
        MASTER,
        &["dari-cloud"],
        clock.now_ms(),
        &mut rng,
    );
    let cloud_env = Envelope::from_json(&cloud_json).unwrap();
    assert_eq!(wrap_hash_of_envelope(&cloud_env), base_hash);
    cloud.envelope = Some(cloud_json);
    cloud.revision = 2;
    clock.advance(1_500);
    let now = clock.now_ms();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    let action = engine.sync_start(&mut host).unwrap();
    let SyncAction::Http(request) = &action else {
        panic!("harus Http");
    };
    assert_eq!(request.method, SyncHttpMethod::Get);
    assert!(request.headers.get("If-None-Match").is_none());
    assert!(request.headers.get("If-Match").is_none());
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.unwrap();
    assert_eq!(cloud.gets, 1);
    assert_eq!(cloud.puts, 2);
    assert_eq!(cloud.revision, 3);
    assert_eq!(cloud.requests[1].method, SyncHttpMethod::Get);
    assert_eq!(cloud.requests[2].method, SyncHttpMethod::Put);
    assert_eq!(
        cloud.requests[2].headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    assert_eq!(cloud.envelope.as_deref(), Some(stored.as_str()));
    let final_env = Envelope::from_json(&stored).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), local_hash);
    let (vault_new, _) = final_env.unlock(NEW_MASTER).unwrap();
    let mut titles: Vec<String> = vault_new
        .entries
        .iter()
        .map(|entry| entry.title.clone())
        .collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud"]);
    assert!(final_env.unlock(MASTER).is_err());
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(local_hash.as_str()));
    assert_eq!(judul(&mut engine), vec!["awal", "dari-cloud"]);
}

fn buka_engine(stored: &str, master: &str, clock: Arc<TestClock>) -> (Engine, UnlockThrottle) {
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    let candidates = [EnvelopeCandidate {
        envelope: Envelope::from_json(stored).unwrap(),
        from_backup: false,
    }];
    {
        let mut host = HostState {
            has_vault: true,
            candidates: &candidates,
            throttle: &mut throttle,
            sync_meta: None,
        };
        engine.unlock(master, &mut host).unwrap();
    }
    (engine, throttle)
}

fn config_b() -> SyncConfig {
    SyncConfig {
        room_id: "fedcba9876543210fedcba9876543210".to_string(),
        key: Zeroizing::new(KUNCI_LAIN.to_string()),
        pending_key: None,
    }
}

fn kode_untuk(sync: &SyncConfig) -> String {
    let code = ConnectCode {
        room_id: sync.room_id.clone(),
        key: sync.key.clone(),
    };
    format_connect_code(&code).as_str().to_string()
}

fn segel_cloud_b(
    template_json: &str,
    template_master: &str,
    new_master: Option<&str>,
    sync: &SyncConfig,
    titles: &[&str],
    now: u64,
    rng: &mut TestRng,
) -> String {
    let template = Envelope::from_json(template_json).unwrap();
    let (mut vault, dek) = template.unlock(template_master).unwrap();
    for title in titles {
        vault
            .upsert(input_login(title, "awan", "sandi-awan"), now, rng)
            .unwrap();
    }
    vault.sync = Some(sync.clone());
    let sealed = match new_master {
        Some(password) => {
            let wrapped = template
                .rewrap_with_password(&dek, password, cost_kecil(), rng)
                .unwrap();
            wrapped.seal_payload(&dek, &vault, rng).unwrap()
        }
        None => template.seal_payload(&dek, &vault, rng).unwrap(),
    };
    sealed.to_json().unwrap()
}

fn cloud_untuk(sync: &SyncConfig, envelope_json: String, revision: u64) -> FakeCloud {
    let auth = auth_key(sync.key.as_str(), &sync.room_id).unwrap();
    FakeCloud {
        envelope: Some(envelope_json),
        revision,
        auth_hash: Some(auth_hash(&auth)),
        ..FakeCloud::new()
    }
}

fn pending_dari(envelope_json: &str, master: &str) -> Option<String> {
    let (vault, _) = Envelope::from_json(envelope_json)
        .unwrap()
        .unlock(master)
        .unwrap();
    vault
        .sync
        .as_ref()
        .and_then(|config| config.pending_key.as_ref().map(|key| key.to_string()))
}

#[test]
fn rotasi_dua_fase_menuntaskan_kunci_baru_dan_kode_lama_ditolak() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored,
        meta,
        code,
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let entries_before = judul(&mut engine);
    let old_auth_hash = cloud.auth_hash.clone();
    clock.advance(300);
    let now = clock.now_ms();

    let action = engine.sync_rotate_start(MASTER, &mut host).unwrap();
    let SyncAction::Write {
        envelope_json,
        sync_meta,
        ..
    } = &action
    else {
        panic!("rotasi harus Write dulu");
    };
    assert_eq!(sync_meta, &Some(meta.clone()));
    let (vault, _) = Envelope::from_json(envelope_json)
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    let config = vault.sync.clone().unwrap();
    assert_eq!(config.key.as_str(), code.key.as_str());
    let pending = config.pending_key.clone().expect("pendingKey harus ada");
    assert_ne!(pending.as_str(), code.key.as_str());
    assert!(!envelope_json.contains(pending.as_str()));
    let old_auth = auth_key(code.key.as_str(), &code.room_id).unwrap();
    let new_auth = auth_key(pending.as_str(), &code.room_id).unwrap();
    let new_hash = auth_hash(&new_auth);

    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.rotates, 1);
    assert_eq!(cloud.auth_hash.as_deref(), Some(new_hash.as_str()));
    assert_ne!(cloud.auth_hash, old_auth_hash);
    assert_eq!(cloud.revision, 2);
    assert_eq!(cloud.puts, 2);
    assert_eq!(cloud.requests[1].method, SyncHttpMethod::Post);
    assert_eq!(
        cloud.requests[1].path,
        format!("/api/v1/vault/{}/rotate-key", code.room_id)
    );
    assert_eq!(
        cloud.requests[1].headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", old_auth.as_str()).as_str())
    );
    let body: serde_json::Value =
        serde_json::from_str(cloud.requests[1].body.as_deref().unwrap()).unwrap();
    assert_eq!(body["newAuthHash"], serde_json::json!(new_hash));
    assert!(cloud.requests.iter().all(|request| !request
        .headers
        .get("Authorization")
        .is_some_and(|value| value.contains(pending.as_str()))
        && !request.path.contains(pending.as_str())));
    assert_eq!(cloud.requests[2].method, SyncHttpMethod::Put);
    assert_eq!(
        cloud.requests[2].headers.get("If-Match").map(String::as_str),
        Some("\"1\"")
    );
    assert_eq!(
        cloud.requests[2].headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", new_auth.as_str()).as_str())
    );
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(2));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    let final_env = Envelope::from_json(stored.as_ref().unwrap()).unwrap();
    assert_eq!(
        final_meta.base_wrap_hash.as_deref(),
        Some(wrap_hash_of_envelope(&final_env).as_str())
    );
    let (final_vault, _) = final_env.unlock(MASTER).unwrap();
    let final_sync = final_vault.sync.clone().unwrap();
    assert_eq!(final_sync.key.as_str(), pending.as_str());
    assert!(final_sync.pending_key.is_none());
    assert_eq!(judul(&mut engine), entries_before);
    let status = engine.sync_status(&host);
    assert!(status.active);
    assert!(!status.pending_key);
    assert_eq!(status.revision, Some(2));
    let new_code = engine.sync_connect_code(MASTER, &mut host).unwrap();
    assert_eq!(new_code, format!("KV1.{}.{}", code.room_id, pending.as_str()));
    let old_request = crate::sync::get_request(&code.room_id, &old_auth, None);
    assert!(matches!(
        cloud.respond(&old_request),
        SyncReply::Http { status: 401, .. }
    ));
}

#[test]
fn rotasi_pulih_saat_balasan_rotate_key_hilang() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored: _,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    cloud.rotate_apply_then_status = Some(0);

    let action = engine.sync_rotate_start(MASTER, &mut host).unwrap();
    let SyncAction::Write {
        tx_id,
        envelope_json,
        sync_meta,
    } = action
    else {
        panic!("harus Write");
    };
    assert_eq!(sync_meta, Some(meta.clone()));
    let pending = pending_dari(&envelope_json, MASTER).expect("pendingKey");
    host.sync_meta = sync_meta;
    let mut stored = Some(envelope_json);
    let post = engine.commit_any_write(tx_id, &mut host).unwrap().unwrap();
    let SyncAction::Http(request) = post else {
        panic!("harus Http POST");
    };
    assert_eq!(request.method, SyncHttpMethod::Post);
    let old_auth = auth_key(code.key.as_str(), &code.room_id).unwrap();
    let new_auth = auth_key(pending.as_str(), &code.room_id).unwrap();
    assert_eq!(
        request.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", old_auth.as_str()).as_str())
    );
    let reply = cloud.respond(&request);
    assert!(matches!(reply, SyncReply::Http { status: 0, .. }));
    assert_eq!(cloud.rotates, 1);
    assert_eq!(cloud.auth_hash.as_deref(), Some(auth_hash(&new_auth).as_str()));
    // Balasan hilang dan host memuat ulang aplikasi dari envelope + meta tersimpan.
    let persisted_json = stored.clone().unwrap();
    drop(host);
    drop(engine);
    let (mut engine2, mut throttle2) = buka_engine(&persisted_json, MASTER, clock.clone());
    let mut host2 = self::host(&mut throttle2);
    host2.sync_meta = Some(meta.clone());
    assert!(engine2.sync_status(&host2).pending_key);
    clock.advance(50);
    let now = clock.now_ms();
    let probe = engine2.sync_start(&mut host2).unwrap();
    let SyncAction::Http(probe_req) = &probe else {
        panic!("harus Http GET");
    };
    assert_eq!(probe_req.method, SyncHttpMethod::Get);
    assert_eq!(
        probe_req.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", new_auth.as_str()).as_str())
    );
    assert!(probe_req.headers.get("If-None-Match").is_none());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine2,
        &mut cloud,
        &mut host2,
        probe,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.rotates, 1, "tidak boleh ada rotate-key kedua");
    assert_eq!(cloud.puts, 2);
    assert_eq!(cloud.revision, 2);
    let final_meta = host2.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(2));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    let final_env = Envelope::from_json(stored.as_ref().unwrap()).unwrap();
    let (final_vault, _) = final_env.unlock(MASTER).unwrap();
    let final_sync = final_vault.sync.clone().unwrap();
    assert_eq!(final_sync.key.as_str(), pending.as_str());
    assert!(final_sync.pending_key.is_none());
    assert_eq!(judul(&mut engine2), vec!["awal"]);
    assert!(!engine2.sync_status(&host2).pending_key);
    assert_eq!(
        engine2.sync_connect_code(MASTER, &mut host2).unwrap(),
        format!("KV1.{}.{}", code.room_id, pending.as_str())
    );
}

#[test]
fn rotasi_pulih_saat_rotate_key_belum_sampai_di_server() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored,
        meta,
        code,
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    cloud.rotate_fail_status = Some(0);
    clock.advance(100);
    let now = clock.now_ms();
    let action = engine.sync_rotate_start(MASTER, &mut host).unwrap();
    let pending = match &action {
        SyncAction::Write { envelope_json, .. } => pending_dari(envelope_json, MASTER).unwrap(),
        _ => panic!("harus Write"),
    };
    let old_auth = auth_key(code.key.as_str(), &code.room_id).unwrap();
    let new_auth = auth_key(pending.as_str(), &code.room_id).unwrap();
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.rotates, 2);
    assert_eq!(cloud.revision, 2);
    assert_eq!(cloud.puts, 2);
    let methods: Vec<SyncHttpMethod> = cloud.requests[1..]
        .iter()
        .map(|request| request.method)
        .collect();
    assert_eq!(
        methods,
        vec![
            SyncHttpMethod::Post,
            SyncHttpMethod::Get,
            SyncHttpMethod::Get,
            SyncHttpMethod::Post,
            SyncHttpMethod::Put,
        ]
    );
    let posts: Vec<&SyncHttpRequest> = cloud
        .requests
        .iter()
        .filter(|request| request.method == SyncHttpMethod::Post)
        .collect();
    assert_eq!(posts.len(), 2);
    assert_eq!(posts[0].body, posts[1].body);
    let body: serde_json::Value =
        serde_json::from_str(posts[0].body.as_deref().unwrap()).unwrap();
    assert_eq!(body["newAuthHash"], serde_json::json!(auth_hash(&new_auth)));
    assert_eq!(
        cloud.requests[2].headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", new_auth.as_str()).as_str())
    );
    assert_eq!(
        cloud.requests[3].headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", old_auth.as_str()).as_str())
    );
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(2));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    let (final_vault, _) = Envelope::from_json(stored.as_ref().unwrap())
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    let final_sync = final_vault.sync.clone().unwrap();
    assert_eq!(final_sync.key.as_str(), pending.as_str());
    assert!(final_sync.pending_key.is_none());
}

#[test]
fn rotasi_kehilangan_jaringan_sebelum_post_dan_sesudah_server_menerima_sama_sama_aman() {
    // (a) status 0 pada POST sebelum server menerapkan -> sync_start memulihkan.
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored: _,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let action = engine.sync_rotate_start(MASTER, &mut host).unwrap();
    let SyncAction::Write {
        tx_id,
        envelope_json,
        sync_meta,
    } = action
    else {
        panic!("harus Write");
    };
    let pending = pending_dari(&envelope_json, MASTER).unwrap();
    let old_auth = auth_key(code.key.as_str(), &code.room_id).unwrap();
    let new_auth = auth_key(pending.as_str(), &code.room_id).unwrap();
    host.sync_meta = sync_meta;
    let stored = Some(envelope_json);
    let post = engine.commit_any_write(tx_id, &mut host).unwrap().unwrap();
    let SyncAction::Http(request) = post else {
        panic!("harus POST");
    };
    cloud.rotate_fail_status = Some(0);
    let reply = cloud.respond(&request);
    assert!(matches!(reply, SyncReply::Http { status: 0, .. }));
    assert_eq!(cloud.auth_hash.as_deref(), Some(auth_hash(&old_auth).as_str()));
    let probe = engine.sync_resume(reply, &mut host).unwrap();
    let SyncAction::Http(probe_req) = &probe else {
        panic!("status 0 harus langsung probe GET kunci baru");
    };
    assert_eq!(probe_req.method, SyncHttpMethod::Get);
    assert_eq!(
        probe_req.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", new_auth.as_str()).as_str())
    );
    engine.sync_cancel();
    let persisted_json = stored.clone().unwrap();
    drop(host);
    drop(engine);
    let (mut engine2, mut throttle2) = buka_engine(&persisted_json, MASTER, clock.clone());
    let mut host2 = self::host(&mut throttle2);
    host2.sync_meta = Some(meta.clone());
    let retry = engine2.sync_start(&mut host2).unwrap();
    let SyncAction::Http(retry_req) = &retry else {
        panic!("harus GET probe");
    };
    assert_eq!(
        retry_req.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", new_auth.as_str()).as_str())
    );
    let mut choices = VecDeque::new();
    let mut stored2 = Some(persisted_json);
    let done = drive(
        &mut engine2,
        &mut cloud,
        &mut host2,
        retry,
        &mut stored2,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.rotates, 2);
    assert_eq!(cloud.revision, 2);
    assert_eq!(cloud.auth_hash.as_deref(), Some(auth_hash(&new_auth).as_str()));
    let methods: Vec<SyncHttpMethod> = cloud.requests[1..]
        .iter()
        .map(|request| request.method)
        .collect();
    assert_eq!(
        methods,
        vec![
            SyncHttpMethod::Post,
            SyncHttpMethod::Get,
            SyncHttpMethod::Get,
            SyncHttpMethod::Post,
            SyncHttpMethod::Put,
        ]
    );
    assert_eq!(
        cloud.requests[2].headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", new_auth.as_str()).as_str())
    );
    assert_eq!(
        cloud.requests[3].headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", old_auth.as_str()).as_str())
    );

    // (b) status 0 pada PUT push setelah rotate-key 200.
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored,
        meta,
        ..
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    clock.advance(200);
    let action = engine.sync_rotate_start(MASTER, &mut host).unwrap();
    let pending = match &action {
        SyncAction::Write { envelope_json, .. } => pending_dari(envelope_json, MASTER).unwrap(),
        _ => panic!("harus Write"),
    };
    cloud.put_fail_status = Some(0);
    let mut choices = VecDeque::new();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_OFFLINE");
    assert_eq!(cloud.rotates, 1);
    assert_eq!(cloud.revision, 1);
    assert_eq!(cloud.puts, 2);
    let stored_after_fail = stored.clone().unwrap();
    let (vault_after, _) = Envelope::from_json(&stored_after_fail)
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    let config_after = vault_after.sync.clone().unwrap();
    assert_eq!(config_after.key.as_str(), pending.as_str());
    assert!(config_after.pending_key.is_none());
    let meta_after = host.sync_meta.clone().unwrap();
    assert_eq!(meta_after.revision, Some(1));
    assert!(meta_after.dirty);
    assert!(!engine.sync_status(&host).pending_key);
    let retry = engine.sync_start(&mut host).unwrap();
    let SyncAction::Http(req) = &retry else {
        panic!("harus PUT");
    };
    assert_eq!(req.method, SyncHttpMethod::Put);
    assert_eq!(
        req.headers.get("If-Match").map(String::as_str),
        Some("\"1\"")
    );
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        retry,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.revision, 2);
    assert_eq!(host.sync_meta.as_ref().unwrap().revision, Some(2));
    assert!(!host.sync_meta.as_ref().unwrap().dirty);
}

#[test]
fn rotasi_bila_kedua_bearer_ditolak_membuang_pending_key_tanpa_kehilangan_data() {
    let Rig {
        mut engine,
        clock: _,
        mut cloud,
        stored,
        meta,
        code,
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let entries_before = judul(&mut engine);
    cloud.auth_hash = Some("0".repeat(64));
    let action = engine.sync_rotate_start(MASTER, &mut host).unwrap();
    let mut choices = VecDeque::new();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_UNAUTHORIZED");
    assert_eq!(cloud.rotates, 1);
    assert_eq!(cloud.puts, 1);
    assert_eq!(cloud.revision, 1);
    let stored_pending = stored.clone().unwrap();
    let pending = pending_dari(&stored_pending, MASTER).expect("pendingKey tetap ada");
    assert!(engine.sync_status(&host).pending_key);
    let requests_before = cloud.requests.len();
    let attempts_before = failed_attempts(host.throttle);
    for error in [
        engine.sync_rotate_start(MASTER, &mut host).unwrap_err(),
        engine
            .sync_reconnect_start(&kode_untuk(&config_b()), MASTER, &mut host)
            .unwrap_err(),
        engine.sync_disable_start(MASTER, &mut host).unwrap_err(),
        engine.sync_detach_local(&mut host).unwrap_err(),
    ] {
        assert_eq!(error.code, "SYNC_BUSY");
    }
    assert_eq!(cloud.requests.len(), requests_before);
    assert_eq!(failed_attempts(host.throttle), attempts_before);
    let recovery = engine.sync_start(&mut host).unwrap();
    let SyncAction::Http(req) = &recovery else {
        panic!("harus GET probe");
    };
    let new_auth = auth_key(pending.as_str(), &code.room_id).unwrap();
    assert_eq!(req.method, SyncHttpMethod::Get);
    assert_eq!(
        req.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", new_auth.as_str()).as_str())
    );
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        recovery,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_UNAUTHORIZED");
    let stored_drop = stored.clone().unwrap();
    let (vault_drop, _) = Envelope::from_json(&stored_drop)
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    let sync_drop = vault_drop.sync.clone().expect("sync tidak boleh hilang diam-diam");
    assert_eq!(sync_drop.key.as_str(), code.key.as_str());
    assert!(sync_drop.pending_key.is_none());
    assert_eq!(judul(&mut engine), entries_before);
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));
    let status = engine.sync_status(&host);
    assert!(status.active);
    assert!(!status.pending_key);
    assert!(!status.dirty);
    assert_eq!(cloud.requests[2].method, SyncHttpMethod::Get);
    assert_eq!(
        cloud.requests[3].headers.get("Authorization").map(String::as_str),
        Some(format!(
            "Bearer {}",
            auth_key(code.key.as_str(), &code.room_id).unwrap().as_str()
        ).as_str())
    );
}

#[test]
fn hubungkan_ulang_menolak_kode_salah_atau_brankas_lain_sebelum_menulis() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored,
        meta,
        code,
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let base_json = stored.clone().unwrap();
    let config_b = config_b();
    let code_b = kode_untuk(&config_b);
    let requests_before = cloud.requests.len();
    let puts_before = cloud.puts;

    for bad in [
        "bukan kode".to_string(),
        "KV1.pendek".to_string(),
        format!("KV1.{}.AAAA", config_b.room_id),
        format!("KV2.{}.{}", config_b.room_id, KUNCI_LAIN),
    ] {
        let error = engine
            .sync_reconnect_start(&bad, MASTER, &mut host)
            .unwrap_err();
        assert_eq!(error.code, "SYNC_CODE_INVALID");
    }
    assert_eq!(cloud.requests.len(), requests_before);
    assert_eq!(failed_attempts(host.throttle), 0);

    let auth_b = auth_key(config_b.key.as_str(), &config_b.room_id).unwrap();
    let mut choices = VecDeque::new();

    // Cloud 401 (kunci kode tidak cocok dengan ruang A).
    let action = engine
        .sync_reconnect_start(&code_b, MASTER, &mut host)
        .unwrap();
    let SyncAction::Http(req) = &action else {
        panic!("harus GET");
    };
    assert_eq!(req.method, SyncHttpMethod::Get);
    assert_eq!(req.path, format!("/api/v1/vault/{}", config_b.room_id));
    assert_eq!(
        req.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", auth_b.as_str()).as_str())
    );
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_UNAUTHORIZED");
    assert_eq!(stored.as_deref(), Some(base_json.as_str()));
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));
    assert_eq!(judul(&mut engine), vec!["awal"]);
    assert_eq!(cloud.puts, puts_before);

    // Envelope dengan vaultId lain.
    let mut rng = TestRng::with_seed(211);
    let cloud_json = segel_cloud_b(
        &base_json,
        MASTER,
        None,
        &config_b,
        &["dari-cloud"],
        20_000,
        &mut rng,
    );
    let mut foreign = Envelope::from_json(&cloud_json).unwrap();
    foreign.vault_id = "f".repeat(32);
    let foreign_json = foreign.to_json().unwrap();
    let mut cloud_foreign = cloud_untuk(&config_b, foreign_json, 2);
    let action = engine
        .sync_reconnect_start(&code_b, MASTER, &mut host)
        .unwrap();
    let error = drive(
        &mut engine,
        &mut cloud_foreign,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_CLOUD_MISMATCH");
    assert_eq!(cloud_foreign.gets, 1);
    assert_eq!(cloud_foreign.puts, 0);
    assert!(cloud_foreign.envelope.is_some());
    assert_eq!(stored.as_deref(), Some(base_json.as_str()));
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));
    assert_eq!(judul(&mut engine), vec!["awal"]);

    // Payload sync tidak cocok dengan kode.
    let payload_beda = SyncConfig {
        room_id: config_b.room_id.clone(),
        key: code.key.clone(),
        pending_key: None,
    };
    let cloud_json = segel_cloud_b(
        &base_json,
        MASTER,
        None,
        &payload_beda,
        &[],
        20_000,
        &mut rng,
    );
    let mut cloud_beda = cloud_untuk(&config_b, cloud_json, 2);
    let action = engine
        .sync_reconnect_start(&code_b, MASTER, &mut host)
        .unwrap();
    let error = drive(
        &mut engine,
        &mut cloud_beda,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_CLOUD_MISMATCH");
    assert_eq!(cloud_beda.puts, 0);
    assert_eq!(stored.as_deref(), Some(base_json.as_str()));
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));

    // Tag payload rusak.
    let cloud_json = segel_cloud_b(
        &base_json,
        MASTER,
        None,
        &config_b,
        &[],
        20_000,
        &mut rng,
    );
    let corrupt = rusakkan_tag(&cloud_json);
    let mut cloud_rusak = cloud_untuk(&config_b, corrupt, 2);
    let action = engine
        .sync_reconnect_start(&code_b, MASTER, &mut host)
        .unwrap();
    let error = drive(
        &mut engine,
        &mut cloud_rusak,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_CLOUD_UNREADABLE");
    assert_eq!(cloud_rusak.puts, 0);
    assert_eq!(stored.as_deref(), Some(base_json.as_str()));
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));
    assert_eq!(judul(&mut engine), vec!["awal"]);
    clock.advance(1);
}

#[test]
fn hubungkan_ulang_menggabung_isi_cloud_lalu_push_dan_memakai_kode_baru() {
    let Rig {
        mut engine,
        clock,
        cloud: _,
        stored,
        meta,
        code,
    } = sync_aktif();
    let base_json = stored;
    let config_b = config_b();
    let code_b = kode_untuk(&config_b);
    let mut rng = TestRng::with_seed(221);
    let cloud_json = segel_cloud_b(
        &base_json,
        MASTER,
        None,
        &config_b,
        &["dari-cloud"],
        20_000,
        &mut rng,
    );
    let mut cloud = cloud_untuk(&config_b, cloud_json, 2);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    let meta_lokal = SyncMeta {
        revision: Some(5),
        dirty: false,
        ..meta.clone()
    };
    host.sync_meta = Some(meta_lokal.clone());

    let error = engine
        .sync_reconnect_start(&code_b, WRONG_MASTER, &mut host)
        .unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    assert_eq!(failed_attempts(host.throttle), 1);
    assert_eq!(cloud.requests.len(), 0);
    assert_eq!(judul(&mut engine), vec!["awal"]);

    clock.advance(250);
    let now = clock.now_ms();
    let action = engine
        .sync_reconnect_start(&code_b, MASTER, &mut host)
        .unwrap();
    assert_eq!(failed_attempts(host.throttle), 0);
    let SyncAction::Http(req) = &action else {
        panic!("harus GET");
    };
    let auth_b = auth_key(config_b.key.as_str(), &config_b.room_id).unwrap();
    assert_eq!(req.method, SyncHttpMethod::Get);
    assert_eq!(req.path, format!("/api/v1/vault/{}", config_b.room_id));
    assert_eq!(
        req.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", auth_b.as_str()).as_str())
    );
    assert!(req.headers.get("If-None-Match").is_none());
    let mut stored_now = Some(base_json.clone());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.gets, 1);
    assert_eq!(cloud.puts, 1);
    assert_eq!(cloud.revision, 3);
    let final_json = stored_now.unwrap();
    assert_eq!(cloud.envelope.as_deref(), Some(final_json.as_str()));
    let put = cloud
        .requests
        .iter()
        .find(|request| request.method == SyncHttpMethod::Put)
        .unwrap();
    assert_eq!(
        put.headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    assert_eq!(
        put.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", auth_b.as_str()).as_str())
    );
    let final_env = Envelope::from_json(&final_json).unwrap();
    let (final_vault, _) = final_env.unlock(MASTER).unwrap();
    let final_sync = final_vault.sync.clone().unwrap();
    assert_eq!(final_sync.room_id, config_b.room_id);
    assert_eq!(final_sync.key.as_str(), config_b.key.as_str());
    assert!(final_sync.pending_key.is_none());
    let mut titles: Vec<String> = final_vault
        .entries
        .iter()
        .map(|entry| entry.title.clone())
        .collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud"]);
    let mut shown = judul(&mut engine);
    shown.sort();
    assert_eq!(shown, vec!["awal", "dari-cloud"]);
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert_eq!(
        final_meta.base_wrap_hash.as_deref(),
        Some(wrap_hash_of_envelope(&final_env).as_str())
    );
    assert_eq!(
        engine.sync_connect_code(MASTER, &mut host).unwrap(),
        code_b
    );
    let status = engine.sync_status(&host);
    assert!(status.active);
    assert_eq!(status.revision, Some(3));
    assert!(!status.dirty);
    assert!(!status.pending_key);
    let _ = code;
}

#[test]
fn hubungkan_ulang_cloud_dengan_pembungkus_berbeda_memakai_aturan_pembungkus_kunci() {
    // (a) base sama, cloud ganti sandi -> ikut cloud.
    let Rig {
        mut engine,
        clock,
        cloud: _,
        stored,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    let config_b = config_b();
    let code_b = kode_untuk(&config_b);
    let mut rng = TestRng::with_seed(231);
    let cloud_json = segel_cloud_b(
        &base_json,
        MASTER,
        Some(SANDI_AWAN),
        &config_b,
        &["dari-cloud"],
        20_000,
        &mut rng,
    );
    let cloud_env = Envelope::from_json(&cloud_json).unwrap();
    let cloud_hash = wrap_hash_of_envelope(&cloud_env);
    assert_ne!(cloud_hash, base_hash);
    let mut cloud = cloud_untuk(&config_b, cloud_json, 2);
    clock.advance(400);
    let now = clock.now_ms();
    let action = engine
        .sync_reconnect_start(&code_b, MASTER, &mut host)
        .unwrap();
    let mut stored_now = Some(base_json.clone());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert!(choices.is_empty());
    assert_eq!(cloud.puts, 1);
    assert_eq!(cloud.revision, 3);
    let final_json = stored_now.unwrap();
    let final_env = Envelope::from_json(&final_json).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), cloud_hash);
    assert_eq!(final_env.kdf, cloud_env.kdf);
    assert_eq!(final_env.key_wrap, cloud_env.key_wrap);
    assert!(final_env.unlock(SANDI_AWAN).is_ok());
    assert!(final_env.unlock(MASTER).is_err());
    let mut titles = judul(&mut engine);
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud"]);
    assert!(engine.status(true).unlocked);
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(cloud_hash.as_str()));
    let (cloud_vault, _) = Envelope::from_json(cloud.envelope.as_ref().unwrap())
        .unwrap()
        .unlock(SANDI_AWAN)
        .unwrap();
    let cloud_sync = cloud_vault.sync.clone().expect("sync cloud harus ada");
    assert_eq!(cloud_sync.key.as_str(), config_b.key.as_str());
    assert_eq!(
        engine.sync_connect_code(SANDI_AWAN, &mut host).unwrap(),
        code_b
    );
    assert_eq!(
        engine
            .sync_connect_code(MASTER, &mut host)
            .unwrap_err()
            .code,
        "INVALID_CREDENTIALS"
    );

    // (b) lokal juga ganti sandi -> AskWrapChoice.
    let Rig {
        mut engine,
        clock,
        cloud: _,
        mut stored,
        meta,
        code: _,
    } = sync_aktif();
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    let mut throttle = UnlockThrottle::new();
    samakan_sandi_lokal(&mut engine, &mut throttle, &mut stored, MASTER, NEW_MASTER);
    let local_env = Envelope::from_json(&stored).unwrap();
    let local_hash = wrap_hash_of_envelope(&local_env);
    assert_ne!(local_hash, base_hash);
    let mut rng = TestRng::with_seed(241);
    let cloud_json = segel_cloud_b(
        &base_json,
        MASTER,
        Some(SANDI_AWAN),
        &config_b,
        &["dari-cloud"],
        20_000,
        &mut rng,
    );
    let cloud_env = Envelope::from_json(&cloud_json).unwrap();
    let cloud_hash = wrap_hash_of_envelope(&cloud_env);
    assert_ne!(cloud_hash, base_hash);
    assert_ne!(cloud_hash, local_hash);
    let mut cloud = cloud_untuk(&config_b, cloud_json, 2);
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        revision: Some(1),
        dirty: true,
        last_synced_at: meta.last_synced_at,
        base_wrap_hash: meta.base_wrap_hash.clone(),
    });
    clock.advance(500);
    let now = clock.now_ms();
    let action = engine
        .sync_reconnect_start(&code_b, NEW_MASTER, &mut host)
        .unwrap();
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let stop = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    let SyncAction::AskWrapChoice {
        local_wrap_hash,
        cloud_wrap_hash,
    } = stop
    else {
        panic!("harus AskWrapChoice");
    };
    assert_eq!(local_wrap_hash, local_hash);
    assert_eq!(cloud_wrap_hash, cloud_hash);
    assert_eq!(cloud.puts, 0);
    assert!(engine.sync_status(&host).needs_wrap_choice);
    let ask_meta = host.sync_meta.clone().unwrap();
    assert_eq!(ask_meta.revision, Some(2));
    assert!(ask_meta.dirty);
    assert_eq!(ask_meta.last_synced_at, Some(now));
    assert_eq!(ask_meta.base_wrap_hash.as_deref(), Some(base_hash.as_str()));

    let chosen = engine
        .sync_resume(SyncReply::WrapChoice(WrapChoice::Cloud), &mut host)
        .unwrap();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        chosen,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    let final_json = stored_now.unwrap();
    let final_env = Envelope::from_json(&final_json).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), cloud_hash);
    assert_eq!(final_env.kdf, cloud_env.kdf);
    assert_eq!(final_env.key_wrap, cloud_env.key_wrap);
    assert!(final_env.unlock(SANDI_AWAN).is_ok());
    assert!(final_env.unlock(NEW_MASTER).is_err());
    let (vault_final, _) = final_env.unlock(SANDI_AWAN).unwrap();
    let mut titles: Vec<String> = vault_final
        .entries
        .iter()
        .map(|entry| entry.title.clone())
        .collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "dari-cloud"]);
    let final_sync = vault_final.sync.clone().unwrap();
    assert_eq!(final_sync.key.as_str(), config_b.key.as_str());
    assert!(final_sync.pending_key.is_none());
    assert_eq!(cloud.puts, 1);
    assert_eq!(cloud.revision, 3);
    let auth_b = auth_key(config_b.key.as_str(), &config_b.room_id).unwrap();
    let put = cloud
        .requests
        .iter()
        .find(|request| request.method == SyncHttpMethod::Put)
        .unwrap();
    assert_eq!(
        put.headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    assert_eq!(
        put.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", auth_b.as_str()).as_str())
    );
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(3));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.base_wrap_hash.as_deref(), Some(cloud_hash.as_str()));
    assert_eq!(final_meta.last_synced_at, Some(now));
}

#[test]
fn lepas_lokal_menghapus_sync_tanpa_http_dan_tanpa_menghapus_entri() {
    let Rig {
        mut engine,
        clock: _,
        mut cloud,
        stored,
        meta,
        code,
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let entries_before = judul(&mut engine);
    let requests_before = cloud.requests.len();
    let action = engine.sync_detach_local(&mut host).unwrap();
    let SyncAction::Write {
        envelope_json,
        sync_meta,
        ..
    } = &action
    else {
        panic!("lepas lokal harus Write");
    };
    assert_eq!(sync_meta, &None);
    assert!(!envelope_json.contains("\"roomId\""));
    assert!(!envelope_json.contains("\"key\""));
    assert!(!envelope_json.contains("\"pendingKey\""));
    assert!(!envelope_json.contains(code.key.as_str()));
    let (vault, _) = Envelope::from_json(envelope_json)
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    assert!(vault.sync.is_none());
    assert_eq!(vault.entries.len(), 1);
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.requests.len(), requests_before);
    assert_eq!(host.sync_meta, None);
    let status = engine.sync_status(&host);
    assert!(!status.active);
    assert!(!status.dirty);
    assert_eq!(judul(&mut engine), entries_before);
    let (stored_vault, _) = Envelope::from_json(stored.as_ref().unwrap())
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    assert!(stored_vault.sync.is_none());
    assert_eq!(
        engine.sync_start(&mut host).unwrap(),
        SyncAction::Done { changed: false }
    );
    assert_eq!(
        engine.sync_detach_local(&mut host).unwrap(),
        SyncAction::Done { changed: false }
    );
    assert!(cloud.envelope.is_some());
}

#[test]
fn matikan_sinkronisasi_menghapus_ruang_lalu_menghapus_sync_lokal() {
    let Rig {
        mut engine,
        clock: _,
        mut cloud,
        stored,
        meta,
        code,
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let entries_before = judul(&mut engine);
    let requests_before = cloud.requests.len();
    let puts_before = cloud.puts;

    let error = engine
        .sync_disable_start(WRONG_MASTER, &mut host)
        .unwrap_err();
    assert_eq!(error.code, "INVALID_CREDENTIALS");
    assert_eq!(failed_attempts(host.throttle), 1);
    assert_eq!(cloud.requests.len(), requests_before);

    let action = engine.sync_disable_start(MASTER, &mut host).unwrap();
    assert_eq!(failed_attempts(host.throttle), 0);
    let SyncAction::Http(req) = &action else {
        panic!("harus Http DELETE");
    };
    let old_auth = auth_key(code.key.as_str(), &code.room_id).unwrap();
    assert_eq!(req.method, SyncHttpMethod::Delete);
    assert_eq!(req.path, format!("/api/v1/vault/{}", code.room_id));
    assert_eq!(
        req.headers.get("If-Match").map(String::as_str),
        Some("\"1\"")
    );
    assert_eq!(
        req.headers.get("Authorization").map(String::as_str),
        Some(format!("Bearer {}", old_auth.as_str()).as_str())
    );
    assert!(req.body.is_none());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.deletes, 1);
    assert_eq!(cloud.requests.len(), requests_before + 1);
    assert_eq!(cloud.puts, puts_before);
    assert!(cloud.envelope.is_none());
    assert!(cloud.auth_hash.is_none());
    assert_eq!(cloud.revision, 0);
    assert_eq!(host.sync_meta, None);
    let status = engine.sync_status(&host);
    assert!(!status.active);
    assert!(!status.dirty);
    assert!(!status.pending_key);
    let (stored_vault, _) = Envelope::from_json(stored.as_ref().unwrap())
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    assert!(stored_vault.sync.is_none());
    assert_eq!(judul(&mut engine), entries_before);
    assert_eq!(
        engine.sync_start(&mut host).unwrap(),
        SyncAction::Done { changed: false }
    );

    // Tanpa revisi tersimpan, matikan ditolak sebelum password/HTTP.
    let Rig {
        mut engine,
        cloud: cloud2,
        ..
    } = sync_aktif();
    let mut throttle2 = UnlockThrottle::new();
    let mut host2 = self::host(&mut throttle2);
    assert_eq!(
        engine
            .sync_disable_start(WRONG_MASTER, &mut host2)
            .unwrap_err()
            .code,
        "SYNC_BUSY"
    );
    assert_eq!(failed_attempts(host2.throttle), 0);
    assert_eq!(cloud2.requests.len(), 1);
    assert!(cloud2.envelope.is_some());
}

#[test]
fn matikan_sinkronisasi_409_mengulang_dengan_revisi_baru_dan_gagal_jaringan_mempertahankan_sync() {
    // 409 rev 2 lalu 204 -> DELETE kedua memakai If-Match "2".
    let Rig {
        mut engine,
        clock: _,
        mut cloud,
        stored,
        meta,
        ..
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    cloud.revision = 2;
    let action = engine.sync_disable_start(MASTER, &mut host).unwrap();
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.deletes, 2);
    let deletes: Vec<&SyncHttpRequest> = cloud
        .requests
        .iter()
        .filter(|request| request.method == SyncHttpMethod::Delete)
        .collect();
    assert_eq!(deletes.len(), 2);
    assert_eq!(
        deletes[0].headers.get("If-Match").map(String::as_str),
        Some("\"1\"")
    );
    assert_eq!(
        deletes[1].headers.get("If-Match").map(String::as_str),
        Some("\"2\"")
    );
    assert!(cloud.envelope.is_none());
    assert_eq!(host.sync_meta, None);
    assert!(!engine.sync_status(&host).active);
    assert_eq!(judul(&mut engine), vec!["awal"]);

    // 409 terus-menerus -> SYNC_CONFLICT setelah tiga percobaan, sync lokal tetap aktif.
    let Rig {
        mut engine,
        clock: _,
        mut cloud,
        stored,
        meta,
        ..
    } = sync_aktif();
    let mut stored = Some(stored);
    cloud.delete_always_conflict = true;
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let stored_before = stored.clone();
    let action = engine.sync_disable_start(MASTER, &mut host).unwrap();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_CONFLICT");
    assert_eq!(cloud.deletes, 3);
    assert_eq!(cloud.puts, 1);
    assert!(cloud.envelope.is_some());
    assert_eq!(stored, stored_before);
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));
    assert!(engine.sync_status(&host).active);
    assert_eq!(judul(&mut engine), vec!["awal"]);

    // Status 0 -> SYNC_OFFLINE, sync lokal tetap aktif dan data utuh.
    let Rig {
        mut engine,
        clock: _,
        mut cloud,
        stored,
        meta,
        ..
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let stored_before = stored.clone();
    cloud.offline = true;
    let action = engine.sync_disable_start(MASTER, &mut host).unwrap();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_OFFLINE");
    assert_eq!(cloud.deletes, 0);
    assert_eq!(cloud.requests.len(), 2);
    assert_eq!(stored, stored_before);
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));
    assert!(engine.sync_status(&host).active);
    assert_eq!(judul(&mut engine), vec!["awal"]);

    // 401 -> SYNC_UNAUTHORIZED, sync lokal tetap ada; UI bisa menawarkan lepas lokal.
    let Rig {
        mut engine,
        clock: _,
        mut cloud,
        stored,
        meta,
        ..
    } = sync_aktif();
    let mut stored = Some(stored);
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    let stored_before = stored.clone();
    cloud.auth_hash = Some("0".repeat(64));
    let action = engine.sync_disable_start(MASTER, &mut host).unwrap();
    let error = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored,
        &mut choices,
    )
    .unwrap_err();
    assert_eq!(error.code, "SYNC_UNAUTHORIZED");
    assert_eq!(cloud.deletes, 1);
    assert_eq!(stored, stored_before);
    assert_eq!(host.sync_meta.as_ref(), Some(&meta));
    assert!(engine.sync_status(&host).active);
    let detach = engine.sync_detach_local(&mut host).unwrap();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        detach,
        &mut stored,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert!(!engine.sync_status(&host).active);
    assert_eq!(judul(&mut engine), vec!["awal"]);
}

#[test]
fn ganti_kata_sandi_saat_sync_aktif_menandai_dirty_dan_mengadopsi_di_sisi_lain() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        mut stored,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    let (mut engine_b, mut throttle_b) = buka_engine(&base_json, MASTER, clock.clone());
    let mut host_b = self::host(&mut throttle_b);
    host_b.sync_meta = Some(meta.clone());

    // Sisi A ganti sandi lalu host menandai dirty saat tulis biasa berhasil.
    samakan_sandi_lokal(&mut engine, &mut throttle, &mut stored, MASTER, NEW_MASTER);
    let local_env = Envelope::from_json(&stored).unwrap();
    let local_hash = wrap_hash_of_envelope(&local_env);
    assert_ne!(local_hash, base_hash);
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(SyncMeta {
        dirty: true,
        ..meta.clone()
    });
    clock.advance(600);
    let now = clock.now_ms();
    let action = engine.sync_start(&mut host).unwrap();
    let SyncAction::Http(req) = &action else {
        panic!("harus Http");
    };
    assert_eq!(req.method, SyncHttpMethod::Get);
    assert!(req.headers.get("If-Match").is_none());
    assert!(req.headers.get("If-None-Match").is_none());
    let mut stored_now = Some(stored.clone());
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    stored = stored_now.unwrap();
    assert_eq!(cloud.puts, 2);
    assert_eq!(cloud.revision, 2);
    assert_eq!(cloud.envelope.as_deref(), Some(stored.as_str()));
    let cloud_env = Envelope::from_json(&stored).unwrap();
    assert_eq!(cloud_env.kdf, local_env.kdf);
    assert_eq!(cloud_env.key_wrap, local_env.key_wrap);
    assert!(cloud_env.unlock(NEW_MASTER).is_ok());
    assert!(cloud_env.unlock(MASTER).is_err());
    let meta_a = host.sync_meta.clone().unwrap();
    assert_eq!(meta_a.revision, Some(2));
    assert!(!meta_a.dirty);
    assert_eq!(meta_a.last_synced_at, Some(now));
    assert_eq!(meta_a.base_wrap_hash.as_deref(), Some(local_hash.as_str()));

    // Sisi B (salinan sebelum ganti sandi) pull -> kdf/keyWrap cloud diadopsi.
    clock.advance(700);
    let now_b = clock.now_ms();
    let action_b = engine_b.sync_start(&mut host_b).unwrap();
    let SyncAction::Http(req_b) = &action_b else {
        panic!("harus Http");
    };
    assert_eq!(req_b.method, SyncHttpMethod::Get);
    assert_eq!(
        req_b.headers.get("If-None-Match").map(String::as_str),
        Some("\"1\"")
    );
    let mut stored_b = Some(base_json.clone());
    let mut choices_b = VecDeque::new();
    let done_b = drive(
        &mut engine_b,
        &mut cloud,
        &mut host_b,
        action_b,
        &mut stored_b,
        &mut choices_b,
    )
    .unwrap();
    assert_eq!(done_b, SyncAction::Done { changed: true });
    let stored_b_json = stored_b.unwrap();
    let env_b = Envelope::from_json(&stored_b_json).unwrap();
    assert_eq!(wrap_hash_of_envelope(&env_b), local_hash);
    assert_eq!(env_b.kdf, local_env.kdf);
    assert_eq!(env_b.key_wrap, local_env.key_wrap);
    assert!(engine_b.status(true).unlocked);
    assert_eq!(judul(&mut engine_b), vec!["awal"]);
    assert_eq!(cloud.revision, 3);
    let meta_b = host_b.sync_meta.clone().unwrap();
    assert_eq!(meta_b.revision, Some(3));
    assert!(!meta_b.dirty);
    assert_eq!(meta_b.last_synced_at, Some(now_b));
    assert_eq!(meta_b.base_wrap_hash.as_deref(), Some(local_hash.as_str()));
    drop(host_b);
    let (mut unlocked_b, _) =
        buka_engine(&stored_b_json, NEW_MASTER, clock.clone());
    assert!(unlocked_b.status(true).unlocked);
    assert!(Envelope::from_json(&stored_b_json)
        .unwrap()
        .unlock(MASTER)
        .is_err());
}

#[test]
fn dua_sisi_ganti_kata_sandi_bersamaan_menghasilkan_konflik_pembungkus() {
    // Pilih Local: cloud memakai kdf/keyWrap B; sandi A gagal membuka cloud setelah B push.
    let Rig {
        engine: mut engine_a,
        clock,
        mut cloud,
        mut stored,
        meta,
        ..
    } = sync_aktif();
    let base_json = stored.clone();
    let base_hash = wrap_hash_of_envelope(&Envelope::from_json(&base_json).unwrap());
    let (mut engine_b, mut throttle_b) = buka_engine(&base_json, MASTER, clock.clone());
    let mut stored_b = base_json.clone();
    let mut throttle_a = UnlockThrottle::new();
    tambah_lokal(&mut engine_a, &mut throttle_a, &mut stored, "lokal-a");
    samakan_sandi_lokal(&mut engine_a, &mut throttle_a, &mut stored, MASTER, NEW_MASTER);
    let local_a_env = Envelope::from_json(&stored).unwrap();
    let local_a_hash = wrap_hash_of_envelope(&local_a_env);
    let mut stored_a_now = Some(stored.clone());
    tambah_lokal(&mut engine_b, &mut throttle_b, &mut stored_b, "lokal-b");
    samakan_sandi_lokal(&mut engine_b, &mut throttle_b, &mut stored_b, MASTER, SANDI_AWAN);
    let local_b_env = Envelope::from_json(&stored_b).unwrap();
    let mut stored_b_opt = Some(stored_b.clone());
    let local_b_hash = wrap_hash_of_envelope(&local_b_env);
    let mut host_b = self::host(&mut throttle_b);
    host_b.sync_meta = Some(meta.clone());
    assert_ne!(local_a_hash, base_hash);
    assert_ne!(local_b_hash, base_hash);
    assert_ne!(local_a_hash, local_b_hash);

    let mut host_a = self::host(&mut throttle_a);
    host_a.sync_meta = Some(SyncMeta {
        dirty: true,
        ..meta.clone()
    });
    clock.advance(800);
    let action_a = engine_a.sync_start(&mut host_a).unwrap();
    let mut choices = VecDeque::new();
    let done_a = drive(
        &mut engine_a,
        &mut cloud,
        &mut host_a,
        action_a,
        &mut stored_a_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done_a, SyncAction::Done { changed: true });
    assert_eq!(cloud.revision, 2);
    assert_eq!(
        wrap_hash_of_envelope(&Envelope::from_json(cloud.envelope.as_ref().unwrap()).unwrap()),
        local_a_hash
    );

    host_b.sync_meta = Some(SyncMeta {
        dirty: true,
        ..meta.clone()
    });
    let action_b = engine_b.sync_start(&mut host_b).unwrap();
    let mut choices = VecDeque::new();
    let stop = drive(
        &mut engine_b,
        &mut cloud,
        &mut host_b,
        action_b,
        &mut stored_b_opt,
        &mut choices,
    )
    .unwrap();
    let SyncAction::AskWrapChoice {
        local_wrap_hash,
        cloud_wrap_hash,
    } = stop
    else {
        panic!("harus AskWrapChoice");
    };
    assert_eq!(local_wrap_hash, local_b_hash);
    assert_eq!(cloud_wrap_hash, local_a_hash);
    assert_eq!(cloud.puts, 2);
    assert!(engine_b.sync_status(&host_b).needs_wrap_choice);
    let chosen = engine_b
        .sync_resume(SyncReply::WrapChoice(WrapChoice::Local), &mut host_b)
        .unwrap();
    let done_b = drive(
        &mut engine_b,
        &mut cloud,
        &mut host_b,
        chosen,
        &mut stored_b_opt,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done_b, SyncAction::Done { changed: true });
    assert_eq!(cloud.revision, 3);
    assert_eq!(cloud.puts, 3);
    let cloud_env = Envelope::from_json(cloud.envelope.as_ref().unwrap()).unwrap();
    assert_eq!(wrap_hash_of_envelope(&cloud_env), local_b_hash);
    assert!(cloud_env.unlock(SANDI_AWAN).is_ok());
    assert!(cloud_env.unlock(NEW_MASTER).is_err());
    let (cloud_vault, _) = cloud_env.unlock(SANDI_AWAN).unwrap();
    let mut titles: Vec<String> = cloud_vault
        .entries
        .iter()
        .map(|entry| entry.title.clone())
        .collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "lokal-a", "lokal-b"]);
    let meta_b = host_b.sync_meta.clone().unwrap();
    assert_eq!(meta_b.revision, Some(3));
    assert!(!meta_b.dirty);
    assert_eq!(meta_b.base_wrap_hash.as_deref(), Some(local_b_hash.as_str()));

    // Pilih Cloud: envelope B mengadopsi kdf/keyWrap A; sandi A membuka cloud.
    let Rig {
        engine: mut engine_a,
        clock,
        mut cloud,
        mut stored,
        meta,
        ..
    } = sync_aktif();
    let base_json = stored.clone();
    let (mut engine_b, mut throttle_b) = buka_engine(&base_json, MASTER, clock.clone());
    let mut stored_b = base_json.clone();
    let mut throttle_a = UnlockThrottle::new();
    tambah_lokal(&mut engine_a, &mut throttle_a, &mut stored, "lokal-a");
    samakan_sandi_lokal(&mut engine_a, &mut throttle_a, &mut stored, MASTER, NEW_MASTER);
    let local_a_env = Envelope::from_json(&stored).unwrap();
    let local_a_hash = wrap_hash_of_envelope(&local_a_env);
    let mut stored_a_now = Some(stored.clone());
    tambah_lokal(&mut engine_b, &mut throttle_b, &mut stored_b, "lokal-b");
    samakan_sandi_lokal(&mut engine_b, &mut throttle_b, &mut stored_b, MASTER, SANDI_AWAN);
    let mut stored_b_opt = Some(stored_b.clone());
    let mut host_b = self::host(&mut throttle_b);
    let mut host_a = self::host(&mut throttle_a);
    host_a.sync_meta = Some(SyncMeta {
        dirty: true,
        ..meta.clone()
    });
    clock.advance(900);
    let action_a = engine_a.sync_start(&mut host_a).unwrap();
    let mut choices = VecDeque::new();
    let done_a = drive(
        &mut engine_a,
        &mut cloud,
        &mut host_a,
        action_a,
        &mut stored_a_now,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done_a, SyncAction::Done { changed: true });
    assert_eq!(cloud.revision, 2);
    host_b.sync_meta = Some(SyncMeta {
        dirty: true,
        ..meta.clone()
    });
    let action_b = engine_b.sync_start(&mut host_b).unwrap();
    let stop = drive(
        &mut engine_b,
        &mut cloud,
        &mut host_b,
        action_b,
        &mut stored_b_opt,
        &mut choices,
    )
    .unwrap();
    assert!(matches!(stop, SyncAction::AskWrapChoice { .. }));
    let chosen = engine_b
        .sync_resume(SyncReply::WrapChoice(WrapChoice::Cloud), &mut host_b)
        .unwrap();
    let done_b = drive(
        &mut engine_b,
        &mut cloud,
        &mut host_b,
        chosen,
        &mut stored_b_opt,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done_b, SyncAction::Done { changed: true });
    assert_eq!(cloud.revision, 3);
    let cloud_env = Envelope::from_json(cloud.envelope.as_ref().unwrap()).unwrap();
    assert_eq!(wrap_hash_of_envelope(&cloud_env), local_a_hash);
    assert_eq!(cloud_env.kdf, local_a_env.kdf);
    assert_eq!(cloud_env.key_wrap, local_a_env.key_wrap);
    assert!(cloud_env.unlock(NEW_MASTER).is_ok());
    assert!(cloud_env.unlock(SANDI_AWAN).is_err());
    stored_b = stored_b_opt.unwrap();
    let final_env = Envelope::from_json(&stored_b).unwrap();
    assert_eq!(wrap_hash_of_envelope(&final_env), local_a_hash);
    assert!(final_env.unlock(NEW_MASTER).is_ok());
    let (take_b, _) = final_env.unlock(NEW_MASTER).unwrap();
    let mut titles: Vec<String> = take_b
        .entries
        .iter()
        .map(|entry| entry.title.clone())
        .collect();
    titles.sort();
    assert_eq!(titles, vec!["awal", "lokal-a", "lokal-b"]);
    assert_eq!(judul(&mut engine_b), vec!["awal", "lokal-a", "lokal-b"]);
    let meta_b = host_b.sync_meta.clone().unwrap();
    assert_eq!(meta_b.revision, Some(3));
    assert!(!meta_b.dirty);
    assert_eq!(meta_b.base_wrap_hash.as_deref(), Some(local_a_hash.as_str()));
}

#[test]
fn ekspor_cadangan_tidak_memuat_sync_dan_restore_mengikuti_aturan_sync_aktif() {
    let Rig {
        mut engine,
        clock,
        mut cloud,
        stored,
        meta,
        code,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let entries_before = judul(&mut engine);

    // Ekspor saat sync aktif: tanpa roomId/key/pendingKey, sesi tidak berubah.
    let backup = ekspor(&mut engine, &mut throttle, MASTER).unwrap();
    assert!(!backup.contains("\"roomId\""));
    assert!(!backup.contains("\"key\""));
    assert!(!backup.contains("\"pendingKey\""));
    let (backup_vault, _) = Envelope::from_json(&backup)
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    assert!(backup_vault.sync.is_none());
    assert_eq!(backup_vault.entries.len(), 1);
    assert_eq!(
        cek_cadangan(&mut engine, &mut throttle, &backup, MASTER)
            .unwrap()
            .entries,
        1
    );
    assert_eq!(judul(&mut engine), entries_before);

    // Restore Replace saat sync aktif ditolak SYNC_ACTIVE sebelum parse/password.
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta.clone());
    assert!(engine.sync_status(&host).active);
    let attempts_before = failed_attempts(host.throttle);
    for (json, password) in [
        ("{\"rusak\":true", WRONG_MASTER),
        (backup.as_str(), WRONG_MASTER),
        (backup.as_str(), MASTER),
    ] {
        assert_eq!(
            engine
                .restore_backup(json, password, RestoreMode::Replace, &mut host)
                .unwrap_err()
                .code,
            "SYNC_ACTIVE"
        );
    }
    assert_eq!(failed_attempts(host.throttle), attempts_before);
    assert_eq!(judul(&mut engine), entries_before);

    // Restore Merge saat sync aktif: sync lokal tetap, lalu sync_start mem-push hasil merge.
    let awal_id = Envelope::from_json(&stored)
        .unwrap()
        .unlock(MASTER)
        .unwrap()
        .0
        .entries[0]
        .id
        .clone();
    let backup_hapus = ubah_backup(&backup, MASTER, |vault| {
        vault.entries.retain(|entry| entry.id != awal_id);
        vault.tombstones.push(Tombstone {
            id: awal_id.clone(),
            deleted_at: 9_000_000,
        });
    });
    let prepared = engine
        .restore_backup(&backup_hapus, MASTER, RestoreMode::Merge, &mut host)
        .unwrap();
    let write = write_dari(prepared);
    assert_eq!(
        write.result,
        RestoreOutcome::Merge {
            added: 0,
            updated: 0,
            unchanged: 0,
            removed: 1,
        }
    );
    let merged_env = Envelope::from_json(&write.envelope_json).unwrap();
    let (merged_vault, _) = merged_env.unlock(MASTER).unwrap();
    let merged_sync = merged_vault.sync.clone().expect("sync lokal harus tetap");
    assert_eq!(merged_sync.room_id, code.room_id);
    assert_eq!(merged_sync.key.as_str(), code.key.as_str());
    assert!(merged_sync.pending_key.is_none());
    let mut stored_merge = Some(stored.clone());
    engine
        .commit_write(write.tx_id, &mut host.throttle)
        .unwrap();
    // Guard dari sesi saja (host.sync_meta None) tetap menolak Replace.
    host.sync_meta = None;
    assert_eq!(
        engine
            .restore_backup(&backup, MASTER, RestoreMode::Replace, &mut host)
            .unwrap_err()
            .code,
        "SYNC_ACTIVE"
    );
    host.sync_meta = Some(SyncMeta {
        dirty: true,
        ..meta.clone()
    });
    clock.advance(1_000);
    let now = clock.now_ms();
    let action = engine.sync_start(&mut host).unwrap();
    let SyncAction::Http(req) = &action else {
        panic!("harus Http");
    };
    assert_eq!(req.method, SyncHttpMethod::Put);
    assert_eq!(
        req.headers.get("If-Match").map(String::as_str),
        Some("\"1\"")
    );
    let mut choices = VecDeque::new();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        action,
        &mut stored_merge,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(cloud.revision, 2);
    let final_meta = host.sync_meta.clone().unwrap();
    assert_eq!(final_meta.revision, Some(2));
    assert!(!final_meta.dirty);
    assert_eq!(final_meta.last_synced_at, Some(now));
    let cloud_vault = Envelope::from_json(cloud.envelope.as_ref().unwrap())
        .unwrap()
        .unlock(MASTER)
        .unwrap()
        .0;
    assert!(cloud_vault.sync.is_some());
    assert!(cloud_vault.entries.iter().all(|entry| entry.id != awal_id));
    assert!(cloud_vault.tombstones.iter().any(|tomb| tomb.id == awal_id));

    // Detach lalu Replace berhasil normal.
    let detach = engine.sync_detach_local(&mut host).unwrap();
    let done = drive(
        &mut engine,
        &mut cloud,
        &mut host,
        detach,
        &mut stored_merge,
        &mut choices,
    )
    .unwrap();
    assert_eq!(done, SyncAction::Done { changed: true });
    assert_eq!(host.sync_meta, None);
    let backup_lain = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
    let prepared = engine
        .restore_backup(&backup_lain, NEW_MASTER, RestoreMode::Replace, &mut host)
        .unwrap();
    let write = write_dari(prepared);
    assert!(matches!(
        write.result,
        RestoreOutcome::Replace {
            status: CoreStatus { unlocked: true, .. }
        }
    ));
    engine.commit_write(write.tx_id, &mut host.throttle).unwrap();
    assert_eq!(judul(&mut engine), vec!["Sumber"]);
    assert!(!engine.sync_status(&host).active);
    drop(host);
    drop(throttle);

    // Ekspor saat ada pendingKey juga tersaring (rotasi belum tuntas).
    let Rig {
        mut engine,
        clock: _,
        cloud: _,
        stored: _,
        meta,
        code: _,
    } = sync_aktif();
    let mut throttle = UnlockThrottle::new();
    let mut host = self::host(&mut throttle);
    host.sync_meta = Some(meta);
    let rotate = engine.sync_rotate_start(MASTER, &mut host).unwrap();
    let SyncAction::Write {
        tx_id,
        envelope_json,
        sync_meta,
    } = rotate
    else {
        panic!("harus Write");
    };
    host.sync_meta = sync_meta;
    pending_dari(&envelope_json, MASTER).expect("pendingKey harus ada");
    engine.commit_any_write(tx_id, &mut host).unwrap().unwrap();
    assert!(engine.sync_status(&host).pending_key);
    drop(host);
    let backup_pending = ekspor(&mut engine, &mut throttle, MASTER).unwrap();
    assert!(!backup_pending.contains("\"roomId\""));
    assert!(!backup_pending.contains("\"key\""));
    assert!(!backup_pending.contains("\"pendingKey\""));
    let (pending_vault, _) = Envelope::from_json(&backup_pending)
        .unwrap()
        .unlock(MASTER)
        .unwrap();
    assert!(pending_vault.sync.is_none());
    assert_eq!(pending_vault.entries.len(), 1);
    assert!(engine.sync_status(&self::host(&mut throttle)).pending_key);
    engine.sync_cancel();
}
