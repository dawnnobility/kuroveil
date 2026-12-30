use std::fs;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use vault_core::throttle::UnlockThrottle;

use crate::storage::write_synced;

const THROTTLE_FILE: &str = "throttle.json";
const THROTTLE_TMP: &str = "throttle.tmp";
const THROTTLE_VERSION: u32 = 1;

// Aplikasi dan layanan isi otomatis berbagi berkas jeda di proses yang sama.
static THROTTLE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize)]
struct ThrottleRecord {
    version: u32,
    throttle: UnlockThrottle,
}

/// Menjalankan perubahan status jeda secara berurutan dan menyimpannya bila berubah.
pub fn with_unlock_throttle<T>(dir: &Path, action: impl FnOnce(&mut UnlockThrottle) -> T) -> T {
    let _guard = lock();
    let mut throttle = read_throttle(dir);
    let before = throttle.clone();
    let result = action(&mut throttle);
    if throttle != before {
        persist(dir, &throttle);
    }
    result
}

fn lock() -> MutexGuard<'static, ()> {
    THROTTLE_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

fn read_throttle(dir: &Path) -> UnlockThrottle {
    let Ok(raw) = fs::read_to_string(dir.join(THROTTLE_FILE)) else {
        return UnlockThrottle::default();
    };
    let Ok(record) = serde_json::from_str::<ThrottleRecord>(&raw) else {
        return UnlockThrottle::default();
    };
    if record.version != THROTTLE_VERSION {
        return UnlockThrottle::default();
    }
    record.throttle
}

fn persist(dir: &Path, throttle: &UnlockThrottle) {
    let path = dir.join(THROTTLE_FILE);
    if *throttle == UnlockThrottle::default() {
        let _ = fs::remove_file(path);
        return;
    }
    let Ok(json) = serde_json::to_string(&ThrottleRecord {
        version: THROTTLE_VERSION,
        throttle: throttle.clone(),
    }) else {
        return;
    };
    let tmp = dir.join(THROTTLE_TMP);
    if write_synced(&tmp, json.as_bytes()).is_err() {
        return;
    }
    if fs::rename(&tmp, &path).is_err() {
        let _ = fs::remove_file(&tmp);
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::{Arc, Barrier};
    use std::thread;

    use serde_json::json;
    use tempfile::tempdir;

    use super::{THROTTLE_FILE, with_unlock_throttle};

    #[test]
    fn status_jeda_tersimpan_antar_pemanggilan() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();

        let remaining_awal = with_unlock_throttle(dir, |throttle| throttle.remaining_seconds(0));
        assert_eq!(remaining_awal, None);
        assert!(!dir.join(THROTTLE_FILE).exists());

        with_unlock_throttle(dir, |throttle| {
            for _ in 0..3 {
                throttle.register_failure(0);
            }
        });

        let raw = fs::read_to_string(dir.join(THROTTLE_FILE)).unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&raw).unwrap(),
            json!({
                "version": 1,
                "throttle": {
                    "failedAttempts": 3,
                    "throttleUntilMs": 2_000,
                },
            })
        );
        assert_eq!(
            with_unlock_throttle(dir, |throttle| throttle.remaining_seconds(0)),
            Some(2)
        );
        assert_eq!(
            with_unlock_throttle(dir, |throttle| throttle.remaining_seconds(2_000)),
            None
        );
    }

    #[test]
    fn reset_menghapus_berkas_dan_berkas_rusak_diabaikan() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path();

        with_unlock_throttle(dir, |throttle| {
            for _ in 0..3 {
                throttle.register_failure(0);
            }
        });
        assert!(dir.join(THROTTLE_FILE).exists());
        with_unlock_throttle(dir, |throttle| throttle.reset());
        assert!(!dir.join(THROTTLE_FILE).exists());

        fs::write(dir.join(THROTTLE_FILE), "bukan json").unwrap();
        assert_eq!(
            with_unlock_throttle(dir, |throttle| throttle.remaining_seconds(0)),
            None
        );
        with_unlock_throttle(dir, |throttle| {
            for _ in 0..3 {
                throttle.register_failure(1_000);
            }
        });
        assert_eq!(
            with_unlock_throttle(dir, |throttle| throttle.remaining_seconds(1_000)),
            Some(2)
        );

        fs::write(
            dir.join(THROTTLE_FILE),
            r#"{"version":2,"throttle":{"failedAttempts":9,"throttleUntilMs":9999999999999}}"#,
        )
        .unwrap();
        assert_eq!(
            with_unlock_throttle(dir, |throttle| throttle.remaining_seconds(0)),
            None
        );
    }

    #[test]
    fn kegagalan_bersamaan_terhitung_berurutan() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path().to_path_buf();
        let barrier = Arc::new(Barrier::new(3));

        thread::scope(|scope| {
            for _ in 0..3 {
                let dir = dir.clone();
                let barrier = Arc::clone(&barrier);
                scope.spawn(move || {
                    barrier.wait();
                    with_unlock_throttle(&dir, |throttle| throttle.register_failure(1_000));
                });
            }
        });

        assert_eq!(
            with_unlock_throttle(&dir, |throttle| throttle.remaining_seconds(1_000)),
            Some(2)
        );
    }
}
