use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::constants::SCHEMA_VERSION;
use crate::model::Vault;

/// Menyusun teks JSON kanonik: kunci objek terurut dan tanpa spasi.
pub(crate) fn canonical_json(value: &Value) -> String {
    let mut out = String::new();
    write_canonical(&mut out, value);
    out
}

fn write_canonical(out: &mut String, value: &Value) {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_unstable();
            out.push('{');
            for (index, key) in keys.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                if let Ok(encoded) = serde_json::to_string(key) {
                    out.push_str(&encoded);
                }
                out.push(':');
                write_canonical(out, &map[*key]);
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_canonical(out, item);
            }
            out.push(']');
        }
        other => {
            if let Ok(encoded) = serde_json::to_string(other) {
                out.push_str(&encoded);
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeOutcome {
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
}

/// Menggabungkan entri cadangan ke brankas saat ini berdasarkan `id` dan `updated_at`.
pub fn merge_vaults(current: &Vault, backup: &Vault) -> (Vault, MergeOutcome) {
    let mut merged = current.clone();
    merged.schema = SCHEMA_VERSION;
    let mut outcome = MergeOutcome {
        added: 0,
        updated: 0,
        unchanged: 0,
    };
    for backup_entry in &backup.entries {
        let position = merged
            .entries
            .iter()
            .position(|entry| entry.id == backup_entry.id);
        match position {
            Some(index) => {
                let current_time = merged.entries[index].updated_at.unwrap_or(0);
                let backup_time = backup_entry.updated_at.unwrap_or(0);
                if backup_time > current_time {
                    merged.entries[index] = backup_entry.clone();
                    outcome.updated += 1;
                } else {
                    outcome.unchanged += 1;
                }
            }
            None => {
                merged.entries.push(backup_entry.clone());
                outcome.added += 1;
            }
        }
    }
    (merged, outcome)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{MergeOutcome, merge_vaults};
    use crate::constants::SCHEMA_VERSION;
    use crate::model::{
        CardFields, Entry, EntryKind, PasswordHistoryItem, Vault, VaultSettings,
    };

    fn entry(id: &str, kind: EntryKind, updated_at: Option<u64>, marker: &str) -> Entry {
        Entry {
            id: id.to_string(),
            kind,
            title: format!("{marker} {id}"),
            username: if kind == EntryKind::Login {
                format!("user-{id}")
            } else {
                String::new()
            },
            password: if kind == EntryKind::Login {
                format!("sandi-{marker}-{id}")
            } else {
                String::new()
            },
            notes: if kind == EntryKind::Note {
                format!("catatan {marker} {id}")
            } else if marker == "baru" {
                format!("catatan {id}")
            } else {
                String::new()
            },
            url: if kind == EntryKind::Login {
                format!("https://{id}.contoh.id")
            } else {
                String::new()
            },
            favorite: marker == "baru",
            created_at: Some(10),
            updated_at,
            password_changed_at: if kind == EntryKind::Login {
                Some(10)
            } else {
                None
            },
            totp: None,
            tags: vec![format!("tag-{marker}")],
            card: if kind == EntryKind::Card {
                Some(CardFields {
                    holder: format!("pemegang {marker} {id}"),
                    number: "1234567890123456".to_string(),
                    expiry: "12/30".to_string(),
                    security_code: "123".to_string(),
                })
            } else {
                None
            },
            password_history: if kind == EntryKind::Login && marker == "baru" {
                vec![PasswordHistoryItem {
                    password: format!("lama-{id}"),
                    replaced_at: 5,
                }]
            } else {
                Vec::new()
            },
        }
    }

    fn vault(schema: u32, entries: Vec<Entry>, settings: VaultSettings) -> Vault {
        Vault {
            schema,
            entries,
            settings,
            tombstones: Vec::new(),
            sync: None,
        }
    }

    fn settings(idle_lock_ms: u64, background_grace_ms: u64) -> VaultSettings {
        VaultSettings {
            idle_lock_ms,
            background_grace_ms,
        }
    }

    fn ids(vault: &Vault) -> Vec<&str> {
        vault.entries.iter().map(|e| e.id.as_str()).collect()
    }

    #[test]
    fn backup_hanya_ditambahkan_di_akhir_dan_pengaturan_current_dipertahankan() {
        let current_settings = settings(30_000, 15_000);
        let backup_settings = settings(900_000, 300_000);
        let current = vault(
            2,
            vec![
                entry("a", EntryKind::Login, Some(1), "lama"),
                entry("b", EntryKind::Card, Some(2), "lama"),
            ],
            current_settings,
        );
        let backup = vault(
            3,
            vec![
                entry("c", EntryKind::Note, Some(3), "baru"),
                entry("d", EntryKind::Login, Some(4), "baru"),
            ],
            backup_settings,
        );
        let current_before = current.clone();
        let backup_before = backup.clone();

        let (merged, outcome) = merge_vaults(&current, &backup);
        assert_eq!(merged.schema, SCHEMA_VERSION);
        assert_eq!(ids(&merged), vec!["a", "b", "c", "d"]);
        assert_eq!(merged.settings, current_settings);
        assert_eq!(merged.entries[0], current.entries[0]);
        assert_eq!(merged.entries[1], current.entries[1]);
        assert_eq!(merged.entries[2], backup.entries[0]);
        assert_eq!(merged.entries[3], backup.entries[1]);
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 2,
                updated: 0,
                unchanged: 0
            }
        );
        assert_eq!(current, current_before);
        assert_eq!(backup, backup_before);
    }

    #[test]
    fn backup_kosong_mengembalikan_current_dengan_skema_terbaru() {
        let current = vault(
            2,
            vec![entry("a", EntryKind::Login, Some(1), "lama")],
            settings(60_000, 30_000),
        );
        let backup = vault(1, vec![], settings(900_000, 300_000));
        let (merged, outcome) = merge_vaults(&current, &backup);
        let mut expected = current.clone();
        expected.schema = SCHEMA_VERSION;
        assert_eq!(merged, expected);
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 0,
                updated: 0,
                unchanged: 0
            }
        );
    }

    #[test]
    fn id_sama_backup_lebih_baru_mengganti_di_posisi_current() {
        let current = vault(
            3,
            vec![
                entry("a", EntryKind::Login, Some(100), "lama"),
                entry("b", EntryKind::Login, Some(200), "lama"),
            ],
            VaultSettings::default(),
        );
        let backup = vault(
            3,
            vec![
                entry("b", EntryKind::Login, Some(150), "baru"),
                entry("a", EntryKind::Login, Some(300), "baru"),
            ],
            VaultSettings::default(),
        );
        let (merged, outcome) = merge_vaults(&current, &backup);
        assert_eq!(ids(&merged), vec!["a", "b"]);
        assert_eq!(merged.entries[0], backup.entries[1]);
        assert_eq!(merged.entries[1], current.entries[1]);
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 0,
                updated: 1,
                unchanged: 1
            }
        );
    }

    #[test]
    fn tie_lebih_lama_dan_none_tidak_menimpa_current() {
        let cases: [(Option<u64>, Option<u64>, bool); 11] = [
            (Some(100), Some(99), false),
            (Some(100), Some(100), false),
            (Some(100), None, false),
            (None, None, false),
            (Some(0), None, false),
            (None, Some(0), false),
            (Some(0), Some(0), false),
            (Some(1), Some(0), false),
            (None, Some(1), true),
            (Some(0), Some(1), true),
            (Some(100), Some(101), true),
        ];
        for (current_ts, backup_ts, backup_wins) in cases {
            let current_entries = vec![entry("x", EntryKind::Login, current_ts, "lama")];
            let backup_entries = vec![entry("x", EntryKind::Login, backup_ts, "baru")];
            let current = vault(3, current_entries.clone(), VaultSettings::default());
            let backup = vault(3, backup_entries.clone(), VaultSettings::default());
            let (merged, outcome) = merge_vaults(&current, &backup);
            let expected_outcome = if backup_wins {
                MergeOutcome {
                    added: 0,
                    updated: 1,
                    unchanged: 0,
                }
            } else {
                MergeOutcome {
                    added: 0,
                    updated: 0,
                    unchanged: 1,
                }
            };
            assert_eq!(outcome, expected_outcome, "current {current_ts:?} backup {backup_ts:?}");
            let expected_entry = if backup_wins {
                backup_entries[0].clone()
            } else {
                current_entries[0].clone()
            };
            assert_eq!(merged.entries, vec![expected_entry]);
        }
    }

    #[test]
    fn semua_jenis_entri_digabung_dan_yang_current_tidak_ada_di_backup_tetap() {
        let current = vault(
            3,
            vec![
                entry("l1", EntryKind::Login, Some(10), "lama"),
                entry("c1", EntryKind::Card, Some(20), "lama"),
                entry("n1", EntryKind::Note, Some(30), "lama"),
            ],
            VaultSettings::default(),
        );
        let backup = vault(
            3,
            vec![
                entry("c1", EntryKind::Card, Some(40), "baru"),
                entry("l2", EntryKind::Login, Some(50), "baru"),
                entry("n1", EntryKind::Note, Some(20), "baru"),
                entry("c2", EntryKind::Card, Some(60), "baru"),
                entry("n2", EntryKind::Note, Some(70), "baru"),
            ],
            VaultSettings::default(),
        );
        let (merged, outcome) = merge_vaults(&current, &backup);
        assert_eq!(ids(&merged), vec!["l1", "c1", "n1", "l2", "c2", "n2"]);
        assert_eq!(merged.entries[0], current.entries[0]);
        assert_eq!(merged.entries[1], backup.entries[0]);
        assert_eq!(merged.entries[2], current.entries[2]);
        assert_eq!(merged.entries[3], backup.entries[1]);
        assert_eq!(merged.entries[4], backup.entries[3]);
        assert_eq!(merged.entries[5], backup.entries[4]);
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 3,
                updated: 1,
                unchanged: 1
            }
        );
    }

    #[test]
    fn urutan_current_dipertahankan_dan_tambahan_mengikuti_urutan_backup() {
        let current = vault(
            3,
            vec![
                entry("a", EntryKind::Login, Some(10), "lama"),
                entry("b", EntryKind::Login, None, "lama"),
                entry("c", EntryKind::Login, Some(20), "lama"),
            ],
            VaultSettings::default(),
        );
        let backup = vault(
            3,
            vec![
                entry("d", EntryKind::Login, Some(1), "baru"),
                entry("c", EntryKind::Login, Some(99), "baru"),
                entry("e", EntryKind::Login, Some(2), "baru"),
                entry("a", EntryKind::Login, None, "baru"),
                entry("f", EntryKind::Login, Some(3), "baru"),
                entry("b", EntryKind::Login, Some(0), "baru"),
            ],
            VaultSettings::default(),
        );
        let (merged, outcome) = merge_vaults(&current, &backup);
        assert_eq!(ids(&merged), vec!["a", "b", "c", "d", "e", "f"]);
        assert_eq!(merged.entries[0].title, "lama a");
        assert_eq!(merged.entries[1].title, "lama b");
        assert_eq!(merged.entries[2].title, "baru c");
        assert_eq!(merged.entries[3].title, "baru d");
        assert_eq!(merged.entries[4].title, "baru e");
        assert_eq!(merged.entries[5].title, "baru f");
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 3,
                updated: 1,
                unchanged: 2
            }
        );
    }

    #[test]
    fn outcome_serde_camel_case_dan_salinan() {
        let outcome = MergeOutcome {
            added: 1,
            updated: 2,
            unchanged: 3,
        };
        let value = serde_json::to_value(outcome).unwrap();
        assert_eq!(
            value,
            json!({"added": 1, "updated": 2, "unchanged": 3})
        );
        let back: MergeOutcome = serde_json::from_value(value).unwrap();
        assert_eq!(back, outcome);
        let copied = outcome;
        let cloned = outcome.clone();
        assert_eq!(copied, cloned);
        assert!(format!("{outcome:?}").contains("added"));
    }
}
