use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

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
    CardFields, Entry, EntryFilter, EntryInput, EntryKind, EntrySort, SecretField, Tombstone,
    TotpChange, TotpInput, Vault, VaultSettings,
};
use vault_core::throttle::UnlockThrottle;

use crate::{
    BackupCheck, Clock, CommandError, CoreStatus, Engine, EnvelopeCandidate, HostState,
    ImportPreview, ImportResult, KdfChoice, Prepared, PreparedWrite, RestoreMode, RestoreOutcome,
    parse_backup_envelope, parse_otpauth, sanitize_backup_name,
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
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle };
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
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle };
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
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle };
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
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle };
    let Prepared::Write(write) = engine.create_vault("KataSandiInduk!1", &mut host).unwrap() else {
        panic!("harus Write");
    };
    let envelope_json = write.envelope_json.clone();
    engine.commit_write(write.tx_id, &mut throttle).unwrap();
    engine.lock().unwrap();

    let env = Envelope::from_json(&envelope_json).unwrap();
    let candidates = [EnvelopeCandidate { envelope: env, from_backup: true }];
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle };
    let outcome = engine.unlock("KataSandiInduk!1", &mut host).unwrap();
    assert!(outcome.restored_from_backup);
    assert_eq!(outcome.restore_envelope_json, Some(envelope_json));
}

#[test]
fn commit_dengan_tx_id_salah_ditolak_tanpa_mengubah_sesi() {
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle };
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
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle };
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
        let mut host = HostState { has_vault: false, candidates: &empty, throttle: &mut throttle };
        let error = engine.unlock(MASTER, &mut host).unwrap_err();
        assert_eq!(error.code, "NOT_FOUND");
    }
    {
        let mut host = HostState { has_vault: true, candidates: &empty, throttle: &mut throttle };
        let error = engine.unlock(MASTER, &mut host).unwrap_err();
        assert_eq!(error.code, "INVALID_CREDENTIALS");
    }

    let envelope_json = buat_dan_commit(&mut engine, &mut throttle);
    engine.lock().unwrap();
    let env = Envelope::from_json(&envelope_json).unwrap();
    let candidates = [EnvelopeCandidate { envelope: env, from_backup: false }];
    for _ in 0..3 {
        let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle };
        let error = engine.unlock("KataSandiSalah!1", &mut host).unwrap_err();
        assert_eq!(error.code, "INVALID_CREDENTIALS");
    }
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle };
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
    let mut host = HostState { has_vault: false, candidates: &[], throttle: &mut throttle };
    let Prepared::Write(first) = engine.create_vault(MASTER, &mut host).unwrap() else {
        panic!("harus Write");
    };
    let error = engine.create_vault(MASTER, &mut host).unwrap_err();
    assert_eq!(error.code, "INTERNAL");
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
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle };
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
fn perintah_tulis_kedua_saat_menunggu_commit_ditolak_internal() {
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
    assert_eq!(error.code, "INTERNAL");
    let error = engine.save_settings(VaultSettings::default()).unwrap_err();
    assert_eq!(error.code, "INTERNAL");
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
        "INTERNAL"
    );
    assert_eq!(
        pulihkan(&mut engine, &mut throttle, &backup, MASTER, RestoreMode::Merge)
            .unwrap_err()
            .code,
        "INTERNAL"
    );
    assert_eq!(
        terapkan_impor(&mut engine, &mut throttle, &preview.token, MASTER)
            .unwrap_err()
            .code,
        "INTERNAL"
    );
    assert_eq!(
        ganti_sandi(&mut engine, &mut throttle, MASTER, NEW_MASTER)
            .unwrap_err()
            .code,
        "INTERNAL"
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
