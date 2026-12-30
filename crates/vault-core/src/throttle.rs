use crate::constants::{THROTTLE_FREE_ATTEMPTS, THROTTLE_MAX_DELAY_MS};

#[derive(Debug, Default)]
pub struct UnlockThrottle {
    failed_attempts: u32,
    throttle_until_ms: u64,
}

impl UnlockThrottle {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn remaining_seconds(&self, now_ms: u64) -> Option<u64> {
        if now_ms < self.throttle_until_ms {
            let remaining_ms = self.throttle_until_ms - now_ms;
            Some(remaining_ms.div_ceil(1000).max(1))
        } else {
            None
        }
    }

    pub fn register_failure(&mut self, now_ms: u64) {
        self.failed_attempts = self.failed_attempts.saturating_add(1);
        if self.failed_attempts >= THROTTLE_FREE_ATTEMPTS {
            let exponent = (self.failed_attempts - THROTTLE_FREE_ATTEMPTS).min(5);
            let delay_ms = (2000u64 << exponent).min(THROTTLE_MAX_DELAY_MS);
            self.throttle_until_ms = now_ms.saturating_add(delay_ms);
        }
    }

    pub fn reset(&mut self) {
        self.failed_attempts = 0;
        self.throttle_until_ms = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::UnlockThrottle;

    #[test]
    fn jeda_mengikuti_jumlah_gagal_dan_berhenti_di_batas_maksimum() {
        let mut throttle = UnlockThrottle::new();
        for _ in 0..2 {
            throttle.register_failure(0);
            assert_eq!(throttle.remaining_seconds(0), None);
        }
        let mut now = 0u64;
        for delay in [2_000u64, 4_000, 8_000, 16_000, 30_000, 30_000] {
            throttle.register_failure(now);
            assert_eq!(throttle.remaining_seconds(now), Some(delay / 1_000));
            assert_eq!(throttle.remaining_seconds(now + delay - 1), Some(1));
            assert_eq!(throttle.remaining_seconds(now + delay), None);
            now += delay;
        }
        throttle.reset();
        throttle.register_failure(now);
        assert_eq!(throttle.remaining_seconds(now), None);
    }
}
