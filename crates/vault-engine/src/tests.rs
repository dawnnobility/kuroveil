use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use vault_core::VaultError;
use vault_core::constants::{BACKGROUND_GRACE_MS, IDLE_LOCK_MS, KDF_FLOOR_M_KIB, KDF_FLOOR_T};
use vault_core::crypto::KdfCost;
use vault_core::envelope::Envelope;
use vault_core::key::RandomSource;
use vault_core::throttle::UnlockThrottle;

use crate::{Clock, CoreStatus, Engine, EnvelopeCandidate, HostState, KdfChoice, Prepared};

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
    // Bagian tanpa sewa: lock() tidak meminta pembersihan klip. Bagian dengan sewa
    // aktif (setelah confirm_clipboard_write) ditambahkan pada Task 2.
    let clock = Arc::new(TestClock::new(1_000));
    let mut engine = test_engine(clock);
    let mut throttle = UnlockThrottle::new();
    let envelope_json = buat_dan_commit(&mut engine, &mut throttle);
    let env = Envelope::from_json(&envelope_json).unwrap();
    let candidates = [EnvelopeCandidate { envelope: env, from_backup: false }];
    let mut host = HostState { has_vault: true, candidates: &candidates, throttle: &mut throttle };
    engine.unlock(MASTER, &mut host).unwrap();
    engine.lock().unwrap();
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
