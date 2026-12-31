use vault_core::VaultError;
use vault_core::constants::BACKUP_MAX_BYTES;
use vault_core::envelope::Envelope;

use crate::engine::{Engine, PendingCommit};
use crate::error::CommandError;
use crate::types::{
    BackupCheck, CoreStatus, HostState, Prepared, PreparedWrite, RestoreMode, RestoreOutcome,
};

pub fn sanitize_backup_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .take(80)
        .collect();
    let cleaned = cleaned.trim_matches('.');
    if cleaned.is_empty() {
        return "kuroveil-cadangan.json".to_string();
    }
    if cleaned.to_ascii_lowercase().ends_with(".json") {
        cleaned.to_string()
    } else {
        format!("{cleaned}.json")
    }
}

pub fn parse_backup_envelope(json: &str) -> Result<Envelope, VaultError> {
    if json.len() > BACKUP_MAX_BYTES {
        return Err(VaultError::InvalidBackup);
    }
    Envelope::from_json(json).ok_or(VaultError::InvalidBackup)
}

impl Engine {
    pub fn export_backup(
        &mut self,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<String, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        self.session
            .verify_master_password(master_password, now, host.throttle)
            .map_err(CommandError::from_vault)?;
        let vault = self.session.current_vault().cloned().ok_or_else(|| {
            CommandError::from_vault(VaultError::Locked)
        })?;
        if vault.sync.is_none() {
            return self
                .session
                .current_envelope_json()
                .map_err(CommandError::from_vault);
        }
        let mut backup_vault = vault;
        backup_vault.sync = None;
        let envelope = self
            .session
            .current_envelope()
            .cloned()
            .ok_or_else(|| CommandError::from_vault(VaultError::Locked))?;
        let dek = self
            .session
            .current_dek()
            .ok_or_else(|| CommandError::from_vault(VaultError::Locked))?;
        envelope
            .reseal_payload(
                &backup_vault,
                dek,
                envelope.kdf.clone(),
                envelope.key_wrap.clone(),
                &mut *self.rng,
            )
            .and_then(|sealed| sealed.to_json())
            .map_err(CommandError::from_vault)
    }

    pub fn verify_backup(
        &mut self,
        backup_json: &str,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<BackupCheck, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        if !self.session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let envelope = parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        host.throttle.check(now).map_err(CommandError::from_vault)?;
        let (vault, dek, schema) = match envelope.unlock_with_schema(master_password) {
            Ok(unlocked) => unlocked,
            Err(_) => {
                host.throttle.register_failure(now);
                return Err(CommandError::from_vault(VaultError::InvalidCredentials));
            }
        };
        drop(dek);
        host.throttle.reset();
        self.session.touch(now);
        let same_vault = self.session.vault_id() == Some(envelope.vault_id.as_str());
        Ok(BackupCheck {
            entries: vault.entries.len(),
            schema,
            same_vault,
        })
    }

    pub fn restore_backup(
        &mut self,
        backup_json: &str,
        master_password: &str,
        mode: RestoreMode,
        host: &mut HostState<'_>,
    ) -> Result<Prepared<RestoreOutcome>, CommandError> {
        self.ensure_no_pending_write()?;
        match mode {
            RestoreMode::Replace => {
                let sync_active = host.sync_meta.is_some()
                    || self
                        .session
                        .current_vault()
                        .is_some_and(|vault| vault.sync.is_some());
                if sync_active {
                    return Err(CommandError::sync_active());
                }
                self.restore_replace(backup_json, master_password, host)
            }
            RestoreMode::Merge => self.restore_merge(backup_json, master_password, host),
        }
    }

    fn restore_replace(
        &mut self,
        backup_json: &str,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<Prepared<RestoreOutcome>, CommandError> {
        let envelope = parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        self.enforce();
        let now = self.clock.now_ms();
        host.throttle.check(now).map_err(CommandError::from_vault)?;
        let (vault, dek) = match envelope.unlock_with_schema(master_password) {
            Ok((vault, dek, _schema)) => {
                host.throttle.reset();
                (vault, dek)
            }
            Err(_) => {
                host.throttle.register_failure(now);
                return Err(CommandError::from_vault(VaultError::InvalidCredentials));
            }
        };
        let envelope_json = envelope.to_json().map_err(CommandError::from_vault)?;
        let tx_id = self.allocate_tx_id();
        self.pending_write = Some(PendingCommit::RestoreReplace {
            tx_id,
            envelope,
            dek,
            vault,
        });
        Ok(Prepared::Write(PreparedWrite {
            tx_id,
            result: RestoreOutcome::Replace {
                status: CoreStatus {
                    has_vault: true,
                    unlocked: true,
                },
            },
            envelope_json,
        }))
    }

    fn restore_merge(
        &mut self,
        backup_json: &str,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<Prepared<RestoreOutcome>, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        if !self.session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let envelope = parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        host.throttle.check(now).map_err(CommandError::from_vault)?;
        let backup_vault = match envelope.unlock_with_schema(master_password) {
            Ok((vault, dek, _schema)) => {
                drop(dek);
                host.throttle.reset();
                vault
            }
            Err(_) => {
                host.throttle.register_failure(now);
                return Err(CommandError::from_vault(VaultError::InvalidCredentials));
            }
        };
        let (merged, outcome) = self
            .session
            .merged_vault(&backup_vault, now)
            .map_err(CommandError::from_vault)?;
        drop(backup_vault);
        let result = RestoreOutcome::Merge {
            added: outcome.added,
            updated: outcome.updated,
            unchanged: outcome.unchanged,
            removed: outcome.removed,
        };
        if outcome.added + outcome.updated + outcome.removed > 0 {
            let sealed = self
                .session
                .seal_staged(&merged, now, &mut *self.rng)
                .map_err(CommandError::from_vault)?;
            let envelope_json = sealed.to_json().map_err(CommandError::from_vault)?;
            let tx_id = self.allocate_tx_id();
            self.pending_write = Some(PendingCommit::RestoreMerge {
                tx_id,
                merged,
                sealed,
            });
            Ok(Prepared::Write(PreparedWrite {
                tx_id,
                result,
                envelope_json,
            }))
        } else {
            let leased = self.session.clear_grants_and_clipboard_lease();
            self.session.touch(now);
            self.clear_pending_import();
            if leased {
                self.clipboard_clear_requested = true;
            }
            Ok(Prepared::Unchanged(result))
        }
    }
}
