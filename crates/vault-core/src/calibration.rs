use std::time::Duration;

use crate::constants::{
    KDF_CEIL_M_KIB, KDF_DEFAULT_M_KIB, KDF_DEFAULT_P, KDF_DEFAULT_T, KDF_FLOOR_M_KIB,
    KDF_FLOOR_T, KDF_MAX_T, KDF_TARGET_MAX_MS, KDF_TARGET_MIN_MS,
};
use crate::crypto::KdfCost;

pub fn calibrate_kdf(mut measure: impl FnMut(&KdfCost) -> Duration) -> KdfCost {
    let mut m_cost_kib = KDF_DEFAULT_M_KIB;
    let mut t_cost = KDF_DEFAULT_T;

    loop {
        let cost = KdfCost {
            m_cost_kib,
            t_cost,
            p_cost: KDF_DEFAULT_P,
        };
        let elapsed = measure(&cost);

        if elapsed < Duration::from_millis(KDF_TARGET_MIN_MS) {
            if m_cost_kib < KDF_CEIL_M_KIB {
                m_cost_kib = match m_cost_kib {
                    65_536 => 131_072,
                    131_072 => KDF_CEIL_M_KIB,
                    _ => KDF_CEIL_M_KIB,
                };
            } else if t_cost < KDF_MAX_T {
                t_cost += 1;
            } else {
                return cost;
            }
        } else if elapsed > Duration::from_millis(KDF_TARGET_MAX_MS) {
            if m_cost_kib > KDF_FLOOR_M_KIB {
                m_cost_kib = match m_cost_kib {
                    65_536 => 49_152,
                    49_152 => 32_768,
                    32_768 => 24_576,
                    _ => KDF_FLOOR_M_KIB,
                };
            } else if t_cost > KDF_FLOOR_T {
                t_cost -= 1;
            } else {
                return cost;
            }
        } else {
            return cost;
        }
    }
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
}
