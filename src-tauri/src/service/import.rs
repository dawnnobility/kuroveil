use std::collections::HashSet;

use vault_core::VaultError;
use vault_core::Session;
use vault_core::key::{OsRandom, random_hex};
use vault_core::model::{EntryFilter, EntryKind, EntrySort};
use vault_core::{duplicate_key, parse_import};

use super::{ImportPreview, ImportResult, PendingImport, VaultService};
use crate::error::CommandError;
use crate::storage::save_envelope;

impl VaultService {
    pub fn preview_import(&self, bytes: &[u8]) -> Result<ImportPreview, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            self.clear_pending_import();
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let existing_keys = self
            .collect_login_keys(&mut session, now)
            .map_err(CommandError::from_vault)?;
        self.clear_pending_import();
        let parsed = parse_import(bytes, &existing_keys, now, &mut OsRandom)
            .map_err(CommandError::from_import)?;
        let token = random_hex(16, &mut OsRandom).map_err(|_| CommandError::internal())?;
        let importable = parsed.importable.len();
        let preview = ImportPreview {
            token: token.clone(),
            total_rows: parsed.total_rows,
            importable,
            duplicates: parsed.duplicates,
            skipped: parsed.skipped,
            totp_skipped: parsed.totp_skipped,
        };
        *self.lock_pending_import() = Some(PendingImport {
            token,
            entries: parsed.importable,
        });
        Ok(preview)
    }

    pub fn apply_import(
        &self,
        token: &str,
        master_password: &str,
    ) -> Result<ImportResult, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            self.clear_pending_import();
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let entries = {
            let pending = self.lock_pending_import();
            match pending.as_ref() {
                Some(pending) if pending.token == token => pending.entries.clone(),
                _ => return Err(CommandError::import_session_expired()),
            }
        };
        session
            .verify_master_password(master_password, now)
            .map_err(CommandError::from_vault)?;
        let total = entries.len();
        let (staged, skipped_duplicates) = session
            .stage_import(entries, now)
            .map_err(CommandError::from_vault)?;
        let imported = total.saturating_sub(skipped_duplicates);
        if imported > 0 {
            let sealed = session
                .seal_staged(&staged, now, &mut OsRandom)
                .map_err(CommandError::from_vault)?;
            save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
            session
                .commit_staged(staged, sealed, now)
                .map_err(CommandError::from_vault)?;
        }
        {
            let mut pending = self.lock_pending_import();
            if pending
                .as_ref()
                .is_some_and(|pending| pending.token == token)
            {
                *pending = None;
            }
        }
        Ok(ImportResult {
            imported,
            skipped_duplicates,
        })
    }

    pub fn cancel_import(&self, token: &str) {
        let mut pending = self.lock_pending_import();
        if pending
            .as_ref()
            .is_some_and(|pending| pending.token == token)
        {
            *pending = None;
        }
    }

    fn collect_login_keys(
        &self,
        session: &mut Session,
        now: u64,
    ) -> Result<HashSet<(String, String)>, VaultError> {
        let entries = session.list_entries(EntryFilter::All, EntrySort::TitleAsc, now)?;
        Ok(entries
            .into_iter()
            .filter(|meta| meta.kind == EntryKind::Login)
            .map(|meta| duplicate_key(&meta.title, &meta.username))
            .collect())
    }
}
