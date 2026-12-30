use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use vault_core::PasswordOptions;
use vault_core::VaultError;
use vault_core::constants::{BACKGROUND_GRACE_MS, IDLE_LOCK_MS, KDF_FLOOR_M_KIB, KDF_FLOOR_T};
use vault_core::crypto::KdfCost;
use vault_core::envelope::Envelope;
use vault_core::key::RandomSource;
use vault_core::model::{
    CardFields, EntryFilter, EntryInput, EntryKind, EntrySort, SecretField, TotpChange, TotpInput,
    VaultSettings,
};
use vault_core::throttle::UnlockThrottle;

use crate::{
    Clock, CoreStatus, Engine, EnvelopeCandidate, HostState, KdfChoice, Prepared, PreparedWrite,
    parse_otpauth,
};

const MASTER: &str = "KataSandiInduk!1";

#[derive(Default)]
struct TestRng {
    next: u8,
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
