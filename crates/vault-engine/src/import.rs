use std::collections::HashSet;

use vault_core::key::random_hex;
use vault_core::model::{EntryFilter, EntryKind, EntrySort};
use vault_core::{VaultError, duplicate_key, parse_import};

use crate::engine::{Engine, PendingImport};
use crate::error::CommandError;
use crate::types::{HostState, ImportPreview, ImportResult, Prepared};

impl Engine {
    pub fn preview_import(&mut self, bytes: &[u8]) -> Result<ImportPreview, CommandError> {
        self.enforce();
        let now = self.clock.now_ms();
        if !self.session.is_unlocked() {
            self.clear_pending_import();
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let entries = self
            .session
            .list_entries(EntryFilter::All, EntrySort::TitleAsc, now)
            .map_err(CommandError::from_vault)?;
        let existing_keys: HashSet<(String, String)> = entries
            .into_iter()
            .filter(|meta| meta.kind == EntryKind::Login)
            .map(|meta| duplicate_key(&meta.title, &meta.username))
            .collect();
        self.clear_pending_import();
        let parsed = parse_import(bytes, &existing_keys, now, &mut *self.rng)
            .map_err(CommandError::from_import)?;
        let token = random_hex(16, &mut *self.rng).map_err(|_| CommandError::internal())?;
        let importable = parsed.importable.len();
        let preview = ImportPreview {
            token: token.clone(),
            total_rows: parsed.total_rows,
            importable,
            duplicates: parsed.duplicates,
            skipped: parsed.skipped,
            totp_skipped: parsed.totp_skipped,
        };
        self.pending_import = Some(PendingImport {
            token,
            entries: parsed.importable,
        });
        Ok(preview)
    }

    pub fn apply_import(
        &mut self,
        token: &str,
        master_password: &str,
        host: &mut HostState<'_>,
    ) -> Result<Prepared<ImportResult>, CommandError> {
        self.ensure_no_pending_write()?;
        self.enforce();
        let now = self.clock.now_ms();
        if !self.session.is_unlocked() {
            self.clear_pending_import();
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let entries = match self.pending_import.as_ref() {
            Some(pending) if pending.token == token => pending.entries.clone(),
            _ => return Err(CommandError::import_session_expired()),
        };
        self.session
            .verify_master_password(master_password, now, host.throttle)
            .map_err(CommandError::from_vault)?;
        let total = entries.len();
        let (staged, skipped_duplicates) = self
            .session
            .stage_import(entries, now)
            .map_err(CommandError::from_vault)?;
        let imported = total.saturating_sub(skipped_duplicates);
        let result = ImportResult {
            imported,
            skipped_duplicates,
        };
        if imported > 0 {
            self.prepare_staged_write(staged, result, now, Some(token.to_string()))
        } else {
            self.clear_pending_import_if_token(token);
            Ok(Prepared::Unchanged(result))
        }
    }

    pub fn cancel_import(&mut self, token: &str) {
        self.clear_pending_import_if_token(token);
    }
}
