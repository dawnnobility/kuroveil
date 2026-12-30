use std::sync::OnceLock;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

pub use vault_engine::Clock;

pub struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> u64 {
        let Ok(elapsed) = SystemTime::now().duration_since(UNIX_EPOCH) else {
            return 0;
        };
        u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
    }

    fn monotonic_ms(&self) -> u64 {
        static START: OnceLock<Instant> = OnceLock::new();
        let elapsed = START.get_or_init(Instant::now).elapsed();
        u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
    }
}

#[cfg(test)]
mod tests {
    use super::{Clock, SystemClock};

    #[test]
    fn system_clock_mengembalikan_milidetik_sejak_epoch() {
        let clock = SystemClock;
        assert!(clock.now_ms() > 0);

        let dynamic: &dyn Clock = &clock;
        assert!(dynamic.now_ms() > 0);
        let first = dynamic.monotonic_ms();
        let second = dynamic.monotonic_ms();
        assert!(second >= first);
    }
}
