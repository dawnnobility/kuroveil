use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::constants::SCHEMA_VERSION;
use crate::model::{Entry, Tombstone, Vault};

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

/// Teks JSON kanonik untuk satu entri.
pub(crate) fn canonical_entry(entry: &Entry) -> String {
    serde_json::to_value(entry)
        .map(|value| canonical_json(&value))
        .unwrap_or_default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeOutcome {
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub removed: usize,
}

/// Menggabungkan dua brankas secara komutatif, idempoten, dan deterministik.
pub fn merge_vaults(current: &Vault, incoming: &Vault) -> (Vault, MergeOutcome) {
    let mut winners: BTreeMap<String, (Entry, String)> = BTreeMap::new();
    let mut tombstones: BTreeMap<String, u64> = BTreeMap::new();

    for source in [current, incoming] {
        for entry in &source.entries {
            let canonical = canonical_entry(entry);
            let replace = match winners.get(&entry.id) {
                Some((existing, existing_canonical)) => {
                    (entry.updated_at.unwrap_or(0), canonical.as_str())
                        > (
                            existing.updated_at.unwrap_or(0),
                            existing_canonical.as_str(),
                        )
                }
                None => true,
            };
            if replace {
                winners.insert(entry.id.clone(), (entry.clone(), canonical));
            }
        }
        for tombstone in &source.tombstones {
            let deleted_at = tombstones.entry(tombstone.id.clone()).or_insert(0);
            if tombstone.deleted_at > *deleted_at {
                *deleted_at = tombstone.deleted_at;
            }
        }
    }

    let current_entries: BTreeMap<&str, String> = current
        .entries
        .iter()
        .map(|entry| (entry.id.as_str(), canonical_entry(entry)))
        .collect();

    let mut ids: BTreeSet<&str> = BTreeSet::new();
    ids.extend(winners.keys().map(String::as_str));
    ids.extend(tombstones.keys().map(String::as_str));

    let mut merged_entries = Vec::new();
    let mut merged_tombstones = Vec::new();
    let mut outcome = MergeOutcome {
        added: 0,
        updated: 0,
        unchanged: 0,
        removed: 0,
    };

    for id in ids {
        let winner = winners.get(id);
        let deleted_at = tombstones.get(id).copied();
        match (winner, deleted_at) {
            (Some((entry, _)), Some(deleted_at))
                if deleted_at >= entry.updated_at.unwrap_or(0) =>
            {
                merged_tombstones.push(Tombstone {
                    id: id.to_string(),
                    deleted_at,
                });
                if current_entries.contains_key(id) {
                    outcome.removed += 1;
                }
            }
            (Some((entry, canonical)), _) => {
                merged_entries.push(entry.clone());
                match current_entries.get(id) {
                    None => outcome.added += 1,
                    Some(current_canonical) if current_canonical == canonical => {
                        outcome.unchanged += 1;
                    }
                    Some(_) => outcome.updated += 1,
                }
            }
            (None, Some(deleted_at)) => {
                merged_tombstones.push(Tombstone {
                    id: id.to_string(),
                    deleted_at,
                });
                if current_entries.contains_key(id) {
                    outcome.removed += 1;
                }
            }
            (None, None) => {}
        }
    }

    let merged = Vault {
        schema: SCHEMA_VERSION,
        entries: merged_entries,
        settings: current.settings,
        tombstones: merged_tombstones,
        sync: current.sync.clone(),
    };
    (merged, outcome)
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use zeroize::Zeroizing;

    use super::{MergeOutcome, canonical_json, merge_vaults};
    use crate::constants::SCHEMA_VERSION;
    use crate::model::{
        CardFields, Entry, EntryKind, PasswordHistoryItem, SyncConfig, Tombstone, Vault,
        VaultSettings,
    };

    const ROOM: &str = "0123456789abcdef0123456789abcdef";
    const OTHER_ROOM: &str = "fedcba9876543210fedcba9876543210";
    const KEY: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    const OTHER_KEY: &str = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE";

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

    fn vault_lengkap(
        entries: Vec<Entry>,
        tombstones: Vec<Tombstone>,
        settings: VaultSettings,
        sync: Option<SyncConfig>,
    ) -> Vault {
        Vault {
            schema: SCHEMA_VERSION,
            entries,
            settings,
            tombstones,
            sync,
        }
    }

    fn tombstone(id: &str, deleted_at: u64) -> Tombstone {
        Tombstone {
            id: id.to_string(),
            deleted_at,
        }
    }

    fn sync_config(room_id: &str, key: &str) -> Option<SyncConfig> {
        Some(SyncConfig {
            room_id: room_id.to_string(),
            key: Zeroizing::new(key.to_string()),
            pending_key: None,
        })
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

    fn tombstone_ids(vault: &Vault) -> Vec<&str> {
        vault.tombstones.iter().map(|t| t.id.as_str()).collect()
    }

    fn canonical_vault(vault: &Vault) -> String {
        canonical_json(&serde_json::to_value(vault).unwrap())
    }

    #[test]
    fn backup_baru_ditambahkan_terurut_dan_pengaturan_current_dipertahankan() {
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
                unchanged: 2,
                removed: 0,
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
                unchanged: 1,
                removed: 0,
            }
        );
    }

    #[test]
    fn id_sama_backup_lebih_baru_mengganti_entri() {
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
                unchanged: 1,
                removed: 0,
            }
        );
    }

    #[test]
    fn updated_at_lebih_baru_menang_dan_none_dianggap_nol() {
        let cases: [(Option<u64>, Option<u64>, bool); 6] = [
            (Some(100), Some(99), false),
            (Some(100), None, false),
            (Some(1), Some(0), false),
            (None, Some(1), true),
            (Some(0), Some(1), true),
            (Some(100), Some(101), true),
        ];
        for (current_ts, backup_ts, backup_wins) in cases {
            let current_entries = vec![entry("x", EntryKind::Login, current_ts, "lama")];
            let backup_entries = vec![entry("x", EntryKind::Login, backup_ts, "baru")];
            let current = vault(4, current_entries.clone(), VaultSettings::default());
            let backup = vault(4, backup_entries.clone(), VaultSettings::default());
            let (merged, outcome) = merge_vaults(&current, &backup);
            let expected_outcome = if backup_wins {
                MergeOutcome {
                    added: 0,
                    updated: 1,
                    unchanged: 0,
                    removed: 0,
                }
            } else {
                MergeOutcome {
                    added: 0,
                    updated: 0,
                    unchanged: 1,
                    removed: 0,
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
    fn updated_at_seri_dimenangkan_secara_kanonik_tanpa_bergantung_urutan() {
        for updated_at in [Some(2_000), None] {
            let lama = entry("a", EntryKind::Login, updated_at, "lama");
            let baru = entry("a", EntryKind::Login, updated_at, "baru");
            let vault_lama =
                vault_lengkap(vec![lama.clone()], Vec::new(), VaultSettings::default(), None);
            let vault_baru =
                vault_lengkap(vec![baru.clone()], Vec::new(), VaultSettings::default(), None);

            let (merged_lama_baru, outcome_lama_baru) = merge_vaults(&vault_lama, &vault_baru);
            let (merged_baru_lama, outcome_baru_lama) = merge_vaults(&vault_baru, &vault_lama);

            assert_eq!(
                merged_lama_baru.entries,
                vec![baru.clone()],
                "updated_at {updated_at:?}"
            );
            assert_eq!(
                merged_baru_lama.entries,
                vec![baru.clone()],
                "updated_at {updated_at:?}"
            );
            assert_eq!(
                outcome_lama_baru,
                MergeOutcome {
                    added: 0,
                    updated: 1,
                    unchanged: 0,
                    removed: 0,
                }
            );
            assert_eq!(
                outcome_baru_lama,
                MergeOutcome {
                    added: 0,
                    updated: 0,
                    unchanged: 1,
                    removed: 0,
                }
            );
        }
    }

    #[test]
    fn settings_dan_sync_selalu_dari_lokal() {
        let local_settings = settings(30_000, 15_000);
        let remote_settings = settings(60_000, 30_000);
        let local_sync = sync_config(ROOM, KEY);
        let remote_sync = sync_config(OTHER_ROOM, OTHER_KEY);
        let current = vault_lengkap(
            vec![entry("a", EntryKind::Login, Some(1_000), "lama")],
            Vec::new(),
            local_settings,
            local_sync.clone(),
        );
        let incoming = vault_lengkap(
            vec![entry("a", EntryKind::Login, Some(2_000), "baru")],
            Vec::new(),
            remote_settings,
            remote_sync,
        );

        let (merged, _) = merge_vaults(&current, &incoming);
        assert_eq!(merged.settings, local_settings);
        assert_eq!(merged.sync, local_sync);

        let tanpa_sync = vault_lengkap(
            vec![entry("a", EntryKind::Login, Some(1_000), "lama")],
            Vec::new(),
            local_settings,
            None,
        );
        let (merged, _) = merge_vaults(&tanpa_sync, &incoming);
        assert_eq!(merged.settings, local_settings);
        assert_eq!(merged.sync, None);
    }

    #[test]
    fn tombstone_menang_bila_deleted_at_sama_atau_lebih_baru() {
        for deleted_at in [1_000u64, 1_500u64] {
            let current = vault_lengkap(
                vec![
                    entry("a", EntryKind::Login, Some(1_000), "lama"),
                    entry("b", EntryKind::Note, Some(500), "lama"),
                ],
                Vec::new(),
                VaultSettings::default(),
                None,
            );
            let incoming = vault_lengkap(
                vec![entry("b", EntryKind::Note, Some(500), "lama")],
                vec![tombstone("a", deleted_at)],
                VaultSettings::default(),
                None,
            );

            let (merged, outcome) = merge_vaults(&current, &incoming);
            assert_eq!(ids(&merged), vec!["b"], "deleted_at {deleted_at}");
            assert_eq!(merged.tombstones, vec![tombstone("a", deleted_at)]);
            assert_eq!(
                outcome,
                MergeOutcome {
                    added: 0,
                    updated: 0,
                    unchanged: 1,
                    removed: 1,
                }
            );
        }
    }

    #[test]
    fn entri_lebih_baru_dari_tombstone_menghidupkan_kembali_dan_membuang_tombstone() {
        let current = vault_lengkap(
            Vec::new(),
            vec![tombstone("a", 1_000)],
            VaultSettings::default(),
            None,
        );
        let revived = entry("a", EntryKind::Login, Some(1_001), "baru");
        let incoming = vault_lengkap(
            vec![revived.clone()],
            Vec::new(),
            VaultSettings::default(),
            None,
        );

        let (merged, outcome) = merge_vaults(&current, &incoming);
        assert_eq!(merged.entries, vec![revived]);
        assert!(merged.tombstones.is_empty());
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 1,
                updated: 0,
                unchanged: 0,
                removed: 0,
            }
        );
    }

    #[test]
    fn merge_idempoten_dan_komutatif_untuk_entri_dan_tombstone() {
        let a = vault_lengkap(
            vec![
                entry("a", EntryKind::Login, Some(2_000), "lama"),
                entry("b", EntryKind::Note, Some(1_500), "lama"),
                entry("c", EntryKind::Card, Some(3_000), "lama"),
            ],
            vec![tombstone("d", 2_500), tombstone("e", 4_000)],
            settings(30_000, 15_000),
            sync_config(ROOM, KEY),
        );
        let b = vault_lengkap(
            vec![
                entry("a", EntryKind::Login, Some(2_000), "baru"),
                entry("b", EntryKind::Note, Some(1_500), "lama"),
                entry("e", EntryKind::Login, Some(4_500), "baru"),
                entry("f", EntryKind::Card, Some(500), "baru"),
            ],
            vec![tombstone("c", 3_000), tombstone("d", 3_500)],
            settings(60_000, 30_000),
            sync_config(OTHER_ROOM, OTHER_KEY),
        );

        for x in [&a, &b] {
            let (merged, outcome) = merge_vaults(x, x);
            assert_eq!(canonical_vault(&merged), canonical_vault(x));
            assert_eq!(
                outcome,
                MergeOutcome {
                    added: 0,
                    updated: 0,
                    unchanged: x.entries.len(),
                    removed: 0,
                }
            );
        }

        let (ab, outcome_ab) = merge_vaults(&a, &b);
        let (ba, outcome_ba) = merge_vaults(&b, &a);
        assert_eq!(ab.entries, ba.entries);
        assert_eq!(ab.tombstones, ba.tombstones);
        assert_eq!(ab.settings, a.settings);
        assert_eq!(ab.sync, a.sync);
        assert_eq!(ba.settings, b.settings);
        assert_eq!(ba.sync, b.sync);
        assert_eq!(ids(&ab), vec!["a", "b", "e", "f"]);
        assert_eq!(ab.entry("a").unwrap().title, "baru a");
        assert_eq!(ab.entry("b").unwrap().title, "lama b");
        assert_eq!(ab.entry("e").unwrap().title, "baru e");
        assert_eq!(ab.tombstones, vec![tombstone("c", 3_000), tombstone("d", 3_500)]);
        assert_eq!(
            outcome_ab,
            MergeOutcome {
                added: 2,
                updated: 1,
                unchanged: 1,
                removed: 1,
            }
        );
        assert_eq!(
            outcome_ba,
            MergeOutcome {
                added: 0,
                updated: 0,
                unchanged: 4,
                removed: 0,
            }
        );
    }

    #[test]
    fn cadangan_lama_tanpa_tombstone_tetap_bisa_digabung() {
        let current = vault_lengkap(
            vec![entry("a", EntryKind::Login, Some(1_000), "lama")],
            vec![tombstone("b", 1_500)],
            VaultSettings::default(),
            None,
        );
        let old_backup = Vault {
            schema: 3,
            entries: vec![
                entry("a", EntryKind::Login, Some(2_000), "baru"),
                entry("c", EntryKind::Note, Some(500), "baru"),
            ],
            settings: settings(60_000, 30_000),
            tombstones: Vec::new(),
            sync: None,
        };
        let migrated = old_backup.migrate().unwrap();
        assert_eq!(migrated.schema, SCHEMA_VERSION);
        assert!(migrated.tombstones.is_empty());

        let (merged, outcome) = merge_vaults(&current, &migrated);
        assert_eq!(merged.schema, SCHEMA_VERSION);
        assert_eq!(ids(&merged), vec!["a", "c"]);
        assert_eq!(merged.entries[0].title, "baru a");
        assert_eq!(merged.tombstones, vec![tombstone("b", 1_500)]);
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 1,
                updated: 1,
                unchanged: 0,
                removed: 0,
            }
        );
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
        assert_eq!(ids(&merged), vec!["c1", "c2", "l1", "l2", "n1", "n2"]);
        assert_eq!(merged.entry("l1").unwrap(), &current.entries[0]);
        assert_eq!(merged.entry("c1").unwrap(), &backup.entries[0]);
        assert_eq!(merged.entry("n1").unwrap(), &current.entries[2]);
        assert_eq!(merged.entry("l2").unwrap(), &backup.entries[1]);
        assert_eq!(merged.entry("c2").unwrap(), &backup.entries[3]);
        assert_eq!(merged.entry("n2").unwrap(), &backup.entries[4]);
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 3,
                updated: 1,
                unchanged: 2,
                removed: 0,
            }
        );
    }

    #[test]
    fn hasil_merge_diurutkan_berdasarkan_id() {
        let current = vault_lengkap(
            vec![
                entry("d", EntryKind::Login, Some(10), "lama"),
                entry("b", EntryKind::Login, Some(20), "lama"),
            ],
            vec![tombstone("z", 5), tombstone("m", 5)],
            VaultSettings::default(),
            None,
        );
        let incoming = vault_lengkap(
            vec![
                entry("c", EntryKind::Login, Some(30), "baru"),
                entry("a", EntryKind::Login, Some(40), "baru"),
            ],
            vec![tombstone("y", 5), tombstone("n", 5)],
            VaultSettings::default(),
            None,
        );
        let (merged, outcome) = merge_vaults(&current, &incoming);
        assert_eq!(ids(&merged), vec!["a", "b", "c", "d"]);
        assert_eq!(tombstone_ids(&merged), vec!["m", "n", "y", "z"]);
        assert_eq!(
            outcome,
            MergeOutcome {
                added: 2,
                updated: 0,
                unchanged: 2,
                removed: 0,
            }
        );
    }

    #[test]
    fn outcome_serde_camel_case_dan_salinan() {
        let outcome = MergeOutcome {
            added: 1,
            updated: 2,
            unchanged: 3,
            removed: 4,
        };
        let value = serde_json::to_value(outcome).unwrap();
        assert_eq!(
            value,
            json!({"added": 1, "updated": 2, "unchanged": 3, "removed": 4})
        );
        let back: MergeOutcome = serde_json::from_value(value).unwrap();
        assert_eq!(back, outcome);
        let copied = outcome;
        let cloned = outcome.clone();
        assert_eq!(copied, cloned);
        assert!(format!("{outcome:?}").contains("added"));
    }
}
