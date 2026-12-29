use std::collections::HashSet;
use std::time::Duration;

use crate::constants::{
    KDF_CEIL_M_KIB, KDF_DEFAULT_M_KIB, KDF_DEFAULT_P, KDF_DEFAULT_T, KDF_FLOOR_M_KIB,
    KDF_FLOOR_T, KDF_MAX_T, KDF_TARGET_MAX_MS, KDF_TARGET_MIN_MS,
};
use crate::crypto::KdfCost;

const KDF_M_LADDER: [u32; 7] = [
    KDF_FLOOR_M_KIB,
    24_576,
    32_768,
    49_152,
    65_536,
    131_072,
    KDF_CEIL_M_KIB,
];
const MAX_CALIBRATION_STEPS: usize = 64;

pub fn calibrate_kdf(mut measure: impl FnMut(&KdfCost) -> Duration) -> KdfCost {
    let mut m_index = KDF_M_LADDER
        .iter()
        .position(|&m| m == KDF_DEFAULT_M_KIB)
        .unwrap_or(KDF_M_LADDER.len() - 2);
    let mut t_cost = KDF_DEFAULT_T;
    let mut visited: HashSet<(u32, u32)> = HashSet::new();
    let mut best_cost = KdfCost {
        m_cost_kib: KDF_M_LADDER[m_index],
        t_cost,
        p_cost: KDF_DEFAULT_P,
    };
    let mut best_distance = u128::MAX;
    let min_ms = u128::from(KDF_TARGET_MIN_MS);
    let max_ms = u128::from(KDF_TARGET_MAX_MS);

    for _ in 0..MAX_CALIBRATION_STEPS {
        let m_cost_kib = KDF_M_LADDER[m_index];
        let cost = KdfCost {
            m_cost_kib,
            t_cost,
            p_cost: KDF_DEFAULT_P,
        };
        let elapsed_ms = measure(&cost).as_millis();

        let distance = if elapsed_ms < min_ms {
            min_ms - elapsed_ms
        } else if elapsed_ms > max_ms {
            elapsed_ms - max_ms
        } else {
            return cost;
        };

        visited.insert((m_cost_kib, t_cost));
        // Jarak sama: biaya lebih kecil (m lalu t) diutamakan agar pilihan deterministik.
        let candidate_key = (distance, (m_cost_kib, t_cost));
        let best_key = (
            best_distance,
            (best_cost.m_cost_kib, best_cost.t_cost),
        );
        if candidate_key < best_key {
            best_distance = distance;
            best_cost = cost;
        }

        if elapsed_ms < min_ms {
            if m_index + 1 < KDF_M_LADDER.len() {
                m_index += 1;
            } else if t_cost < KDF_MAX_T {
                t_cost += 1;
            } else {
                return cost;
            }
        } else if m_index > 0 {
            m_index -= 1;
        } else if t_cost > KDF_FLOOR_T {
            t_cost -= 1;
        } else {
            return cost;
        }

        let next = (KDF_M_LADDER[m_index], t_cost);
        if visited.contains(&next) {
            return best_cost;
        }
    }

    best_cost
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::calibrate_kdf;
    use crate::constants::{
        KDF_CEIL_M_KIB, KDF_DEFAULT_M_KIB, KDF_DEFAULT_P, KDF_DEFAULT_T, KDF_FLOOR_M_KIB,
        KDF_FLOOR_T, KDF_MAX_T,
    };
    use crate::crypto::KdfCost;

    fn cost(m_cost_kib: u32, t_cost: u32) -> KdfCost {
        KdfCost {
            m_cost_kib,
            t_cost,
            p_cost: KDF_DEFAULT_P,
        }
    }

    fn measure_by(divisor: u64) -> impl FnMut(&KdfCost) -> Duration {
        move |c| Duration::from_millis((c.m_cost_kib as u64 * c.t_cost as u64) / divisor)
    }

    #[test]
    fn kalibrasi_mulai_dari_default_dan_menahan_bila_dalam_rentang() {
        let result = calibrate_kdf(measure_by(300));
        assert_eq!(result, cost(KDF_DEFAULT_M_KIB, KDF_DEFAULT_T));
    }

    #[test]
    fn kalibrasi_menaikkan_m_kemudian_t_saat_terlalu_cepat() {
        assert_eq!(calibrate_kdf(measure_by(1000)), cost(KDF_CEIL_M_KIB, KDF_DEFAULT_T));
        assert_eq!(calibrate_kdf(measure_by(5000)), cost(KDF_CEIL_M_KIB, KDF_MAX_T));
    }

    #[test]
    fn kalibrasi_menurunkan_m_kemudian_t_saat_terlalu_lambat() {
        assert_eq!(calibrate_kdf(measure_by(60)), cost(KDF_FLOOR_M_KIB, KDF_DEFAULT_T));
        assert_eq!(calibrate_kdf(measure_by(5)), cost(KDF_FLOOR_M_KIB, KDF_FLOOR_T));
    }

    #[test]
    fn kalibrasi_berhenti_di_plafon_dan_lantai() {
        assert_eq!(
            calibrate_kdf(|_| Duration::from_millis(0)),
            cost(KDF_CEIL_M_KIB, KDF_MAX_T)
        );
        assert_eq!(
            calibrate_kdf(|_| Duration::from_secs(10)),
            cost(KDF_FLOOR_M_KIB, KDF_FLOOR_T)
        );
    }

    #[test]
    fn kalibrasi_mengukur_default_lebih_dulu_dan_p_selalu_satu() {
        let mut first = None;
        let mut seen = Vec::new();
        let result = calibrate_kdf(|c| {
            if first.is_none() {
                first = Some(*c);
            }
            seen.push(c.p_cost);
            Duration::from_millis(700)
        });
        assert_eq!(first, Some(cost(KDF_DEFAULT_M_KIB, KDF_DEFAULT_T)));
        assert_eq!(result, cost(KDF_DEFAULT_M_KIB, KDF_DEFAULT_T));
        assert!(seen.iter().all(|&p| p == 1));
    }

    #[test]
    fn kalibrasi_non_monotonik_berhenti_dan_memilih_biaya_terdekat() {
        let mut calls = 0;
        let result = calibrate_kdf(|c| {
            calls += 1;
            if c.m_cost_kib <= 65_536 {
                Duration::from_millis(450)
            } else {
                Duration::from_millis(2000)
            }
        });
        assert_eq!(result, cost(65_536, 3));
        assert_eq!(calls, 2);
    }

    #[test]
    fn kalibrasi_non_monotonik_jarak_sama_memilih_biaya_lebih_kecil_dan_selalu_berhenti() {
        let mut calls = 0;
        let result = calibrate_kdf(|c| {
            calls += 1;
            if c.m_cost_kib <= 65_536 {
                Duration::from_millis(400)
            } else {
                Duration::from_millis(1100)
            }
        });
        assert_eq!(result, cost(65_536, 3));
        assert_eq!(calls, 2);
    }
}
