use serde::{Deserialize, Serialize};

use crate::constants::{MS_PER_DAY, STALE_PASSWORD_DAYS};
use crate::model::{Entry, EntryFilter, EntryKind, EntrySort, Vault};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthIssue {
    pub id: String,
    pub title: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthReport {
    pub total: usize,
    pub weak: Vec<HealthIssue>,
    pub reused: Vec<HealthIssue>,
    pub stale: Vec<HealthIssue>,
    pub no2fa: Vec<HealthIssue>,
}

/// Perkiraan entropi kasar, sama dengan hitungan di ui (passwordStrength.ts).
fn strength_bits(password: &str) -> f64 {
    let mut pool = 0u32;
    let mut lowercase = false;
    let mut uppercase = false;
    let mut digit = false;
    let mut symbol = false;
    let mut non_ascii = false;
    let mut unique = std::collections::HashSet::new();
    for ch in password.chars() {
        unique.insert(ch);
        if ch.is_lowercase() {
            lowercase = true;
        }
        if ch.is_uppercase() {
            uppercase = true;
        }
        if ch.is_numeric() {
            digit = true;
        }
        if !ch.is_alphanumeric() && !ch.is_whitespace() {
            symbol = true;
        }
        if !ch.is_ascii() {
            non_ascii = true;
        }
    }
    if lowercase {
        pool += 26;
    }
    if uppercase {
        pool += 26;
    }
    if digit {
        pool += 10;
    }
    if symbol {
        pool += 33;
    }
    if non_ascii {
        pool += 32;
    }
    if pool == 0 {
        pool = 26;
    }
    let bits = password.chars().count() as f64 * f64::from(pool).log2();
    if unique.len() <= 2 {
        bits.min(20.0)
    } else {
        bits
    }
}

fn issue(entry: &Entry) -> HealthIssue {
    HealthIssue {
        id: entry.id.clone(),
        title: entry.title.clone(),
    }
}

pub fn analyze(vault: &Vault, now_ms: u64) -> HealthReport {
    let mut weak = Vec::new();
    let mut stale = Vec::new();
    let mut reused = Vec::new();
    let stale_after = STALE_PASSWORD_DAYS.saturating_mul(MS_PER_DAY);

    let mut groups: Vec<(&str, Vec<&Entry>)> = Vec::new();
    for entry in &vault.entries {
        if entry.kind != EntryKind::Login {
            continue;
        }
        if strength_bits(&entry.password) < 40.0 {
            weak.push(issue(entry));
        }
        if let Some(changed_at) = entry.password_changed_at {
            if now_ms.saturating_sub(changed_at) > stale_after {
                stale.push(issue(entry));
            }
        }
        match groups.iter_mut().find(|(password, _)| *password == entry.password) {
            Some((_, members)) => members.push(entry),
            None => groups.push((entry.password.as_str(), vec![entry])),
        }
    }
    for (_, members) in groups {
        if members.len() > 1 {
            reused.extend(members.into_iter().map(issue));
        }
    }

    let no2fa: Vec<HealthIssue> = vault
        .sorted_meta_by(&EntryFilter::All, EntrySort::TitleAsc)
        .into_iter()
        .filter(|meta| meta.kind == EntryKind::Login && !meta.has_totp)
        .map(|meta| HealthIssue {
            id: meta.id,
            title: meta.title,
        })
        .collect();

    HealthReport {
        total: vault.entries.len(),
        weak,
        reused,
        stale,
        no2fa,
    }
}

#[cfg(test)]
mod tests {
    use super::{HealthIssue, analyze};
    use crate::constants::{MS_PER_DAY, SCHEMA_VERSION, STALE_PASSWORD_DAYS};
    use crate::model::{Entry, Vault};

    fn entry(id: &str, password: &str, password_changed_at: Option<u64>) -> Entry {
        Entry {
            id: id.to_string(),
            kind: Default::default(),
            title: format!("Judul {id}"),
            username: String::new(),
            password: password.to_string(),
            notes: String::new(),
            url: String::new(),
            favorite: false,
            created_at: None,
            updated_at: None,
            password_changed_at,
            totp: None,
            tags: Vec::new(),
            card: None,
            password_history: Vec::new(),
        }
    }

    fn vault(entries: Vec<Entry>) -> Vault {
        Vault {
            schema: SCHEMA_VERSION,
            entries,
            settings: Default::default(),
            tombstones: Vec::new(),
            sync: None,
        }
    }

    #[test]
    fn vault_kosong_menghasilkan_laporan_kosong() {
        let report = analyze(&Vault::empty(), 0);
        assert_eq!(report.total, 0);
        assert!(report.weak.is_empty());
        assert!(report.reused.is_empty());
        assert!(report.stale.is_empty());
    }

    #[test]
    fn sandi_lemah_dan_kuat_dipisahkan() {
        let v = vault(vec![
            entry("lemah", "abc123", Some(0)),
            entry("ulang", "aaaaaaaaaaaa", Some(0)),
            entry("kuat", "Kuda!Lari#Cepat99", Some(0)),
        ]);
        let report = analyze(&v, 0);
        assert_eq!(
            report.weak,
            vec![
                HealthIssue {
                    id: "lemah".to_string(),
                    title: "Judul lemah".to_string()
                },
                HealthIssue {
                    id: "ulang".to_string(),
                    title: "Judul ulang".to_string()
                }
            ]
        );
    }

    #[test]
    fn sandi_dipakai_ulang_ditandai_semua_anggotanya() {
        let v = vault(vec![
            entry("a", "Sandi-Bersama!2026", Some(1)),
            entry("b", "Sandi-Bersama!2026", Some(1)),
            entry("c", "Sandi-Lain#2026", Some(1)),
        ]);
        let report = analyze(&v, 10);
        let ids: Vec<&str> = report.reused.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids, ["a", "b"]);
        assert!(report.weak.is_empty());
    }

    #[test]
    fn sandi_basi_hanya_untuk_yang_punya_catatan_waktu() {
        let old = STALE_PASSWORD_DAYS * MS_PER_DAY + 1;
        let v = vault(vec![
            entry("basi", "Kuda!Lari#Cepat99", Some(0)),
            entry("baru", "Kuda!Lari#Cepat99", Some(old - 100)),
            entry("tanpa", "Kuda!Lari#Cepat99", None),
        ]);
        let report = analyze(&v, old);
        let ids: Vec<&str> = report.stale.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids, ["basi"]);
        assert_eq!(report.reused.len(), 3);
        assert_eq!(report.total, 3);
    }

    fn entry_of_kind(
        id: &str,
        title: &str,
        kind: crate::model::EntryKind,
        password: &str,
        with_totp: bool,
        password_changed_at: Option<u64>,
    ) -> Entry {
        let mut entry = entry(id, password, password_changed_at);
        entry.title = title.to_string();
        entry.kind = kind;
        if with_totp {
            entry.totp = Some(crate::model::TotpConfig {
                secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ".to_string(),
                algorithm: "SHA1".to_string(),
                digits: 6,
                period: 30,
            });
        }
        if kind == crate::model::EntryKind::Card {
            entry.card = Some(crate::model::CardFields {
                holder: "Budi".to_string(),
                number: "4111111111111111".to_string(),
                expiry: "01/30".to_string(),
                security_code: "123".to_string(),
            });
        }
        if kind == crate::model::EntryKind::Note {
            entry.notes = "isi catatan".to_string();
        }
        entry
    }

    #[test]
    fn hanya_login_yang_dihitung_di_kategori_dan_no2fa() {
        use crate::model::EntryKind;

        let v = vault(vec![
            entry_of_kind("lemah", "Login Lemah", EntryKind::Login, "abc123", false, Some(0)),
            entry_of_kind("kartu", "Kartu", EntryKind::Card, "", false, Some(0)),
            entry_of_kind("catatan", "Catatan", EntryKind::Note, "", false, Some(0)),
            entry_of_kind(
                "kuat",
                "Login Kuat",
                EntryKind::Login,
                "Kuda!Lari#Cepat99",
                true,
                None,
            ),
        ]);
        let now = STALE_PASSWORD_DAYS * MS_PER_DAY + 1;
        let report = analyze(&v, now);
        assert_eq!(report.total, 4);
        let weak: Vec<&str> = report.weak.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(weak, ["lemah"]);
        let stale: Vec<&str> = report.stale.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(stale, ["lemah"]);
        assert!(report.reused.is_empty());
        let no2fa: Vec<&str> = report.no2fa.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(no2fa, ["lemah"]);
        let serialized = serde_json::to_value(&report).unwrap();
        assert_eq!(serialized["no2fa"][0]["id"], "lemah");
    }

    #[test]
    fn reused_tidak_mengelompokkan_sandi_kosong_kartu_dan_catatan() {
        use crate::model::EntryKind;

        let v = vault(vec![
            entry_of_kind("k1", "Kartu Satu", EntryKind::Card, "", false, None),
            entry_of_kind("k2", "Kartu Dua", EntryKind::Card, "", false, None),
            entry_of_kind("n1", "Catatan Satu", EntryKind::Note, "", false, None),
            entry_of_kind("l1", "Login", EntryKind::Login, "Sandi-Unik!2026", false, None),
        ]);
        let report = analyze(&v, 0);
        assert!(report.reused.is_empty());
        assert!(report.weak.is_empty());
        let no2fa: Vec<&str> = report.no2fa.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(no2fa, ["l1"]);
    }

    #[test]
    fn no2fa_diurutkan_seperti_sorted_meta_favorit_dulu_lalu_judul() {
        use crate::model::EntryKind;

        let mut favorite = entry_of_kind("f", "zeta", EntryKind::Login, "Sandi-Kuat!2026", false, None);
        favorite.favorite = true;
        let v = vault(vec![
            entry_of_kind("b", "beta", EntryKind::Login, "Sandi-Kuat!2026", false, None),
            entry_of_kind("t", "Alpha", EntryKind::Login, "Sandi-Kuat!2026", true, None),
            favorite,
            entry_of_kind("a", "alpha", EntryKind::Login, "Sandi-Kuat!2026", false, None),
        ]);
        let report = analyze(&v, 0);
        let ids: Vec<&str> = report.no2fa.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids, ["f", "a", "b"]);
    }
}
