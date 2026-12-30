use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use vault_core::calibration::calibrate_kdf;
use vault_core::crypto::{KdfCost, KdfParams, derive_kek};
use vault_core::envelope::Envelope;
use vault_core::health::HealthReport;
use vault_core::key::{OsRandom, key_from_base64, random_hex};
use vault_core::model::{
    Entry, EntryFilter, EntryInput, EntryKind, EntryMeta, EntrySort, PasswordHistoryItem,
    VaultSettings,
};
use vault_core::{
    PasswordOptions, Session, VaultError, duplicate_key, generate_passphrase, generate_password,
    parse_import,
};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::autofill::{AutofillControl, global_autofill};
use crate::clock::Clock;
use crate::error::CommandError;
use crate::storage::{
    BiometricRecord, EnvelopeSource, load_candidates, parse_backup_envelope, read_biometric,
    remove_biometric, restore_primary, save_envelope, save_envelope_everywhere, vault_exists,
    write_biometric,
};
pub use crate::system::AutofillStatus;
use crate::system::{HostSystem, SystemGateway};
pub use vault_core::SecretField;

pub trait BiometricGate: Send + Sync {
    // Perangkat tanpa sensor atau tanpa sidik jari terdaftar memakai default ini.
    fn is_available(&self) -> bool {
        false
    }
    fn verify_presence(&self) -> Result<(), ()>;
    fn encrypt_dek(&self, plaintext: &str) -> Result<String, ()>;
    fn decrypt_dek(&self, ciphertext: &str) -> Result<String, ()>;
}

pub trait ClipboardWriter: Send + Sync {
    fn write_secret(&self, text: &str) -> Result<(), ()>;
    fn read_text(&self) -> Result<String, ()>;
    fn clear(&self);
}

pub enum KdfChoice {
    Calibrate,
    Fixed(KdfCost),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RestoreMode {
    Replace,
    Merge,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum RestoreOutcome {
    Replace { status: StatusView },
    Merge {
        added: usize,
        updated: usize,
        unchanged: usize,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupCheck {
    pub entries: usize,
    pub schema: u32,
    pub same_vault: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub token: String,
    pub total_rows: usize,
    pub importable: usize,
    pub duplicates: usize,
    pub skipped: usize,
    pub totp_skipped: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub imported: usize,
    pub skipped_duplicates: usize,
}

#[derive(Zeroize, ZeroizeOnDrop)]
struct PendingImport {
    token: String,
    entries: Vec<Entry>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusView {
    pub has_vault: bool,
    pub unlocked: bool,
    pub biometric_unlock: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockResult {
    pub restored_from_backup: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TotpView {
    pub code: String,
    pub seconds_remaining: u32,
}

pub struct VaultService {
    dir: PathBuf,
    clock: Arc<dyn Clock>,
    biometric: Arc<dyn BiometricGate>,
    clipboard: Arc<dyn ClipboardWriter>,
    clipboard_value: Mutex<Option<Zeroizing<String>>>,
    kdf: KdfChoice,
    session: Mutex<Session>,
    kdf_cost: Mutex<Option<KdfCost>>,
    system: Arc<dyn SystemGateway>,
    autofill: Arc<dyn AutofillControl>,
    pending_import: Mutex<Option<PendingImport>>,
}

impl VaultService {
    pub fn new(
        dir: PathBuf,
        clock: Arc<dyn Clock>,
        biometric: Arc<dyn BiometricGate>,
        clipboard: Arc<dyn ClipboardWriter>,
        kdf: KdfChoice,
    ) -> Self {
        Self {
            dir,
            clock,
            biometric,
            clipboard,
            clipboard_value: Mutex::new(None),
            kdf,
            session: Mutex::new(Session::new()),
            kdf_cost: Mutex::new(None),
            system: Arc::new(HostSystem::new()),
            autofill: global_autofill(),
            pending_import: Mutex::new(None),
        }
    }

    pub fn with_system(mut self, system: Arc<dyn SystemGateway>) -> Self {
        self.system = system;
        self
    }

    pub fn with_autofill(mut self, autofill: Arc<dyn AutofillControl>) -> Self {
        self.autofill = autofill;
        self
    }

    pub fn status(&self) -> StatusView {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        self.status_view(&session)
    }

    pub fn biometric_available(&self) -> bool {
        self.biometric.is_available()
    }

    pub fn create_vault(&self, master_password: &str) -> Result<StatusView, CommandError> {
        if vault_exists(&self.dir) {
            return Err(CommandError::from_vault(VaultError::AlreadyExists));
        }
        let cost = self.resolve_kdf_cost();
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        if vault_exists(&self.dir) {
            return Err(CommandError::from_vault(VaultError::AlreadyExists));
        }
        let (envelope, dek) = Envelope::create(master_password, cost, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        session
            .unlock_with_dek(&envelope, &dek, now)
            .map_err(CommandError::from_vault)?;
        if save_envelope(&self.dir, &envelope).is_err() {
            let _ = session.lock(now);
            return Err(CommandError::storage());
        }
        Ok(self.status_view(&session))
    }

    pub fn unlock(&self, master_password: &str) -> Result<UnlockResult, CommandError> {
        let candidates = load_candidates(&self.dir);
        if candidates.is_empty() {
            return Err(if vault_exists(&self.dir) {
                CommandError::from_vault(VaultError::InvalidCredentials)
            } else {
                CommandError::from_vault(VaultError::NotFound)
            });
        }
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        session
            .check_unlock_throttle(now)
            .map_err(CommandError::from_vault)?;
        let mut last_error = None;
        for candidate in candidates {
            match session.unlock(&candidate.envelope, master_password, now) {
                Ok(()) => {
                    let restored_from_backup = candidate.source == EnvelopeSource::Backup;
                    if restored_from_backup {
                        let _ = restore_primary(&self.dir, &candidate.envelope);
                    }
                    return Ok(UnlockResult {
                        restored_from_backup,
                    });
                }
                Err(error) => {
                    last_error = Some(CommandError::from_vault(error));
                }
            }
        }
        session.register_unlock_failure(now);
        Err(last_error.unwrap_or_else(|| CommandError::from_vault(VaultError::InvalidCredentials)))
    }

    pub fn unlock_biometric(&self) -> Result<UnlockResult, CommandError> {
        let record = read_biometric(&self.dir).ok_or_else(CommandError::biometric_not_enabled)?;
        let mut plaintext = self
            .biometric
            .decrypt_dek(&record.wrapped_dek)
            .map_err(|_| CommandError::biometric_failed())?;
        let parsed = key_from_base64(&plaintext);
        plaintext.zeroize();
        let dek = parsed.ok_or_else(CommandError::biometric_failed)?;

        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        for candidate in load_candidates(&self.dir) {
            if candidate.envelope.vault_id != record.vault_id {
                continue;
            }
            if session
                .unlock_with_dek(&candidate.envelope, &dek, now)
                .is_ok()
            {
                let restored_from_backup = candidate.source == EnvelopeSource::Backup;
                if restored_from_backup {
                    let _ = restore_primary(&self.dir, &candidate.envelope);
                }
                return Ok(UnlockResult {
                    restored_from_backup,
                });
            }
        }
        Err(CommandError::from_vault(VaultError::InvalidCredentials))
    }

    pub fn lock(&self) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let leased = {
            let mut session = self.lock_session();
            let leased = session.lock(now);
            self.clear_pending_import();
            leased
        };
        if leased {
            self.clear_clipboard_if_owned();
        }
        Ok(())
    }

    pub fn check_session(&self) -> StatusView {
        self.status()
    }

    pub fn touch(&self) -> StatusView {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session.touch(now);
        self.status_view(&session)
    }

    pub fn enable_biometric_unlock(&self) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let (vault_id, dek) = {
            let mut session = self.lock_session();
            self.enforce(&mut session, now);
            if !session.is_unlocked() {
                return Err(CommandError::from_vault(VaultError::Locked));
            }
            let vault_id = session
                .vault_id()
                .ok_or_else(|| CommandError::from_vault(VaultError::Locked))?
                .to_string();
            let dek = session
                .export_dek_base64()
                .map_err(CommandError::from_vault)?;
            (vault_id, dek)
        };
        let wrapped_dek = self
            .biometric
            .encrypt_dek(dek.expose_secret())
            .map_err(|_| CommandError::biometric_failed())?;
        write_biometric(
            &self.dir,
            &BiometricRecord {
                vault_id,
                wrapped_dek,
            },
        )
        .map_err(CommandError::from_vault)?;
        Ok(())
    }

    pub fn disable_biometric_unlock(&self) {
        remove_biometric(&self.dir);
    }

    pub fn verify_biometric(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        {
            let mut session = self.lock_session();
            self.enforce(&mut session, now);
            session
                .username(entry_id, now)
                .map_err(CommandError::from_vault)?;
        }
        self.biometric
            .verify_presence()
            .map_err(|_| CommandError::biometric_failed())?;
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .grant_secret(entry_id, now)
            .map_err(CommandError::from_vault)
    }

    pub fn verify_master_password(
        &self,
        entry_id: &str,
        password: &str,
    ) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .verify_master_password_and_grant(entry_id, password, now)
            .map_err(CommandError::from_vault)
    }

    pub fn reveal(&self, entry_id: &str, field: SecretField) -> Result<String, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let secret = session
            .reveal_secret(entry_id, field, now)
            .map_err(CommandError::from_vault)?;
        Ok(secret.expose_secret().to_string())
    }

    pub fn copy_secret(&self, entry_id: &str, field: SecretField) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let secret = session
            .secret_for_copy(entry_id, field, now)
            .map_err(CommandError::from_vault)?;
        self.write_clipboard(secret.expose_secret())?;
        session.note_clipboard_write(now);
        Ok(())
    }

    pub fn entry_history(
        &self,
        entry_id: &str,
    ) -> Result<Vec<PasswordHistoryItem>, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .password_history(entry_id, now)
            .map_err(CommandError::from_vault)
    }

    pub fn copy_username(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let username = session
            .username(entry_id, now)
            .map_err(CommandError::from_vault)?;
        self.write_clipboard(&username)?;
        session.note_clipboard_write(now);
        Ok(())
    }

    pub fn copy_password(&self, entry_id: &str) -> Result<(), CommandError> {
        self.copy_secret(entry_id, SecretField::Password)
    }

    pub fn copy_url(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let url = session
            .url(entry_id, now)
            .map_err(CommandError::from_vault)?;
        if url.is_empty() {
            return Err(CommandError::from_vault(VaultError::InvalidEntry(
                "Entri ini belum memiliki URL.".into(),
            )));
        }
        self.write_clipboard(&url)?;
        session.note_clipboard_write(now);
        Ok(())
    }

    pub fn generate_password(&self, options: PasswordOptions) -> Result<String, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let generated =
            generate_password(&options, &mut OsRandom).map_err(CommandError::from_vault)?;
        Ok(generated.expose_secret().to_string())
    }

    pub fn generate_passphrase(&self, words: usize) -> Result<String, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let generated =
            generate_passphrase(words, &mut OsRandom).map_err(CommandError::from_vault)?;
        Ok(generated.expose_secret().to_string())
    }

    pub fn copy_generated(&self, text: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let length = text.chars().count();
        if length == 0 || length > 1024 {
            return Err(CommandError::from_vault(VaultError::InvalidEntry(
                "Teks yang disalin kosong atau terlalu panjang.".into(),
            )));
        }
        self.write_clipboard(text)?;
        session.note_clipboard_write(now);
        Ok(())
    }

    pub fn list_entries(
        &self,
        filter: EntryFilter,
        sort: EntrySort,
    ) -> Result<Vec<EntryMeta>, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .list_entries(filter, sort, now)
            .map_err(CommandError::from_vault)
    }

    pub fn search_entries(
        &self,
        query: &str,
        filter: EntryFilter,
        sort: EntrySort,
    ) -> Result<Vec<EntryMeta>, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .search_entries(query, filter, sort, now)
            .map_err(CommandError::from_vault)
    }

    pub fn entry_totp(&self, entry_id: &str) -> Result<TotpView, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let (code, seconds_remaining) = session
            .reveal_totp(entry_id, now)
            .map_err(CommandError::from_vault)?;
        Ok(TotpView {
            code,
            seconds_remaining,
        })
    }

    pub fn open_site(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let url = {
            let mut session = self.lock_session();
            self.enforce(&mut session, now);
            session
                .site_url(entry_id, now)
                .map_err(CommandError::from_vault)?
        };
        self.system
            .open_url(&url)
            .map_err(|_| CommandError::site_open_failed())
    }

    pub fn autofill_status(&self) -> AutofillStatus {
        self.system.autofill_status()
    }

    pub fn open_autofill_settings(&self) -> Result<(), CommandError> {
        self.system
            .open_autofill_settings()
            .map_err(|_| CommandError::autofill_settings_failed())
    }

    pub fn set_native_language(&self, language: &str) -> Result<(), CommandError> {
        if language != "id" && language != "en" {
            return Err(CommandError::from_vault(VaultError::InvalidEntry(
                "Bahasa tidak dikenal.".to_string(),
            )));
        }
        self.system
            .set_language(language)
            .map_err(|_| CommandError::internal())
    }

    pub fn ensure_unlocked(&self) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        Ok(())
    }

    pub fn health_report(&self) -> Result<HealthReport, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .health_report(now)
            .map_err(CommandError::from_vault)
    }

    pub fn lock_settings(&self) -> Result<VaultSettings, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session.lock_settings(now).map_err(CommandError::from_vault)
    }

    pub fn save_settings(&self, settings: VaultSettings) -> Result<VaultSettings, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let staged = session
            .stage_settings(settings, now)
            .map_err(CommandError::from_vault)?;
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)?;
        Ok(settings)
    }

    pub fn change_master_password(
        &self,
        current_password: &str,
        new_password: &str,
    ) -> Result<(), CommandError> {
        let cost = self.resolve_kdf_cost();
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let wrapped = session
            .change_master_password(current_password, new_password, cost, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope_everywhere(&self.dir, &wrapped).map_err(CommandError::from_vault)?;
        session
            .commit_master_password(wrapped, now)
            .map_err(CommandError::from_vault)?;
        self.autofill.cancel_active();
        Ok(())
    }

    pub fn export_backup(&self, master_password: &str) -> Result<String, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .verify_master_password(master_password, now)
            .map_err(CommandError::from_vault)?;
        session
            .current_envelope_json()
            .map_err(CommandError::from_vault)
    }

    pub fn verify_backup(
        &self,
        backup_json: &str,
        master_password: &str,
    ) -> Result<BackupCheck, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let envelope =
            parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        session
            .check_unlock_throttle(now)
            .map_err(CommandError::from_vault)?;
        let (vault, dek, schema) = match envelope.unlock_with_schema(master_password) {
            Ok(unlocked) => unlocked,
            Err(_) => {
                session.register_unlock_failure(now);
                return Err(CommandError::from_vault(VaultError::InvalidCredentials));
            }
        };
        drop(dek);
        session.reset_unlock_failures();
        session.touch(now);
        let same_vault = session.vault_id() == Some(envelope.vault_id.as_str());
        Ok(BackupCheck {
            entries: vault.entries.len(),
            schema,
            same_vault,
        })
    }

    pub fn restore_backup(
        &self,
        backup_json: &str,
        master_password: &str,
        mode: RestoreMode,
    ) -> Result<RestoreOutcome, CommandError> {
        match mode {
            RestoreMode::Replace => self.restore_backup_replace(backup_json, master_password),
            RestoreMode::Merge => self.restore_backup_merge(backup_json, master_password),
        }
    }

    fn restore_backup_replace(
        &self,
        backup_json: &str,
        master_password: &str,
    ) -> Result<RestoreOutcome, CommandError> {
        let envelope =
            parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        session
            .check_unlock_throttle(now)
            .map_err(CommandError::from_vault)?;
        let (vault, dek, _schema) = match envelope.unlock_with_schema(master_password) {
            Ok(unlocked) => unlocked,
            Err(_) => {
                session.register_unlock_failure(now);
                return Err(CommandError::from_vault(VaultError::InvalidCredentials));
            }
        };
        session.reset_unlock_failures();
        save_envelope_everywhere(&self.dir, &envelope).map_err(CommandError::from_vault)?;
        remove_biometric(&self.dir);
        let clipboard_lease_was_active = session.install_restored(&envelope, dek, vault, now);
        self.clear_pending_import();
        self.autofill.cancel_active();
        let status = self.status_view(&session);
        if clipboard_lease_was_active {
            self.clear_clipboard_if_owned();
        }
        Ok(RestoreOutcome::Replace { status })
    }

    fn restore_backup_merge(
        &self,
        backup_json: &str,
        master_password: &str,
    ) -> Result<RestoreOutcome, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if !session.is_unlocked() {
            return Err(CommandError::from_vault(VaultError::Locked));
        }
        let envelope =
            parse_backup_envelope(backup_json).map_err(CommandError::from_vault)?;
        session
            .check_unlock_throttle(now)
            .map_err(CommandError::from_vault)?;
        let (backup_vault, dek, _schema) = match envelope.unlock_with_schema(master_password) {
            Ok(unlocked) => unlocked,
            Err(_) => {
                session.register_unlock_failure(now);
                return Err(CommandError::from_vault(VaultError::InvalidCredentials));
            }
        };
        drop(dek);
        session.reset_unlock_failures();
        let (merged, outcome) = session
            .merged_vault(&backup_vault, now)
            .map_err(CommandError::from_vault)?;
        drop(backup_vault);
        let clipboard_lease_was_active = if outcome.added + outcome.updated > 0 {
            let sealed = session
                .seal_staged(&merged, now, &mut OsRandom)
                .map_err(CommandError::from_vault)?;
            save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
            session
                .commit_merged(merged, sealed, now)
                .map_err(CommandError::from_vault)?
        } else {
            let leased = session.clear_grants_and_clipboard_lease();
            session.touch(now);
            leased
        };
        self.clear_pending_import();
        self.autofill.cancel_active();
        if clipboard_lease_was_active {
            self.clear_clipboard_if_owned();
        }
        Ok(RestoreOutcome::Merge {
            added: outcome.added,
            updated: outcome.updated,
            unchanged: outcome.unchanged,
        })
    }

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

    pub fn save_entry(&self, input: EntryInput) -> Result<EntryMeta, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let (staged, meta) = session
            .stage_entry(input, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)?;
        Ok(meta)
    }

    pub fn set_favorite(
        &self,
        entry_id: &str,
        favorite: bool,
    ) -> Result<EntryMeta, CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let (staged, meta) = session
            .stage_favorite(entry_id, favorite, now)
            .map_err(CommandError::from_vault)?;
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)?;
        Ok(meta)
    }

    pub fn delete_entry(&self, entry_id: &str) -> Result<(), CommandError> {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        let staged = session
            .stage_delete(entry_id, now)
            .map_err(CommandError::from_vault)?;
        let sealed = session
            .seal_staged(&staged, now, &mut OsRandom)
            .map_err(CommandError::from_vault)?;
        save_envelope(&self.dir, &sealed).map_err(CommandError::from_vault)?;
        session
            .commit_staged(staged, sealed, now)
            .map_err(CommandError::from_vault)?;
        Ok(())
    }

    pub fn on_background(&self) {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        if let Some(outcome) = session.on_background(now) {
            self.clear_pending_import();
            if outcome.clipboard_lease_was_active {
                self.clear_clipboard_if_owned();
            }
        } else if !session.is_unlocked() {
            self.clear_pending_import();
        }
    }

    pub fn on_foreground(&self) {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        if let Some(outcome) = session.on_foreground(now) {
            self.clear_pending_import();
            if outcome.clipboard_lease_was_active {
                self.clear_clipboard_if_owned();
            }
        } else if !session.is_unlocked() {
            self.clear_pending_import();
        }
    }

    pub fn housekeeping(&self) {
        let now = self.clock.now_ms();
        let mut session = self.lock_session();
        self.enforce(&mut session, now);
        if session.take_due_clipboard_clear(now) {
            self.clear_clipboard_if_owned();
        }
    }

    fn enforce(&self, session: &mut Session, now: u64) {
        if let Some(outcome) = session.enforce_lock(now) {
            self.clear_pending_import();
            if outcome.clipboard_lease_was_active {
                self.clear_clipboard_if_owned();
            }
        } else if !session.is_unlocked() {
            self.clear_pending_import();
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

    fn clear_pending_import(&self) {
        *self.lock_pending_import() = None;
    }

    fn lock_pending_import(&self) -> MutexGuard<'_, Option<PendingImport>> {
        self.pending_import
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    fn write_clipboard(&self, text: &str) -> Result<(), CommandError> {
        self.clipboard
            .write_secret(text)
            .map_err(|_| CommandError::clipboard_failed())?;
        *self
            .clipboard_value
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = Some(Zeroizing::new(text.to_string()));
        Ok(())
    }

    fn clear_clipboard_if_owned(&self) {
        let expected = self
            .clipboard_value
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take();
        let Some(expected) = expected else {
            return;
        };
        match self.clipboard.read_text() {
            Ok(current) => {
                let current = Zeroizing::new(current);
                if current.as_str() == expected.as_str() {
                    self.clipboard.clear();
                }
            }
            Err(()) => self.clipboard.clear(),
        }
    }

    fn status_view(&self, session: &Session) -> StatusView {
        let has_vault = vault_exists(&self.dir);
        let biometric_unlock = has_vault
            && read_biometric(&self.dir).is_some_and(|record| {
                load_candidates(&self.dir)
                    .into_iter()
                    .next()
                    .is_some_and(|first| first.envelope.vault_id == record.vault_id)
            });
        StatusView {
            has_vault,
            unlocked: session.is_unlocked(),
            biometric_unlock,
        }
    }

    fn resolve_kdf_cost(&self) -> KdfCost {
        match &self.kdf {
            KdfChoice::Fixed(cost) => *cost,
            KdfChoice::Calibrate => {
                let mut cached = self
                    .kdf_cost
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                if let Some(cost) = *cached {
                    return cost;
                }
                let cost = calibrate_kdf(|candidate| {
                    let params = KdfParams::new(*candidate, [0u8; 16]);
                    let started = Instant::now();
                    match derive_kek("", &params) {
                        Ok(_) => started.elapsed(),
                        Err(_) => Duration::from_secs(10),
                    }
                });
                *cached = Some(cost);
                cost
            }
        }
    }

    fn lock_session(&self) -> MutexGuard<'_, Session> {
        self.session
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, VecDeque};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
    use std::sync::{Arc, Barrier, Mutex, MutexGuard};

    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use serde_json::{Value, json};
    use tempfile::{TempDir, tempdir};
    use vault_core::PasswordOptions;
    use vault_core::constants::{
        BACKUP_MAX_BYTES, BACKGROUND_GRACE_MS, IDLE_LOCK_MS, IMPORT_MAX_BYTES,
        KDF_FLOOR_M_KIB, KDF_FLOOR_T, MS_PER_DAY, STALE_PASSWORD_DAYS, SYMBOLS,
    };
    use vault_core::crypto::KdfCost;
    use vault_core::eff_wordlist;
    use vault_core::envelope::Envelope;
    use vault_core::key::OsRandom;
    use vault_core::model::{
        CardFields, Entry, EntryFilter, EntryInput, EntryKind, EntryMeta, EntrySort,
        PasswordHistoryItem, TotpChange, TotpInput, Vault, VaultSettings,
    };

    use super::{
        AutofillStatus, BackupCheck, BiometricGate, ClipboardWriter, ImportResult, KdfChoice,
        PendingImport, RestoreMode, RestoreOutcome, SecretField, StatusView, UnlockResult,
        VaultService,
    };
    use crate::autofill::{
        AutofillControl, AutofillError, AutofillFillOk, AutofillSession, AutofillUnlockOk,
    };
    use crate::clock::Clock;
    use crate::error::CommandError;
    use crate::storage::read_biometric;
    use crate::system::SystemGateway;

    const MASTER: &str = "frasa induk yang benar";
    const NEW_MASTER: &str = "frasa induk yang baru";
    const WRONG_MASTER: &str = "frasa induk yang salah";
    const VAULT_FILE: &str = "vault.json";
    const BACKUP_FILE: &str = "vault.bak.json";
    const BIOMETRIC_FILE: &str = "biometric.json";
    const CSV_DUPLIKAT: &[u8] =
        b"title,username,password,notes,url\nBank,budi,pertama,,\nBaru,citra,kedua,Kerja,\nKosong,,,,\n";
    const CSV_NEW: &[u8] =
        b"title,username,password,notes,url\nBaru,citra,kedua,,\n";
    const CSV_DUA_BARU: &[u8] =
        b"title,username,password\nBaru,citra,kedua\nLain,budi,ketiga\n";

    fn item_titles(h: &Harness) -> Vec<String> {
        let mut titles: Vec<String> = list_all(h).into_iter().map(|meta| meta.title).collect();
        titles.sort();
        titles
    }

    fn meta_titled<'a>(metas: &'a [EntryMeta], title: &str) -> &'a EntryMeta {
        metas
            .iter()
            .find(|meta| meta.title == title)
            .expect("entri dengan judul tersebut harus ada")
    }

    fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
        mutex.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn fixed_kdf() -> KdfChoice {
        KdfChoice::Fixed(KdfCost {
            m_cost_kib: KDF_FLOOR_M_KIB,
            t_cost: KDF_FLOOR_T,
            p_cost: 1,
        })
    }

    #[derive(Clone)]
    struct FakeClock(Arc<AtomicU64>);

    impl FakeClock {
        fn new(start_ms: u64) -> Self {
            Self(Arc::new(AtomicU64::new(start_ms)))
        }

        fn set(&self, now_ms: u64) {
            self.0.store(now_ms, Ordering::SeqCst);
        }

        fn advance(&self, delta_ms: u64) {
            self.0.fetch_add(delta_ms, Ordering::SeqCst);
        }
    }

    impl Clock for FakeClock {
        fn now_ms(&self) -> u64 {
            self.0.load(Ordering::SeqCst)
        }
    }

    #[derive(Default)]
    struct FakeBiometric {
        available: AtomicBool,
        verify_results: Mutex<VecDeque<Result<(), ()>>>,
        encrypt_results: Mutex<VecDeque<Result<String, ()>>>,
        decrypt_results: Mutex<VecDeque<Result<String, ()>>>,
        pairs: Mutex<HashMap<String, String>>,
        next_cipher: AtomicU64,
        verify_calls: Mutex<Vec<()>>,
        encrypt_calls: Mutex<Vec<String>>,
        decrypt_calls: Mutex<Vec<String>>,
    }

    impl FakeBiometric {
        fn push_verify(&self, result: Result<(), ()>) {
            lock(&self.verify_results).push_back(result);
        }

        fn push_encrypt(&self, result: Result<String, ()>) {
            lock(&self.encrypt_results).push_back(result);
        }

        fn push_decrypt(&self, result: Result<String, ()>) {
            lock(&self.decrypt_results).push_back(result);
        }

        fn verify_call_count(&self) -> usize {
            lock(&self.verify_calls).len()
        }

        fn encrypt_call_count(&self) -> usize {
            lock(&self.encrypt_calls).len()
        }

        fn decrypt_call_count(&self) -> usize {
            lock(&self.decrypt_calls).len()
        }

        fn encrypt_inputs(&self) -> Vec<String> {
            lock(&self.encrypt_calls).clone()
        }
    }

    impl BiometricGate for FakeBiometric {
        fn is_available(&self) -> bool {
            self.available.load(Ordering::SeqCst)
        }

        fn verify_presence(&self) -> Result<(), ()> {
            lock(&self.verify_calls).push(());
            lock(&self.verify_results).pop_front().unwrap_or(Ok(()))
        }

        fn encrypt_dek(&self, plaintext: &str) -> Result<String, ()> {
            lock(&self.encrypt_calls).push(plaintext.to_string());
            let queued = lock(&self.encrypt_results).pop_front();
            match queued {
                Some(Ok(ciphertext)) => {
                    lock(&self.pairs).insert(ciphertext.clone(), plaintext.to_string());
                    Ok(ciphertext)
                }
                Some(Err(())) => Err(()),
                None => {
                    let number = self.next_cipher.fetch_add(1, Ordering::SeqCst) + 1;
                    let ciphertext = format!("bio-cipher-{number}");
                    lock(&self.pairs).insert(ciphertext.clone(), plaintext.to_string());
                    Ok(ciphertext)
                }
            }
        }

        fn decrypt_dek(&self, ciphertext: &str) -> Result<String, ()> {
            lock(&self.decrypt_calls).push(ciphertext.to_string());
            let queued = lock(&self.decrypt_results).pop_front();
            if let Some(result) = queued {
                return result;
            }
            lock(&self.pairs).get(ciphertext).cloned().ok_or(())
        }
    }

    #[derive(Default)]
    struct FakeClipboard {
        writes: Mutex<Vec<String>>,
        clears: Mutex<Vec<()>>,
        current: Mutex<Option<String>>,
        fail_writes: AtomicBool,
        fail_reads: AtomicBool,
    }

    impl FakeClipboard {
        fn writes(&self) -> Vec<String> {
            lock(&self.writes).clone()
        }

        fn clears(&self) -> usize {
            lock(&self.clears).len()
        }

        fn current(&self) -> Option<String> {
            lock(&self.current).clone()
        }

        fn set_current(&self, text: &str) {
            *lock(&self.current) = Some(text.to_string());
        }

        fn set_fail_writes(&self, fail: bool) {
            self.fail_writes.store(fail, Ordering::SeqCst);
        }

        fn set_fail_reads(&self, fail: bool) {
            self.fail_reads.store(fail, Ordering::SeqCst);
        }
    }

    impl ClipboardWriter for FakeClipboard {
        fn write_secret(&self, text: &str) -> Result<(), ()> {
            if self.fail_writes.load(Ordering::SeqCst) {
                return Err(());
            }
            lock(&self.writes).push(text.to_string());
            *lock(&self.current) = Some(text.to_string());
            Ok(())
        }

        fn read_text(&self) -> Result<String, ()> {
            if self.fail_reads.load(Ordering::SeqCst) {
                return Err(());
            }
            Ok(lock(&self.current).clone().unwrap_or_default())
        }

        fn clear(&self) {
            lock(&self.clears).push(());
            *lock(&self.current) = None;
        }
    }

    struct FakeSystem {
        open_url_calls: Mutex<Vec<String>>,
        open_url_fails: AtomicBool,
        settings_fails: AtomicBool,
        language_fails: AtomicBool,
        language_calls: Mutex<Vec<String>>,
        status: Mutex<AutofillStatus>,
    }

    impl Default for FakeSystem {
        fn default() -> Self {
            Self {
                open_url_calls: Mutex::new(Vec::new()),
                open_url_fails: AtomicBool::new(false),
                settings_fails: AtomicBool::new(false),
                language_fails: AtomicBool::new(false),
                language_calls: Mutex::new(Vec::new()),
                status: Mutex::new(AutofillStatus {
                    available: false,
                    enabled: false,
                }),
            }
        }
    }

    impl FakeSystem {
        fn opened_urls(&self) -> Vec<String> {
            lock(&self.open_url_calls).clone()
        }

        fn set_open_fails(&self, fail: bool) {
            self.open_url_fails.store(fail, Ordering::SeqCst);
        }

        fn set_settings_fails(&self, fail: bool) {
            self.settings_fails.store(fail, Ordering::SeqCst);
        }

        fn set_status(&self, available: bool, enabled: bool) {
            *lock(&self.status) = AutofillStatus {
                available,
                enabled,
            };
        }

        fn languages(&self) -> Vec<String> {
            lock(&self.language_calls).clone()
        }
    }

    impl SystemGateway for FakeSystem {
        fn open_url(&self, url: &str) -> Result<(), ()> {
            lock(&self.open_url_calls).push(url.to_string());
            if self.open_url_fails.load(Ordering::SeqCst) {
                Err(())
            } else {
                Ok(())
            }
        }

        fn autofill_status(&self) -> AutofillStatus {
            *lock(&self.status)
        }

        fn open_autofill_settings(&self) -> Result<(), ()> {
            if self.settings_fails.load(Ordering::SeqCst) {
                Err(())
            } else {
                Ok(())
            }
        }

        fn set_language(&self, language: &str) -> Result<(), ()> {
            lock(&self.language_calls).push(language.to_string());
            if self.language_fails.load(Ordering::SeqCst) {
                Err(())
            } else {
                Ok(())
            }
        }
    }

    struct SpyAutofill {
        inner: AutofillSession,
        cancel_active_calls: AtomicUsize,
    }

    impl SpyAutofill {
        fn new() -> Self {
            Self {
                inner: AutofillSession::new(),
                cancel_active_calls: AtomicUsize::new(0),
            }
        }

        fn cancel_active_count(&self) -> usize {
            self.cancel_active_calls.load(Ordering::SeqCst)
        }

        fn start_session(
            &self,
            dir: &Path,
            password: &str,
            web_domain: &str,
            now_ms: u64,
        ) -> AutofillUnlockOk {
            AutofillControl::unlock(self, dir, password, web_domain, now_ms).unwrap()
        }

        fn try_fill(
            &self,
            token: &str,
            entry_id: &str,
            now_ms: u64,
        ) -> Result<AutofillFillOk, AutofillError> {
            AutofillControl::fill(self, token, entry_id, now_ms)
        }
    }

    impl AutofillControl for SpyAutofill {
        fn unlock(
            &self,
            dir: &Path,
            password: &str,
            web_domain: &str,
            now_ms: u64,
        ) -> Result<AutofillUnlockOk, AutofillError> {
            self.inner.unlock(dir, password, web_domain, now_ms)
        }

        fn fill(
            &self,
            token: &str,
            entry_id: &str,
            now_ms: u64,
        ) -> Result<AutofillFillOk, AutofillError> {
            self.inner.fill(token, entry_id, now_ms)
        }

        fn cancel(&self, token: &str) {
            self.inner.cancel(token);
        }

        fn cancel_active(&self) {
            self.cancel_active_calls.fetch_add(1, Ordering::SeqCst);
            self.inner.cancel_active();
        }
    }

    struct Harness {
        _tmp: TempDir,
        dir: PathBuf,
        service: VaultService,
        bio: Arc<FakeBiometric>,
        clip: Arc<FakeClipboard>,
        clock: FakeClock,
        system: Arc<FakeSystem>,
        autofill: Arc<SpyAutofill>,
    }

    impl Harness {
        fn new() -> Self {
            let tmp = tempdir().unwrap();
            let dir = tmp.path().to_path_buf();
            let clock = FakeClock::new(0);
            let bio = Arc::new(FakeBiometric::default());
            let clip = Arc::new(FakeClipboard::default());
            let system = Arc::new(FakeSystem::default());
            let autofill = Arc::new(SpyAutofill::new());
            let service = VaultService::new(
                dir.clone(),
                Arc::new(clock.clone()),
                bio.clone(),
                clip.clone(),
                fixed_kdf(),
            )
            .with_system(system.clone())
            .with_autofill(autofill.clone());
            Self {
                _tmp: tmp,
                dir,
                service,
                bio,
                clip,
                clock,
                system,
                autofill,
            }
        }

        fn create(&self) {
            self.service.create_vault(MASTER).unwrap();
        }

        fn save_sample(&self, title: &str) -> EntryMeta {
            self.service
                .save_entry(entry_input(
                    None,
                    title,
                    "budi",
                    "sandi-rahasia",
                    "catatan",
                ))
                .unwrap()
        }
    }

    fn entry_input(
        id: Option<&str>,
        title: &str,
        username: &str,
        password: &str,
        notes: &str,
    ) -> EntryInput {
        EntryInput {
            id: id.map(str::to_string),
            kind: EntryKind::Login,
            title: title.to_string(),
            username: username.to_string(),
            password: password.to_string(),
            notes: notes.to_string(),
            url: String::new(),
            favorite: false,
            totp: Default::default(),
            tags: Vec::new(),
            card: None,
        }
    }

    fn entry_input_lengkap(
        id: Option<&str>,
        title: &str,
        username: &str,
        password: &str,
        notes: &str,
        url: &str,
        favorite: bool,
    ) -> EntryInput {
        let mut input = entry_input(id, title, username, password, notes);
        input.url = url.to_string();
        input.favorite = favorite;
        input
    }

    fn card_input(title: &str, notes: &str) -> EntryInput {
        let mut input = entry_input(None, title, "", "", notes);
        input.kind = EntryKind::Card;
        input.card = Some(CardFields {
            holder: "Budi Santoso".to_string(),
            number: "4111 1111 1111 1111".to_string(),
            expiry: "12/30".to_string(),
            security_code: "123".to_string(),
        });
        input
    }

    fn note_input(title: &str, notes: &str) -> EntryInput {
        let mut input = entry_input(None, title, "", "", notes);
        input.kind = EntryKind::Note;
        input
    }

    fn login_with_url(title: &str, username: &str, password: &str, url: &str) -> EntryInput {
        let mut input = entry_input(None, title, username, password, "");
        input.url = url.to_string();
        input
    }

    fn pending_token(h: &Harness) -> Option<String> {
        h.service
            .lock_pending_import()
            .as_ref()
            .map(|pending| pending.token.clone())
    }

    fn backup_dari_vault(master_password: &str, vault: Vault) -> String {
        let cost = KdfCost {
            m_cost_kib: KDF_FLOOR_M_KIB,
            t_cost: KDF_FLOOR_T,
            p_cost: 1,
        };
        let (envelope, dek) = Envelope::create(master_password, cost, &mut OsRandom).unwrap();
        envelope
            .seal_payload(&dek, &vault, &mut OsRandom)
            .unwrap()
            .to_json()
            .unwrap()
    }

    fn backup_entry(
        id: &str,
        title: &str,
        username: &str,
        password: &str,
        updated_at: Option<u64>,
    ) -> Entry {
        Entry {
            id: id.to_string(),
            kind: EntryKind::Login,
            title: title.to_string(),
            username: username.to_string(),
            password: password.to_string(),
            notes: String::new(),
            url: String::new(),
            favorite: false,
            created_at: Some(0),
            updated_at,
            password_changed_at: Some(0),
            totp: None,
            tags: Vec::new(),
            card: None,
            password_history: Vec::new(),
        }
    }

    fn backup_skema2_dengan_satu_entri() -> String {
        let h = Harness::new();
        h.create();
        h.save_sample("Lama");
        let envelope = Envelope::from_json(&h.service.export_backup(MASTER).unwrap()).unwrap();
        let (mut vault, dek) = envelope.unlock(MASTER).unwrap();
        vault.schema = 2;
        envelope
            .seal_payload(&dek, &vault, &mut OsRandom)
            .unwrap()
            .to_json()
            .unwrap()
    }

    fn source_backup(master_password: &str, entries: &[(&str, &str, &str)]) -> String {
        let h = Harness::new();
        h.service.create_vault(master_password).unwrap();
        for (title, username, password) in entries {
            h.service
                .save_entry(entry_input(None, title, username, password, ""))
                .unwrap();
        }
        h.service.export_backup(master_password).unwrap()
    }

    fn expect_err<T: std::fmt::Debug>(
        result: Result<T, CommandError>,
        code: &str,
    ) -> CommandError {
        let error = result.expect_err("hasil seharusnya galat");
        assert_eq!(error.code, code);
        error
    }

    fn all_options(length: usize) -> PasswordOptions {
        PasswordOptions {
            length,
            lowercase: true,
            uppercase: true,
            digits: true,
            symbols: true,
        }
    }

    fn passphrase_is_words(phrase: &str, count: usize, wordlist: &[&str]) -> bool {
        if count == 0 {
            return phrase.is_empty();
        }
        for word in wordlist {
            let Some(rest) = phrase.strip_prefix(word) else {
                continue;
            };
            if count == 1 {
                if rest.is_empty() {
                    return true;
                }
            } else if let Some(rest) = rest.strip_prefix('-') {
                if passphrase_is_words(rest, count - 1, wordlist) {
                    return true;
                }
            }
        }
        false
    }

    #[test]
    fn status_awal_terkunci_tanpa_brankas() {
        let h = Harness::new();
        let status = h.service.status();
        assert_eq!(
            status,
            StatusView {
                has_vault: false,
                unlocked: false,
                biometric_unlock: false,
            }
        );
        assert_eq!(
            serde_json::to_value(&status).unwrap(),
            json!({"hasVault": false, "unlocked": false, "biometricUnlock": false})
        );
    }

    #[test]
    fn create_vault_membuat_vault_json_tanpa_cadangan_dan_langsung_terbuka() {
        let h = Harness::new();
        let status = h.service.create_vault(MASTER).unwrap();
        assert_eq!(
            status,
            StatusView {
                has_vault: true,
                unlocked: true,
                biometric_unlock: false,
            }
        );
        assert!(h.dir.join(VAULT_FILE).is_file());
        assert!(!h.dir.join(BACKUP_FILE).exists());
        assert!(!h.dir.join("vault.tmp").exists());

        let envelope =
            Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap()).unwrap();
        assert_eq!(envelope.kdf.m_cost_kib, KDF_FLOOR_M_KIB);
        assert_eq!(envelope.kdf.t_cost, KDF_FLOOR_T);
        assert_eq!(envelope.kdf.p_cost, 1);
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap(), Vec::<EntryMeta>::new());
    }

    #[test]
    fn create_vault_kedua_mengembalikan_already_exists() {
        let h = Harness::new();
        h.create();
        let error = expect_err(h.service.create_vault(MASTER), "ALREADY_EXISTS");
        assert_eq!(error.message, "Brankas sudah ada.");
        assert!(h.dir.join(VAULT_FILE).is_file());
    }

    #[test]
    fn create_vault_kedua_tidak_mengubah_berkas_dan_tidak_mengganggu_sesi() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        let vault_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();

        let error = expect_err(h.service.create_vault(MASTER), "ALREADY_EXISTS");
        assert_eq!(error.message, "Brankas sudah ada.");
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), vault_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);

        let status = h.service.status();
        assert!(status.has_vault);
        assert!(status.unlocked);
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().len(), 1);
    }

    #[test]
    fn create_vault_bersamaan_hanya_satu_sukses_tanpa_tulis_ulang() {
        let tmp = tempdir().unwrap();
        let dir = tmp.path().to_path_buf();
        let service = Arc::new(VaultService::new(
            dir.clone(),
            Arc::new(FakeClock::new(0)),
            Arc::new(FakeBiometric::default()),
            Arc::new(FakeClipboard::default()),
            fixed_kdf(),
        ));
        let barrier = Arc::new(Barrier::new(2));
        let results: Vec<_> = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..2)
                .map(|_| {
                    let service = Arc::clone(&service);
                    let barrier = Arc::clone(&barrier);
                    scope.spawn(move || {
                        barrier.wait();
                        service.create_vault(MASTER)
                    })
                })
                .collect();
            handles
                .into_iter()
                .map(|handle| handle.join().unwrap())
                .collect()
        });

        let successes = results.iter().filter(|result| result.is_ok()).count();
        let already_exists = results
            .iter()
            .filter(|result| matches!(result, Err(error) if error.code == "ALREADY_EXISTS"))
            .count();
        assert_eq!((successes, already_exists), (1, 1));

        assert!(Envelope::from_json(&fs::read_to_string(dir.join(VAULT_FILE)).unwrap()).is_some());
        assert!(!dir.join(BACKUP_FILE).exists());
        assert!(!dir.join("vault.tmp").exists());
        let status = service.status();
        assert!(status.has_vault);
        assert!(status.unlocked);
    }

    #[test]
    fn create_vault_kata_sandi_11_karakter_ditolak_tanpa_berkas_dan_tetap_terkunci() {
        let h = Harness::new();
        let short = "a".repeat(11);
        let error = expect_err(h.service.create_vault(&short), "INVALID_MASTER_PASSWORD");
        assert_eq!(
            error.message,
            "Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi."
        );
        assert!(!h.dir.join(VAULT_FILE).exists());
        assert!(!h.dir.join(BACKUP_FILE).exists());
        assert_eq!(fs::read_dir(&h.dir).unwrap().count(), 0);
        let status = h.service.status();
        assert!(!status.has_vault);
        assert!(!status.unlocked);
        expect_err(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc), "LOCKED");
    }

    #[test]
    fn create_vault_gagal_tulis_mengunci_sesi_dan_storage_failed() {
        let h = Harness::new();
        fs::create_dir(h.dir.join("vault.tmp")).unwrap();
        let error = expect_err(h.service.create_vault(MASTER), "STORAGE_FAILED");
        assert_eq!(error.message, "Gagal menyimpan brankas.");
        let status = h.service.status();
        assert!(!status.has_vault);
        assert!(!status.unlocked);
        assert!(!h.dir.join(VAULT_FILE).exists());
        assert!(!h.dir.join(BACKUP_FILE).exists());

        fs::remove_dir(h.dir.join("vault.tmp")).unwrap();
        let status = h.service.create_vault(MASTER).unwrap();
        assert!(status.has_vault);
        assert!(status.unlocked);
    }

    #[test]
    fn lock_lalu_unlock_benar_dan_salah() {
        let h = Harness::new();
        h.create();
        h.service.lock().unwrap();
        assert_eq!(
            h.service.status(),
            StatusView {
                has_vault: true,
                unlocked: false,
                biometric_unlock: false,
            }
        );
        expect_err(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc), "LOCKED");
        expect_err(h.service.search_entries("bank", EntryFilter::All, EntrySort::TitleAsc), "LOCKED");

        let error = expect_err(h.service.unlock(WRONG_MASTER), "INVALID_CREDENTIALS");
        assert_eq!(error.message, "Kata sandi induk salah atau berkas rusak.");
        assert!(!h.service.status().unlocked);

        let result = h.service.unlock(MASTER).unwrap();
        assert_eq!(
            serde_json::to_value(&result).unwrap(),
            json!({"restoredFromBackup": false})
        );
        assert_eq!(
            result,
            UnlockResult {
                restored_from_backup: false,
            }
        );
        assert!(h.service.status().unlocked);
        assert!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());
    }

    #[test]
    fn unlock_di_direktori_kosong_mengembalikan_not_found() {
        let h = Harness::new();
        let error = expect_err(h.service.unlock(MASTER), "NOT_FOUND");
        assert_eq!(error.message, "Brankas belum dibuat.");
    }

    #[test]
    fn unlock_memulihkan_primary_dari_cadangan_tanpa_mengubah_cadangan() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        assert!(h.dir.join(BACKUP_FILE).is_file());
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().len(), 1);

        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        fs::write(h.dir.join(VAULT_FILE), "rusak").unwrap();
        h.service.lock().unwrap();

        let result = h.service.unlock(MASTER).unwrap();
        assert_eq!(
            result,
            UnlockResult {
                restored_from_backup: true,
            }
        );
        assert!(h.service.status().unlocked);
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap(), Vec::<EntryMeta>::new());

        let restored =
            Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap()).unwrap();
        let backup = Envelope::from_json(std::str::from_utf8(&backup_before).unwrap()).unwrap();
        assert_eq!(restored, backup);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        assert!(!h.dir.join("vault.tmp").exists());
    }

    #[test]
    fn unlock_cadangan_tetap_sukses_bila_restore_primary_gagal() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        fs::write(h.dir.join(VAULT_FILE), "rusak").unwrap();
        fs::create_dir(h.dir.join("vault.tmp")).unwrap();
        h.service.lock().unwrap();

        let result = h.service.unlock(MASTER).unwrap();
        assert_eq!(
            result,
            UnlockResult {
                restored_from_backup: true,
            }
        );
        assert!(h.service.status().unlocked);
        assert!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());
        assert_eq!(fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap(), "rusak");
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        assert!(h.dir.join("vault.tmp").is_dir());
    }

    #[test]
    fn unlock_kedua_berkas_rusak_mengembalikan_invalid_credentials_generik() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        fs::write(h.dir.join(VAULT_FILE), "rusak").unwrap();
        fs::write(h.dir.join(BACKUP_FILE), "{rusak").unwrap();
        h.service.lock().unwrap();

        let error = expect_err(h.service.unlock(MASTER), "INVALID_CREDENTIALS");
        assert_eq!(error.message, "Kata sandi induk salah atau berkas rusak.");
        let status = h.service.status();
        assert!(status.has_vault);
        assert!(!status.unlocked);
        let error = expect_err(h.service.create_vault(MASTER), "ALREADY_EXISTS");
        assert_eq!(error.message, "Brankas sudah ada.");
    }

    #[test]
    fn enable_biometric_unlock_saat_terkunci_locked_tanpa_memanggil_adapter() {
        let h = Harness::new();
        h.create();
        h.service.lock().unwrap();
        let error = expect_err(h.service.enable_biometric_unlock(), "LOCKED");
        assert_eq!(error.message, "Brankas terkunci.");
        assert_eq!(h.bio.encrypt_call_count(), 0);
        assert_eq!(h.bio.verify_call_count(), 0);
        assert_eq!(h.bio.decrypt_call_count(), 0);
        assert!(!h.dir.join(BIOMETRIC_FILE).exists());
    }

    #[test]
    fn enable_biometric_unlock_saat_terbuka_menulis_berkas_dan_status_true() {
        let h = Harness::new();
        h.create();
        h.service.enable_biometric_unlock().unwrap();

        assert!(h.dir.join(BIOMETRIC_FILE).is_file());
        assert!(!h.dir.join("biometric.tmp").exists());
        let record = read_biometric(&h.dir).unwrap();
        assert_eq!(record.vault_id.len(), 32);
        assert_eq!(record.wrapped_dek, "bio-cipher-1");
        assert_eq!(h.bio.encrypt_call_count(), 1);
        let inputs = h.bio.encrypt_inputs();
        assert_eq!(STANDARD.decode(&inputs[0]).unwrap().len(), 32);

        let raw: Value =
            serde_json::from_str(&fs::read_to_string(h.dir.join(BIOMETRIC_FILE)).unwrap()).unwrap();
        assert_eq!(raw["vaultId"], json!(record.vault_id));
        assert_eq!(raw["wrappedDek"], json!("bio-cipher-1"));
        assert_eq!(
            h.service.status(),
            StatusView {
                has_vault: true,
                unlocked: true,
                biometric_unlock: true,
            }
        );
    }

    #[test]
    fn enable_biometric_unlock_encrypt_gagal_tanpa_berkas() {
        let h = Harness::new();
        h.create();
        h.bio.push_encrypt(Err(()));
        let error = expect_err(h.service.enable_biometric_unlock(), "BIOMETRIC_FAILED");
        assert_eq!(error.message, "Verifikasi sidik jari gagal atau dibatalkan.");
        assert_eq!(h.bio.encrypt_call_count(), 1);
        assert!(!h.dir.join(BIOMETRIC_FILE).exists());
        assert!(!h.service.status().biometric_unlock);
    }

    #[test]
    fn enable_biometric_unlock_gagal_tulis_storage_failed() {
        let h = Harness::new();
        h.create();
        fs::create_dir(h.dir.join("biometric.tmp")).unwrap();
        let error = expect_err(h.service.enable_biometric_unlock(), "STORAGE_FAILED");
        assert_eq!(error.message, "Gagal menyimpan brankas.");
        assert!(!h.dir.join(BIOMETRIC_FILE).exists());
        assert!(!h.service.status().biometric_unlock);

        fs::remove_dir(h.dir.join("biometric.tmp")).unwrap();
        h.service.enable_biometric_unlock().unwrap();
        assert!(h.dir.join(BIOMETRIC_FILE).is_file());
        assert!(h.service.status().biometric_unlock);
    }

    #[test]
    fn lock_lalu_unlock_biometric_sukses() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        h.service.enable_biometric_unlock().unwrap();
        h.service.lock().unwrap();
        assert!(!h.service.status().unlocked);

        let result = h.service.unlock_biometric().unwrap();
        assert_eq!(
            result,
            UnlockResult {
                restored_from_backup: false,
            }
        );
        assert_eq!(h.bio.decrypt_call_count(), 1);
        assert!(h.service.status().unlocked);
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().len(), 1);
    }

    #[test]
    fn unlock_biometric_decrypt_gagal_biometric_failed_dan_kata_sandi_tetap_sukses() {
        let h = Harness::new();
        h.create();
        h.service.enable_biometric_unlock().unwrap();
        h.service.lock().unwrap();
        h.bio.push_decrypt(Err(()));

        let error = expect_err(h.service.unlock_biometric(), "BIOMETRIC_FAILED");
        assert_eq!(error.message, "Verifikasi sidik jari gagal atau dibatalkan.");
        assert!(!h.service.status().unlocked);

        h.service.unlock(MASTER).unwrap();
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn unlock_biometric_tanpa_berkas_biometric_not_enabled() {
        let h = Harness::new();
        let error = expect_err(h.service.unlock_biometric(), "BIOMETRIC_NOT_ENABLED");
        assert_eq!(error.message, "Buka dengan sidik jari belum diaktifkan.");
        assert_eq!(h.bio.decrypt_call_count(), 0);
    }

    #[test]
    fn unlock_biometric_hasil_dek_bukan_32_byte_base64_biometric_failed() {
        let h = Harness::new();
        h.create();
        h.service.enable_biometric_unlock().unwrap();
        h.service.lock().unwrap();

        h.bio.push_decrypt(Ok(STANDARD.encode([0u8; 31])));
        expect_err(h.service.unlock_biometric(), "BIOMETRIC_FAILED");
        assert!(!h.service.status().unlocked);

        h.bio.push_decrypt(Ok("bukan base64!!".to_string()));
        expect_err(h.service.unlock_biometric(), "BIOMETRIC_FAILED");
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn unlock_biometric_vault_id_berbeda_invalid_credentials() {
        let h = Harness::new();
        h.create();
        h.service.enable_biometric_unlock().unwrap();
        h.service.lock().unwrap();
        let mut raw: Value =
            serde_json::from_str(&fs::read_to_string(h.dir.join(BIOMETRIC_FILE)).unwrap()).unwrap();
        raw["vaultId"] = json!("0".repeat(32));
        fs::write(
            h.dir.join(BIOMETRIC_FILE),
            serde_json::to_string(&raw).unwrap(),
        )
        .unwrap();

        assert!(!h.service.status().biometric_unlock);
        let error = expect_err(h.service.unlock_biometric(), "INVALID_CREDENTIALS");
        assert_eq!(error.message, "Kata sandi induk salah atau berkas rusak.");
        assert!(!h.service.status().unlocked);
        assert!(h.service.unlock(MASTER).is_ok());
    }

    #[test]
    fn unlock_biometric_memulihkan_primary_dari_cadangan() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        h.service.enable_biometric_unlock().unwrap();
        h.service.lock().unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        fs::write(h.dir.join(VAULT_FILE), "rusak").unwrap();

        let result = h.service.unlock_biometric().unwrap();
        assert_eq!(
            result,
            UnlockResult {
                restored_from_backup: true,
            }
        );
        assert!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());
        assert!(
            Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap()).is_some()
        );
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
    }

    #[test]
    fn disable_biometric_unlock_menghapus_berkas_dan_status_false() {
        let h = Harness::new();
        h.create();
        h.service.enable_biometric_unlock().unwrap();
        assert!(h.dir.join(BIOMETRIC_FILE).is_file());
        assert!(h.service.status().biometric_unlock);

        h.service.disable_biometric_unlock();
        assert!(!h.dir.join(BIOMETRIC_FILE).exists());
        assert!(read_biometric(&h.dir).is_none());
        assert!(!h.service.status().biometric_unlock);

        h.service.disable_biometric_unlock();
        assert!(!h.service.status().biometric_unlock);
    }

    #[test]
    fn biometric_available_mengikuti_gate() {
        let h = Harness::new();
        assert!(!h.service.biometric_available());

        h.bio.available.store(true, Ordering::SeqCst);
        assert!(h.service.biometric_available());

        h.bio.available.store(false, Ordering::SeqCst);
        assert!(!h.service.biometric_available());
    }

    #[test]
    fn verify_biometric_saat_terkunci_locked_tanpa_prompt() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.lock().unwrap();

        let error = expect_err(h.service.verify_biometric(&meta.id), "LOCKED");
        assert_eq!(error.message, "Brankas terkunci.");
        assert_eq!(h.bio.verify_call_count(), 0);
        expect_err(
            h.service.verify_master_password(&meta.id, MASTER),
            "LOCKED",
        );
    }

    #[test]
    fn verify_biometric_entry_tak_ada_entry_not_found_tanpa_prompt() {
        let h = Harness::new();
        h.create();
        let error = expect_err(h.service.verify_biometric("tidak-ada"), "ENTRY_NOT_FOUND");
        assert_eq!(error.message, "Entri tidak ditemukan.");
        assert_eq!(h.bio.verify_call_count(), 0);
    }

    #[test]
    fn verify_biometric_presence_gagal_biometric_failed_tanpa_izin() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.bio.push_verify(Err(()));

        let error = expect_err(h.service.verify_biometric(&meta.id), "BIOMETRIC_FAILED");
        assert_eq!(error.message, "Verifikasi sidik jari gagal atau dibatalkan.");
        assert_eq!(h.bio.verify_call_count(), 1);

        let update = entry_input(Some(&meta.id), "Bank", "budi", "sandi-baru", "");
        let error = expect_err(h.service.save_entry(update), "VERIFICATION_REQUIRED");
        assert_eq!(error.message, "Verifikasi sidik jari diperlukan.");
    }

    #[test]
    fn verify_biometric_sukses_memberi_izin_ubah_entri() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.verify_biometric(&meta.id).unwrap();
        assert_eq!(h.bio.verify_call_count(), 1);

        let updated = h
            .service
            .save_entry(entry_input(
                Some(&meta.id),
                "Bank Baru",
                "budi2",
                "sandi-baru",
                "catatan",
            ))
            .unwrap();
        assert_eq!(updated.id, meta.id);
        assert_eq!(updated.title, "Bank Baru");
        assert_eq!(updated.username, "budi2");
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().len(), 1);
    }

    #[test]
    fn verify_master_password_salah_invalid_credentials_benar_ok() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");

        let error = expect_err(
            h.service.verify_master_password(&meta.id, WRONG_MASTER),
            "INVALID_CREDENTIALS",
        );
        assert_eq!(error.message, "Kata sandi induk salah atau berkas rusak.");
        let update = entry_input(Some(&meta.id), "Bank", "budi", "sandi-baru", "");
        expect_err(h.service.save_entry(update), "VERIFICATION_REQUIRED");

        h.service.verify_master_password(&meta.id, MASTER).unwrap();
        let updated = h
            .service
            .save_entry(entry_input(
                Some(&meta.id),
                "Bank",
                "budi",
                "sandi-baru",
                "",
            ))
            .unwrap();
        assert_eq!(updated.id, meta.id);
    }

    #[test]
    fn save_entry_baru_muncul_di_list_dan_search() {
        let h = Harness::new();
        h.create();
        let meta = h
            .service
            .save_entry(entry_input(
                None,
                "  Bank  ",
                " budi ",
                "rahasia-bank",
                "catatan",
            ))
            .unwrap();
        assert_eq!(meta.title, "Bank");
        assert_eq!(meta.username, "budi");
        assert!(meta.has_notes);
        assert_eq!(meta.id.len(), 32);

        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap(), vec![meta.clone()]);
        assert_eq!(h.service.search_entries("bank", EntryFilter::All, EntrySort::TitleAsc).unwrap(), vec![meta.clone()]);
        assert_eq!(h.service.search_entries("BUDI", EntryFilter::All, EntrySort::TitleAsc).unwrap(), vec![meta.clone()]);
        assert!(h.service.search_entries("tidak-ada", EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());
        assert!(h.service.search_entries("rahasia-bank", EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());
        assert!(h.service.search_entries("catatan", EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());
    }

    #[test]
    fn save_entry_id_lama_tanpa_izin_dan_id_tak_ada() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");

        let error = expect_err(
            h.service
                .save_entry(entry_input(Some(&meta.id), "Bank", "budi", "baru", "")),
            "VERIFICATION_REQUIRED",
        );
        assert_eq!(error.message, "Verifikasi sidik jari diperlukan.");
        let error = expect_err(
            h.service.save_entry(entry_input(
                Some("tidak-ada"),
                "Bank",
                "budi",
                "baru",
                "",
            )),
            "ENTRY_NOT_FOUND",
        );
        assert_eq!(error.message, "Entri tidak ditemukan.");
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap(), vec![meta]);
    }

    #[test]
    fn save_entry_gagal_tulis_storage_failed_tanpa_ubah_memori_atau_disk() {
        let h = Harness::new();
        h.create();
        let first = h.save_sample("Bank");
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        fs::create_dir(h.dir.join("vault.tmp")).unwrap();

        let error = expect_err(
            h.service
                .save_entry(entry_input(None, "Surel", "sari", "rahasia-surel", "")),
            "STORAGE_FAILED",
        );
        assert_eq!(error.message, "Gagal menyimpan brankas.");
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap(), vec![first.clone()]);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        assert!(h.dir.join("vault.tmp").is_dir());

        fs::remove_dir(h.dir.join("vault.tmp")).unwrap();
        let second = h.save_sample("Surel");
        assert_ne!(second.id, first.id);
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().len(), 2);

        h.service.lock().unwrap();
        h.service.unlock(MASTER).unwrap();
        let reopened = h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap();
        assert_eq!(reopened.len(), 2);
        assert!(reopened.iter().any(|meta| meta.id == first.id));
        assert!(reopened.iter().any(|meta| meta.id == second.id));
    }

    #[test]
    fn favorit_bisa_diubah_tanpa_verifikasi_dan_tersimpan() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        assert!(!meta.favorite);

        let updated = h.service.set_favorite(&meta.id, true).unwrap();
        assert!(updated.favorite);
        assert_eq!(
            h.service.list_entries(EntryFilter::Favorite, EntrySort::TitleAsc).unwrap()[0].id,
            meta.id
        );
        expect_err(h.service.set_favorite("tidak-ada", true), "ENTRY_NOT_FOUND");

        h.service.lock().unwrap();
        h.service.unlock(MASTER).unwrap();
        let listed = h.service.list_entries(EntryFilter::Favorite, EntrySort::TitleAsc).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, meta.id);

        let updated = h.service.set_favorite(&meta.id, false).unwrap();
        assert!(!updated.favorite);
        assert!(h.service.list_entries(EntryFilter::Favorite, EntrySort::TitleAsc).unwrap().is_empty());
    }

    #[test]
    fn delete_entry_tanpa_izin_tak_ada_dan_dengan_izin() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");

        let error = expect_err(h.service.delete_entry("tidak-ada"), "ENTRY_NOT_FOUND");
        assert_eq!(error.message, "Entri tidak ditemukan.");
        let error = expect_err(h.service.delete_entry(&meta.id), "VERIFICATION_REQUIRED");
        assert_eq!(error.message, "Verifikasi sidik jari diperlukan.");
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().len(), 1);

        h.service.verify_biometric(&meta.id).unwrap();
        h.service.delete_entry(&meta.id).unwrap();
        assert!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());

        h.service.lock().unwrap();
        h.service.unlock(MASTER).unwrap();
        assert!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());
    }

    #[test]
    fn delete_entry_gagal_tulis_storage_failed_tanpa_ubah_memori_atau_disk() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.verify_biometric(&meta.id).unwrap();
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        fs::create_dir(h.dir.join("vault.tmp")).unwrap();

        let error = expect_err(h.service.delete_entry(&meta.id), "STORAGE_FAILED");
        assert_eq!(error.message, "Gagal menyimpan brankas.");
        assert_eq!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().len(), 1);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);

        fs::remove_dir(h.dir.join("vault.tmp")).unwrap();
        h.service.delete_entry(&meta.id).unwrap();
        assert!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap().is_empty());
    }

    #[test]
    fn unlock_header_kdf_di_bawah_lantai_unsupported_kdf() {
        let h = Harness::new();
        h.create();
        let path = h.dir.join(VAULT_FILE);
        let mut raw: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        raw["kdf"]["mCostKib"] = json!(19_455);
        fs::write(&path, serde_json::to_string(&raw).unwrap()).unwrap();
        h.service.lock().unwrap();

        let error = expect_err(h.service.unlock(MASTER), "UNSUPPORTED_KDF");
        assert_eq!(error.message, "Parameter kunci tidak didukung.");
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn check_session_terkunci_setelah_diam_120_detik() {
        let h = Harness::new();
        h.create();
        h.clock.set(119_999);
        assert!(h.service.check_session().unlocked);
        h.clock.set(120_000);
        let status = h.service.check_session();
        assert!(!status.unlocked);
        assert!(status.has_vault);
        expect_err(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc), "LOCKED");
    }

    #[test]
    fn touch_di_100000_menggeser_batas_diam() {
        let h = Harness::new();
        h.create();
        h.clock.set(100_000);
        assert!(h.service.touch().unlocked);
        h.clock.set(219_999);
        assert!(h.service.check_session().unlocked);
        h.clock.set(220_000);
        assert!(!h.service.check_session().unlocked);
        expect_err(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc), "LOCKED");
    }

    #[test]
    fn on_background_29999_on_foreground_masih_terbuka() {
        let h = Harness::new();
        h.create();
        h.service.on_background();
        h.clock.advance(29_999);
        h.service.on_foreground();
        assert!(h.service.status().unlocked);
        assert!(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).is_ok());
    }

    #[test]
    fn on_background_30000_lalu_check_session_terkunci() {
        let h = Harness::new();
        h.create();
        h.service.on_background();
        h.clock.advance(30_000);
        let status = h.service.check_session();
        assert!(!status.unlocked);
        expect_err(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc), "LOCKED");
    }

    #[test]
    fn lock_membersihkan_papan_klip_hanya_bila_sewa_aktif() {
        let h = Harness::new();
        h.create();
        h.service.copy_generated("rahasia").unwrap();
        h.service.lock().unwrap();
        assert_eq!(h.clip.clears(), 1);
        h.service.lock().unwrap();
        assert_eq!(h.clip.clears(), 1);
    }

    #[test]
    fn on_foreground_setelah_latar_30_detik_mengunci_dan_membersihkan_papan_klip() {
        let h = Harness::new();
        h.create();
        h.service.copy_generated("rahasia").unwrap();
        h.service.on_background();
        assert_eq!(h.clip.clears(), 0);
        h.clock.set(30_000);
        h.service.on_foreground();
        assert_eq!(h.clip.clears(), 1);
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn housekeeping_saat_diam_mengunci_dan_membersihkan_papan_klip() {
        let h = Harness::new();
        h.create();
        h.service.copy_generated("rahasia").unwrap();
        h.clock.set(120_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn kdf_calibrate_tidak_menjalankan_kdf_saat_new() {
        let tmp = tempdir().unwrap();
        let service = VaultService::new(
            tmp.path().to_path_buf(),
            Arc::new(FakeClock::new(0)),
            Arc::new(FakeBiometric::default()),
            Arc::new(FakeClipboard::default()),
            KdfChoice::Calibrate,
        );
        assert!(lock(&service.kdf_cost).is_none());
    }

    #[test]
    fn secret_field_berserialisasi_camel_case() {
        assert_eq!(
            serde_json::to_value(SecretField::Password).unwrap(),
            json!("password")
        );
        assert_eq!(
            serde_json::to_value(SecretField::Notes).unwrap(),
            json!("notes")
        );
        let parsed: SecretField = serde_json::from_value(json!("notes")).unwrap();
        assert_eq!(parsed, SecretField::Notes);
        let parsed: SecretField = serde_json::from_value(json!("password")).unwrap();
        assert_eq!(parsed, SecretField::Password);
    }

    #[test]
    fn reveal_tanpa_izin_verification_required() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");

        let error = expect_err(
            h.service.reveal(&meta.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );
        assert_eq!(error.message, "Verifikasi sidik jari diperlukan.");
        expect_err(
            h.service.reveal(&meta.id, SecretField::Notes),
            "VERIFICATION_REQUIRED",
        );
        expect_err(
            h.service.reveal("tidak-ada", SecretField::Password),
            "ENTRY_NOT_FOUND",
        );
    }

    #[test]
    fn reveal_setelah_verify_biometric_mengembalikan_password_dan_notes() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.verify_biometric(&meta.id).unwrap();

        assert_eq!(
            h.service.reveal(&meta.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        assert_eq!(
            h.service.reveal(&meta.id, SecretField::Notes).unwrap(),
            "catatan"
        );
    }

    #[test]
    fn reveal_setelah_verify_master_password_mengembalikan_password_dan_notes() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        expect_err(
            h.service.verify_master_password(&meta.id, WRONG_MASTER),
            "INVALID_CREDENTIALS",
        );
        expect_err(
            h.service.reveal(&meta.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );

        h.service.verify_master_password(&meta.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&meta.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        assert_eq!(
            h.service.reveal(&meta.id, SecretField::Notes).unwrap(),
            "catatan"
        );
    }

    #[test]
    fn reveal_detik_ke_60_setelah_verifikasi_verification_required() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.verify_biometric(&meta.id).unwrap();
        h.clock.set(59_999);
        assert_eq!(
            h.service.reveal(&meta.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        h.clock.set(60_000);
        let error = expect_err(
            h.service.reveal(&meta.id, SecretField::Notes),
            "VERIFICATION_REQUIRED",
        );
        assert_eq!(error.message, "Verifikasi sidik jari diperlukan.");
    }

    #[test]
    fn reveal_berulang_tidak_memperpanjang_izin() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.verify_biometric(&meta.id).unwrap();
        h.clock.set(50_000);
        assert_eq!(
            h.service.reveal(&meta.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        h.clock.set(60_001);
        expect_err(
            h.service.reveal(&meta.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );
    }

    #[test]
    fn semua_metode_rahasia_saat_terkunci_locked_tanpa_menulis_papan_klip() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.lock().unwrap();

        let error = expect_err(
            h.service.reveal(&meta.id, SecretField::Password),
            "LOCKED",
        );
        assert_eq!(error.message, "Brankas terkunci.");
        expect_err(
            h.service.reveal(&meta.id, SecretField::Notes),
            "LOCKED",
        );
        expect_err(h.service.copy_username(&meta.id), "LOCKED");
        expect_err(h.service.copy_password(&meta.id), "LOCKED");
        expect_err(h.service.copy_url(&meta.id), "LOCKED");
        expect_err(h.service.generate_password(all_options(20)), "LOCKED");
        expect_err(h.service.generate_passphrase(6), "LOCKED");
        expect_err(h.service.copy_generated("abc"), "LOCKED");
        expect_err(h.service.copy_generated(""), "LOCKED");
        assert!(h.clip.writes().is_empty());
        assert_eq!(h.clip.clears(), 0);
    }

    #[test]
    fn perintah_rahasia_setelah_kunci_idle_locked_tanpa_menulis_papan_klip() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.clock.set(120_000);

        expect_err(
            h.service.reveal(&meta.id, SecretField::Password),
            "LOCKED",
        );
        expect_err(h.service.copy_username(&meta.id), "LOCKED");
        expect_err(h.service.copy_password(&meta.id), "LOCKED");
        expect_err(h.service.copy_url(&meta.id), "LOCKED");
        expect_err(h.service.copy_generated("abc"), "LOCKED");
        expect_err(h.service.generate_password(all_options(20)), "LOCKED");
        expect_err(h.service.generate_passphrase(6), "LOCKED");
        assert!(h.clip.writes().is_empty());
        assert_eq!(h.clip.clears(), 0);
    }

    #[test]
    fn copy_username_tanpa_izin_menulis_nama_pengguna_sekali() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");

        h.service.copy_username(&meta.id).unwrap();
        assert_eq!(h.clip.writes(), vec!["budi".to_string()]);
        assert_eq!(h.clip.clears(), 0);
    }

    #[test]
    fn copy_url_tanpa_izin_menulis_url_sekali() {
        let h = Harness::new();
        h.create();
        let meta = h
            .service
            .save_entry(entry_input_lengkap(
                None,
                "Bank",
                "budi",
                "sandi-rahasia",
                "",
                "https://bank.contoh.id/masuk",
                false,
            ))
            .unwrap();

        h.service.copy_url(&meta.id).unwrap();
        assert_eq!(h.clip.writes(), vec!["https://bank.contoh.id/masuk".to_string()]);
        assert_eq!(h.clip.clears(), 0);
    }

    #[test]
    fn copy_url_entri_tanpa_url_invalid_entry_tanpa_menulis() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");

        let error = expect_err(h.service.copy_url(&meta.id), "INVALID_ENTRY");
        assert_eq!(error.message, "Entri ini belum memiliki URL.");
        assert!(h.clip.writes().is_empty());
        assert_eq!(h.clip.clears(), 0);

        let error = expect_err(h.service.copy_url("tidak-ada"), "ENTRY_NOT_FOUND");
        assert_eq!(error.message, "Entri tidak ditemukan.");
        assert!(h.clip.writes().is_empty());
    }

    #[test]
    fn copy_url_write_secret_gagal_clipboard_failed_tanpa_sewa() {
        let h = Harness::new();
        h.create();
        let meta = h
            .service
            .save_entry(entry_input_lengkap(
                None,
                "Bank",
                "budi",
                "sandi-rahasia",
                "",
                "https://bank.contoh.id",
                false,
            ))
            .unwrap();
        h.clip.set_fail_writes(true);

        let error = expect_err(h.service.copy_url(&meta.id), "CLIPBOARD_FAILED");
        assert_eq!(error.message, "Gagal menulis ke papan klip.");
        assert!(h.clip.writes().is_empty());
        h.clock.set(20_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 0);
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn save_entry_url_dan_favorit_ikut_tersimpan_di_urutan_dan_search() {
        let h = Harness::new();
        h.create();
        let zebra = h
            .service
            .save_entry(entry_input_lengkap(
                None,
                "Zebra",
                "zoe",
                "sandi-zebra",
                "",
                "https://zebra.contoh.id/masuk",
                true,
            ))
            .unwrap();
        let alpha = h
            .service
            .save_entry(entry_input_lengkap(
                None,
                "Alpha",
                "ana",
                "sandi-alpha",
                "",
                "https://alpha.contoh.id",
                false,
            ))
            .unwrap();
        assert!(zebra.favorite);
        assert_eq!(zebra.url, "https://zebra.contoh.id/masuk");
        assert!(!alpha.favorite);

        let listed = h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, zebra.id);
        assert_eq!(listed[1].id, alpha.id);
        assert_eq!(listed[0].favorite, true);
        assert_eq!(
            h.service.search_entries("zebra.contoh", EntryFilter::All, EntrySort::TitleAsc).unwrap()[0].id,
            zebra.id
        );
        assert_eq!(
            h.service.search_entries("ALPHA.CONTOH.ID", EntryFilter::All, EntrySort::TitleAsc).unwrap()[0].id,
            alpha.id
        );
    }

    #[test]
    fn copy_password_tanpa_izin_verification_required_tanpa_menulis() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");

        let error = expect_err(h.service.copy_password(&meta.id), "VERIFICATION_REQUIRED");
        assert_eq!(error.message, "Verifikasi sidik jari diperlukan.");
        assert!(h.clip.writes().is_empty());
        assert_eq!(h.clip.clears(), 0);
    }

    #[test]
    fn copy_password_dengan_izin_menulis_kata_sandi_sekali_dan_hasil_unit() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.verify_biometric(&meta.id).unwrap();

        let output: () = h.service.copy_password(&meta.id).unwrap();
        assert_eq!(output, ());
        assert_eq!(h.clip.writes(), vec!["sandi-rahasia".to_string()]);
        assert_eq!(h.clip.clears(), 0);
    }

    #[test]
    fn copy_username_write_secret_gagal_clipboard_failed_tanpa_sewa() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.clip.set_fail_writes(true);

        let error = expect_err(h.service.copy_username(&meta.id), "CLIPBOARD_FAILED");
        assert_eq!(error.message, "Gagal menulis ke papan klip.");
        assert!(h.clip.writes().is_empty());
        h.clock.set(20_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 0);
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn copy_password_write_secret_gagal_clipboard_failed_tanpa_sewa() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.verify_biometric(&meta.id).unwrap();
        h.clip.set_fail_writes(true);

        let error = expect_err(h.service.copy_password(&meta.id), "CLIPBOARD_FAILED");
        assert_eq!(error.message, "Gagal menulis ke papan klip.");
        assert!(h.clip.writes().is_empty());
        h.clock.set(20_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 0);
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn copy_generated_write_secret_gagal_clipboard_failed_tanpa_sewa() {
        let h = Harness::new();
        h.create();
        h.clip.set_fail_writes(true);

        let error = expect_err(h.service.copy_generated("abc"), "CLIPBOARD_FAILED");
        assert_eq!(error.message, "Gagal menulis ke papan klip.");
        assert!(h.clip.writes().is_empty());
        h.clock.set(20_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 0);
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn salin_sukses_sewa_20_detik_dibersihkan_sekali_oleh_housekeeping() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.copy_username(&meta.id).unwrap();

        h.clock.set(19_999);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 0);
        h.clock.set(20_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
        h.clock.set(40_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn salin_kedua_di_detik_ke_5_menggeser_sewa_ke_detik_ke_25() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.copy_username(&meta.id).unwrap();
        h.clock.set(5_000);
        h.service.copy_username(&meta.id).unwrap();

        h.clock.set(20_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 0);
        h.clock.set(25_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
        h.clock.set(45_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
    }

    #[test]
    fn salin_lalu_lock_clear_sekali() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.copy_username(&meta.id).unwrap();

        h.service.lock().unwrap();
        assert_eq!(h.clip.clears(), 1);
        assert!(!h.service.status().unlocked);
        h.service.lock().unwrap();
        assert_eq!(h.clip.clears(), 1);
    }

    #[test]
    fn salin_lalu_latar_30_detik_kembali_terkunci_dan_clear() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.copy_username(&meta.id).unwrap();

        h.service.on_background();
        h.clock.set(30_000);
        h.service.on_foreground();
        assert_eq!(h.clip.clears(), 1);
        assert!(!h.service.status().unlocked);
        assert_eq!(h.clip.clears(), 1);
    }

    #[test]
    fn latar_29_999_detik_tetap_terbuka_tapi_reveal_perlu_verifikasi_dan_housekeeping_clear() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.service.verify_biometric(&meta.id).unwrap();
        h.service.copy_username(&meta.id).unwrap();

        h.service.on_background();
        h.clock.set(29_999);
        h.service.on_foreground();
        assert!(h.service.status().unlocked);
        let error = expect_err(
            h.service.reveal(&meta.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );
        assert_eq!(error.message, "Verifikasi sidik jari diperlukan.");
        assert_eq!(h.clip.clears(), 0);

        h.clock.set(50_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn housekeeping_saat_kunci_idle_dengan_sewa_clear_sekali() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        h.clock.set(100_000);
        h.service.copy_username(&meta.id).unwrap();

        h.clock.set(220_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn housekeeping_tidak_menghapus_papan_klip_yang_sudah_diganti_pengguna() {
        let h = Harness::new();
        h.create();
        h.service.copy_generated("rahasia").unwrap();
        h.clip.set_current("teks lain");

        h.clock.set(20_000);
        h.service.housekeeping();

        assert_eq!(h.clip.clears(), 0);
        assert_eq!(h.clip.current().as_deref(), Some("teks lain"));
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn lock_tidak_menghapus_papan_klip_yang_sudah_diganti_pengguna() {
        let h = Harness::new();
        h.create();
        h.service.copy_generated("rahasia").unwrap();
        h.clip.set_current("teks lain");

        h.service.lock().unwrap();

        assert_eq!(h.clip.clears(), 0);
        assert_eq!(h.clip.current().as_deref(), Some("teks lain"));
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn housekeeping_tetap_membersihkan_bila_papan_klip_tidak_bisa_dibaca() {
        let h = Harness::new();
        h.create();
        h.service.copy_generated("rahasia").unwrap();
        h.clip.set_fail_reads(true);

        h.clock.set(20_000);
        h.service.housekeeping();

        assert_eq!(h.clip.clears(), 1);
        assert_eq!(h.clip.current(), None);
    }

    #[test]
    fn generate_password_20_semua_kelas_panjang_dan_himpunan_karakter() {
        let h = Harness::new();
        h.create();
        let password = h.service.generate_password(all_options(20)).unwrap();
        assert_eq!(password.chars().count(), 20);
        let allowed =
            format!("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789{SYMBOLS}");
        assert!(password.chars().all(|c| allowed.contains(c)));
        assert!(password.chars().any(|c| c.is_ascii_lowercase()));
        assert!(password.chars().any(|c| c.is_ascii_uppercase()));
        assert!(password.chars().any(|c| c.is_ascii_digit()));
        assert!(password.chars().any(|c| SYMBOLS.contains(c)));
    }

    #[test]
    fn generate_password_panjang_11_invalid_entry() {
        let h = Harness::new();
        h.create();
        let error = expect_err(h.service.generate_password(all_options(11)), "INVALID_ENTRY");
        assert_eq!(error.message, "Panjang kata sandi harus 12–128 karakter.");
    }

    #[test]
    fn generate_passphrase_6_enam_kata_dipisah_tanda_hubung() {
        let h = Harness::new();
        h.create();
        let phrase = h.service.generate_passphrase(6).unwrap();
        assert!(passphrase_is_words(&phrase, 6, eff_wordlist()));
        assert!(phrase.chars().all(|c| c.is_ascii_lowercase() || c == '-'));
    }

    #[test]
    fn generate_passphrase_3_invalid_entry() {
        let h = Harness::new();
        h.create();
        let error = expect_err(h.service.generate_passphrase(3), "INVALID_ENTRY");
        assert_eq!(error.message, "Jumlah kata harus 4–12.");
    }

    #[test]
    fn copy_generated_abc_menulis_dan_dibersihkan_di_20_detik() {
        let h = Harness::new();
        h.create();
        h.service.copy_generated("abc").unwrap();
        assert_eq!(h.clip.writes(), vec!["abc".to_string()]);

        h.clock.set(19_999);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 0);
        h.clock.set(20_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
    }

    #[test]
    fn copy_generated_kosong_invalid_entry_tanpa_menulis() {
        let h = Harness::new();
        h.create();
        let error = expect_err(h.service.copy_generated(""), "INVALID_ENTRY");
        assert_eq!(error.message, "Teks yang disalin kosong atau terlalu panjang.");
        assert!(h.clip.writes().is_empty());
        assert_eq!(h.clip.clears(), 0);
    }

    #[test]
    fn copy_generated_batas_1024_karakter_unicode() {
        let h = Harness::new();
        h.create();
        let maximum = "é".repeat(1024);
        h.service.copy_generated(&maximum).unwrap();
        assert_eq!(h.clip.writes(), vec![maximum]);

        let too_long = "é".repeat(1025);
        let error = expect_err(h.service.copy_generated(&too_long), "INVALID_ENTRY");
        assert_eq!(error.message, "Teks yang disalin kosong atau terlalu panjang.");
        assert_eq!(h.clip.writes().len(), 1);

        h.clock.set(20_000);
        h.service.housekeeping();
        assert_eq!(h.clip.clears(), 1);
    }

    fn list_all(h: &Harness) -> Vec<EntryMeta> {
        h.service
            .list_entries(EntryFilter::All, EntrySort::TitleAsc)
            .unwrap()
    }

    #[test]
    fn ganti_kata_sandi_induk_menulis_ulang_pembungkus_dan_cadangan() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        let before = Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap())
            .unwrap();

        h.service.change_master_password(MASTER, NEW_MASTER).unwrap();
        assert!(h.service.status().unlocked);
        assert_eq!(list_all(&h)[0].id, meta.id);

        let after = Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap())
            .unwrap();
        let backup = Envelope::from_json(&fs::read_to_string(h.dir.join(BACKUP_FILE)).unwrap())
            .unwrap();
        assert_eq!(after.vault_id, before.vault_id);
        assert_ne!(after.kdf.salt, before.kdf.salt);
        assert_ne!(after.key_wrap, before.key_wrap);
        assert_eq!(after.payload, before.payload);
        assert_eq!(backup, after);

        h.service.lock().unwrap();
        expect_err(h.service.unlock(MASTER), "INVALID_CREDENTIALS");
        h.service.unlock(NEW_MASTER).unwrap();
        assert_eq!(list_all(&h).len(), 1);
    }

    #[test]
    fn ganti_kata_sandi_menolak_sandi_lama_salah_dan_sandi_baru_lemah() {
        let h = Harness::new();
        h.create();
        let before = fs::read(h.dir.join(VAULT_FILE)).unwrap();

        expect_err(
            h.service.change_master_password(WRONG_MASTER, NEW_MASTER),
            "INVALID_CREDENTIALS",
        );
        expect_err(
            h.service.change_master_password(MASTER, "pendek"),
            "INVALID_MASTER_PASSWORD",
        );
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), before);
        assert!(!h.dir.join(BACKUP_FILE).exists());
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn salah_unlock_tiga_kali_kena_jeda_dua_detik_lalu_pulih() {
        let h = Harness::new();
        h.create();
        h.service.lock().unwrap();

        for _ in 0..3 {
            expect_err(h.service.unlock(WRONG_MASTER), "INVALID_CREDENTIALS");
        }
        let error = expect_err(h.service.unlock(WRONG_MASTER), "TOO_MANY_ATTEMPTS");
        assert_eq!(error.message, "Terlalu banyak percobaan. Coba lagi dalam 2 detik.");
        let error = expect_err(h.service.unlock(MASTER), "TOO_MANY_ATTEMPTS");
        assert_eq!(error.message, "Terlalu banyak percobaan. Coba lagi dalam 2 detik.");

        h.clock.set(1_999);
        expect_err(h.service.unlock(MASTER), "TOO_MANY_ATTEMPTS");
        h.clock.set(2_000);
        h.service.unlock(MASTER).unwrap();
        assert!(h.service.status().unlocked);

        h.service.lock().unwrap();
        expect_err(h.service.unlock(WRONG_MASTER), "INVALID_CREDENTIALS");
        expect_err(h.service.unlock(WRONG_MASTER), "INVALID_CREDENTIALS");
        expect_err(h.service.unlock(WRONG_MASTER), "INVALID_CREDENTIALS");
        let error = expect_err(h.service.unlock(MASTER), "TOO_MANY_ATTEMPTS");
        assert_eq!(error.message, "Terlalu banyak percobaan. Coba lagi dalam 2 detik.");
    }

    #[test]
    fn salah_verifikasi_sandi_di_dalam_brankas_ikut_kena_jeda_dan_direset_saat_benar() {
        let h = Harness::new();
        h.create();
        let meta = h.save_sample("Bank");
        for _ in 0..3 {
            expect_err(
                h.service.verify_master_password(&meta.id, WRONG_MASTER),
                "INVALID_CREDENTIALS",
            );
        }
        expect_err(
            h.service.verify_master_password(&meta.id, MASTER),
            "TOO_MANY_ATTEMPTS",
        );
        h.clock.set(2_000);
        h.service.verify_master_password(&meta.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&meta.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
    }

    #[test]
    fn pengaturan_kunci_otomatis_tersimpan_dan_dipakai_untuk_idle_dan_latar() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        assert_eq!(h.service.lock_settings().unwrap(), VaultSettings::default());

        let custom = VaultSettings {
            idle_lock_ms: 30_000,
            background_grace_ms: 15_000,
        };
        assert_eq!(h.service.save_settings(custom).unwrap(), custom);
        assert_eq!(h.service.lock_settings().unwrap(), custom);
        assert_eq!(h.service.status().unlocked, true);

        let invalid = VaultSettings {
            idle_lock_ms: 10_000,
            background_grace_ms: 15_000,
        };
        expect_err(h.service.save_settings(invalid), "INVALID_ENTRY");
        assert_eq!(h.service.lock_settings().unwrap(), custom);

        h.service.lock().unwrap();
        h.service.unlock(MASTER).unwrap();
        assert_eq!(h.service.lock_settings().unwrap(), custom);

        h.clock.set(10_000);
        h.service.on_background();
        h.clock.set(24_999);
        h.service.on_foreground();
        assert!(h.service.status().unlocked);
        h.service.on_background();
        h.clock.set(39_999);
        h.service.on_foreground();
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn kunci_idle_mengikuti_pengaturan_tersimpan() {
        let h = Harness::new();
        h.create();
        let custom = VaultSettings {
            idle_lock_ms: 60_000,
            background_grace_ms: 15_000,
        };
        h.service.save_settings(custom).unwrap();
        h.clock.set(59_999);
        assert!(h.service.status().unlocked);
        h.clock.set(60_000);
        assert!(!h.service.status().unlocked);
        expect_err(
            h.service.lock_settings(),
            "LOCKED",
        );
    }

    #[test]
    fn saring_favorit_dan_urutkan_judul_atau_terakhir_diubah() {
        let h = Harness::new();
        h.create();
        let zebra = h.service.save_entry(entry_input_lengkap(
            None, "Zebra", "b", "Sandi-Kuat!2026", "", "", false,
        )).unwrap();
        h.clock.set(10);
        let apel = h.service.save_entry(entry_input_lengkap(
            None, "apel", "a", "Sandi-Kuat!2026", "", "", true,
        )).unwrap();
        h.clock.set(20);
        let beta = h.service.save_entry(entry_input_lengkap(
            None, "Beta", "c", "Sandi-Lain#2026", "", "", false,
        )).unwrap();

        let ids = |metas: Vec<EntryMeta>| -> Vec<String> {
            metas.into_iter().map(|meta| meta.id).collect()
        };
        assert_eq!(
            ids(h.service.list_entries(EntryFilter::All, EntrySort::TitleAsc).unwrap()),
            [apel.id.clone(), beta.id.clone(), zebra.id.clone()]
        );
        assert_eq!(
            ids(h.service.list_entries(EntryFilter::All, EntrySort::TitleDesc).unwrap()),
            [apel.id.clone(), zebra.id.clone(), beta.id.clone()]
        );
        assert_eq!(
            ids(h.service.list_entries(EntryFilter::All, EntrySort::UpdatedDesc).unwrap()),
            [beta.id.clone(), apel.id.clone(), zebra.id.clone()]
        );
        assert_eq!(
            ids(h.service.list_entries(EntryFilter::Favorite, EntrySort::TitleAsc).unwrap()),
            [apel.id.clone()]
        );
        assert_eq!(
            ids(h.service.search_entries("a", EntryFilter::Favorite, EntrySort::TitleAsc).unwrap()),
            [apel.id.clone()]
        );
        assert!(h.service.search_entries("zebra", EntryFilter::Favorite, EntrySort::TitleAsc).unwrap().is_empty());
    }

    #[test]
    fn totp_lewat_service_butuh_verifikasi_dan_menghitung_kode() {
        let h = Harness::new();
        h.create();
        let mut input = entry_input(None, "Surel", "budi", "rahasia-bank", "");
        input.totp = TotpChange::Set(TotpInput {
            secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ".to_string(),
            algorithm: "SHA1".to_string(),
            digits: 6,
            period: 30,
        });
        let meta = h.service.save_entry(input).unwrap();
        assert!(meta.has_totp);
        h.clock.set(59_000);
        expect_err(h.service.entry_totp(&meta.id), "VERIFICATION_REQUIRED");
        h.service.verify_biometric(&meta.id).unwrap();
        let view = h.service.entry_totp(&meta.id).unwrap();
        assert_eq!(view.code, "287082");
        assert_eq!(view.seconds_remaining, 1);
        assert_eq!(
            serde_json::to_value(&view).unwrap(),
            json!({"code": "287082", "secondsRemaining": 1})
        );

        let plain = h.save_sample("Tanpa 2FA");
        h.service.verify_biometric(&plain.id).unwrap();
        expect_err(h.service.entry_totp(&plain.id), "INVALID_ENTRY");
    }

    #[test]
    fn buku_periksa_menandai_lemah_dipakai_ulang_dan_basi() {
        let h = Harness::new();
        h.create();
        h.service.save_entry(entry_input(None, "Lemah", "a", "abc123", "")).unwrap();
        h.service.save_entry(entry_input(None, "Kembar A", "a", "Sandi-Bersama!2026", "")).unwrap();
        h.service.save_entry(entry_input(None, "Kembar B", "b", "Sandi-Bersama!2026", "")).unwrap();
        let report = h.service.health_report().unwrap();
        assert_eq!(report.total, 3);
        let weak: Vec<&str> = report.weak.iter().map(|item| item.title.as_str()).collect();
        assert_eq!(weak, ["Lemah"]);
        let reused: Vec<&str> = report.reused.iter().map(|item| item.title.as_str()).collect();
        assert_eq!(reused, ["Kembar A", "Kembar B"]);
        assert!(report.stale.is_empty());

        h.clock.set(STALE_PASSWORD_DAYS * MS_PER_DAY + 1);
        h.service.lock().unwrap();
        h.service.unlock(MASTER).unwrap();
        let report = h.service.health_report().unwrap();
        let stale: Vec<&str> = report.stale.iter().map(|item| item.title.as_str()).collect();
        assert_eq!(stale, ["Lemah", "Kembar A", "Kembar B"]);

        h.service.lock().unwrap();
        expect_err(h.service.health_report(), "LOCKED");
    }

    #[test]
    fn ekspor_cadangan_berisi_envelope_dan_pulihkan_menimpa_isi_serta_mematikan_sidik_jari() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        expect_err(h.service.export_backup(WRONG_MASTER), "INVALID_CREDENTIALS");
        expect_err(h.service.export_backup("pendek"), "INVALID_CREDENTIALS");
        let exported = h.service.export_backup(MASTER).unwrap();
        assert!(Envelope::from_json(&exported).is_some());
        assert_eq!(exported, fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap());

        let h2 = Harness::new();
        h2.create();
        h2.save_sample("Lain");
        h2.service.enable_biometric_unlock().unwrap();
        assert!(read_biometric(&h2.dir).is_some());

        expect_err(
            h2.service
                .restore_backup(&exported, WRONG_MASTER, RestoreMode::Replace),
            "INVALID_CREDENTIALS",
        );
        assert_eq!(list_all(&h2)[0].title, "Lain");
        assert!(read_biometric(&h2.dir).is_some());

        let outcome = h2
            .service
            .restore_backup(&exported, MASTER, RestoreMode::Replace)
            .unwrap();
        assert_eq!(
            outcome,
            RestoreOutcome::Replace {
                status: StatusView {
                    has_vault: true,
                    unlocked: true,
                    biometric_unlock: false,
                },
            }
        );
        assert!(read_biometric(&h2.dir).is_none());
        assert_eq!(list_all(&h2)[0].title, "Bank");
        assert_eq!(fs::read_to_string(h2.dir.join(VAULT_FILE)).unwrap(), exported);
        assert_eq!(fs::read_to_string(h2.dir.join(BACKUP_FILE)).unwrap(), exported);

        h2.service.lock().unwrap();
        h2.service.unlock(MASTER).unwrap();
        assert_eq!(list_all(&h2)[0].title, "Bank");
    }

    #[test]
    fn pulihkan_salah_sandi_kena_jeda_dan_tidak_menimpa_brankas() {
        let h = Harness::new();
        h.create();
        h.save_sample("Sumber");
        let exported = h.service.export_backup(MASTER).unwrap();

        let h2 = Harness::new();
        h2.create();
        h2.save_sample("Lain");
        let primary_before = fs::read_to_string(h2.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read_to_string(h2.dir.join(BACKUP_FILE)).unwrap();

        for _ in 0..3 {
            expect_err(
                h2.service
                    .restore_backup(&exported, WRONG_MASTER, RestoreMode::Replace),
                "INVALID_CREDENTIALS",
            );
        }
        let error = expect_err(
            h2.service
                .restore_backup(&exported, MASTER, RestoreMode::Replace),
            "TOO_MANY_ATTEMPTS",
        );
        assert_eq!(
            error.message,
            "Terlalu banyak percobaan. Coba lagi dalam 2 detik."
        );
        assert_eq!(
            fs::read_to_string(h2.dir.join(VAULT_FILE)).unwrap(),
            primary_before
        );
        assert_eq!(
            fs::read_to_string(h2.dir.join(BACKUP_FILE)).unwrap(),
            backup_before
        );
        assert_eq!(list_all(&h2)[0].title, "Lain");

        h2.clock.set(2_000);
        h2.service
            .restore_backup(&exported, MASTER, RestoreMode::Replace)
            .unwrap();
        assert_eq!(list_all(&h2)[0].title, "Sumber");
    }

    #[test]
    fn pulihkan_menutup_sewa_papan_klip_lama_tanpa_menghapus_teks_pengguna() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        let exported = h.service.export_backup(MASTER).unwrap();

        let h2 = Harness::new();
        h2.create();
        h2.service.copy_generated("rahasia-lama").unwrap();
        h2.service
            .restore_backup(&exported, MASTER, RestoreMode::Replace)
            .unwrap();
        assert_eq!(h2.clip.clears(), 1);
        assert_eq!(h2.clip.current(), None);
        h2.service.lock().unwrap();
        assert_eq!(h2.clip.clears(), 1);

        let h3 = Harness::new();
        h3.create();
        h3.service.copy_generated("rahasia-lama").unwrap();
        h3.clip.set_current("teks pengguna");
        h3.service
            .restore_backup(&exported, MASTER, RestoreMode::Replace)
            .unwrap();
        assert_eq!(h3.clip.clears(), 0);
        assert_eq!(h3.clip.current().as_deref(), Some("teks pengguna"));
    }

    #[test]
    fn pulihkan_menolak_berkas_rusak_terlalu_besar_atau_bukan_envelope() {
        let h = Harness::new();
        h.create();
        expect_err(
            h.service
                .restore_backup("bukan json", MASTER, RestoreMode::Replace),
            "INVALID_BACKUP",
        );
        assert_eq!(
            expect_err(
                h.service
                    .restore_backup("{}", MASTER, RestoreMode::Replace),
                "INVALID_BACKUP",
            )
            .message,
            "Berkas cadangan tidak valid."
        );
        let too_big = "x".repeat(BACKUP_MAX_BYTES + 1);
        expect_err(
            h.service
                .restore_backup(&too_big, MASTER, RestoreMode::Replace),
            "INVALID_BACKUP",
        );
        let mut tampered = Envelope::from_json(&h.service.export_backup(MASTER).unwrap()).unwrap();
        tampered.payload.ciphertext = "AAAA".to_string();
        expect_err(
            h.service.restore_backup(
                &tampered.to_json().unwrap(),
                MASTER,
                RestoreMode::Replace,
            ),
            "INVALID_BACKUP",
        );
        assert!(h.service.status().unlocked);
    }

    #[test]
    fn ekspor_dan_pulihkan_butuh_status_tertentu() {
        let h = Harness::new();
        expect_err(h.service.export_backup(MASTER), "LOCKED");
        expect_err(
            h.service
                .restore_backup("{}", MASTER, RestoreMode::Replace),
            "INVALID_BACKUP",
        );
    }

    #[test]
    fn copy_secret_dan_reveal_semua_field_sesuai_jenis_entri() {
        let h = Harness::new();
        h.create();
        let login = h.save_sample("Bank");
        let card = h.service.save_entry(card_input("Kartu", "catatan kartu")).unwrap();
        let note = h
            .service
            .save_entry(note_input("Catatan", "isi catatan"))
            .unwrap();

        let err = expect_err(
            h.service.copy_secret(&login.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );
        assert_eq!(err.message, "Verifikasi sidik jari diperlukan.");
        assert!(h.clip.writes().is_empty());

        h.service.verify_master_password(&login.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&login.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        assert_eq!(
            h.service.reveal(&login.id, SecretField::Notes).unwrap(),
            "catatan"
        );
        let err = expect_err(
            h.service.reveal(&login.id, SecretField::CardNumber),
            "INVALID_ENTRY",
        );
        assert_eq!(err.message, "Rahasia ini tidak tersedia untuk entri tersebut.");
        h.service.copy_secret(&login.id, SecretField::Password).unwrap();
        assert_eq!(h.clip.writes(), vec!["sandi-rahasia".to_string()]);
        assert_eq!(h.clip.clears(), 0);
        assert!(h.service.copy_secret(&login.id, SecretField::CardNumber).is_err());
        assert_eq!(h.clip.writes().len(), 1);

        h.service.verify_master_password(&card.id, MASTER).unwrap();
        let fields = [
            (SecretField::CardHolder, "Budi Santoso"),
            (SecretField::CardNumber, "4111111111111111"),
            (SecretField::CardExpiry, "12/30"),
            (SecretField::CardSecurityCode, "123"),
            (SecretField::Notes, "catatan kartu"),
        ];
        for (field, expected) in fields {
            assert_eq!(h.service.reveal(&card.id, field).unwrap(), expected);
            h.service.copy_secret(&card.id, field).unwrap();
            assert_eq!(h.clip.current().as_deref(), Some(expected));
        }
        let err = expect_err(
            h.service.reveal(&card.id, SecretField::Password),
            "INVALID_ENTRY",
        );
        assert_eq!(err.message, "Rahasia ini tidak tersedia untuk entri tersebut.");

        h.service.verify_master_password(&note.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&note.id, SecretField::Notes).unwrap(),
            "isi catatan"
        );
        for field in [
            SecretField::Password,
            SecretField::CardNumber,
            SecretField::CardHolder,
        ] {
            expect_err(h.service.reveal(&note.id, field), "INVALID_ENTRY");
        }
    }

    #[test]
    fn entry_history_butuh_izin_dan_hanya_untuk_login() {
        let h = Harness::new();
        h.create();
        let login = h.save_sample("Bank");
        h.service.verify_master_password(&login.id, MASTER).unwrap();
        h.clock.set(5_000);
        let mut update = entry_input(Some(&login.id), "Bank", "budi", "sandi-baru", "catatan");
        update.tags = vec!["Kerja".to_string()];
        h.service.save_entry(update).unwrap();

        h.service.lock().unwrap();
        h.service.unlock(MASTER).unwrap();
        expect_err(
            h.service.entry_history(&login.id),
            "VERIFICATION_REQUIRED",
        );
        h.service.verify_master_password(&login.id, MASTER).unwrap();
        let history = h.service.entry_history(&login.id).unwrap();
        assert_eq!(
            history,
            vec![PasswordHistoryItem {
                password: "sandi-rahasia".to_string(),
                replaced_at: 5_000,
            }]
        );

        let card = h.service.save_entry(card_input("Kartu", "")).unwrap();
        h.service.verify_master_password(&card.id, MASTER).unwrap();
        let err = expect_err(h.service.entry_history(&card.id), "INVALID_ENTRY");
        assert_eq!(err.message, "Rahasia ini tidak tersedia untuk entri tersebut.");

        h.service.lock().unwrap();
        expect_err(h.service.entry_history(&login.id), "LOCKED");
    }

    #[test]
    fn open_site_menormalkan_url_login_dan_meneruskan_ke_gateway() {
        let h = Harness::new();
        h.create();
        let login = h
            .service
            .save_entry(login_with_url("Bank", "budi", "sandi", "contoh.id"))
            .unwrap();
        let card = h.service.save_entry(card_input("Kartu", "")).unwrap();
        let bad_url = h
            .service
            .save_entry(login_with_url("FTP", "u", "p", "ftp://contoh.id"))
            .unwrap();

        h.service.open_site(&login.id).unwrap();
        assert_eq!(h.system.opened_urls(), vec!["https://contoh.id".to_string()]);

        let err = expect_err(h.service.open_site(&card.id), "INVALID_ENTRY");
        assert_eq!(err.message, "Field ini tidak dipakai oleh jenis entri tersebut.");
        let err = expect_err(h.service.open_site(&bad_url.id), "INVALID_ENTRY");
        assert_eq!(err.message, "URL hanya boleh http atau https.");
        assert_eq!(h.system.opened_urls().len(), 1);

        h.system.set_open_fails(true);
        let err = expect_err(h.service.open_site(&login.id), "SITE_OPEN_FAILED");
        assert_eq!(err.message, "Tidak bisa membuka situs.");

        h.service.lock().unwrap();
        let calls = h.system.opened_urls().len();
        expect_err(h.service.open_site(&login.id), "LOCKED");
        assert_eq!(h.system.opened_urls().len(), calls);
    }

    #[test]
    fn open_site_dengan_host_system_selalu_site_open_failed() {
        let tmp = tempdir().unwrap();
        let clock = FakeClock::new(0);
        let service = VaultService::new(
            tmp.path().to_path_buf(),
            Arc::new(clock),
            Arc::new(FakeBiometric::default()),
            Arc::new(FakeClipboard::default()),
            fixed_kdf(),
        );
        service.create_vault(MASTER).unwrap();
        let login = service
            .save_entry(login_with_url("Bank", "budi", "sandi", "contoh.id"))
            .unwrap();
        let err = expect_err(service.open_site(&login.id), "SITE_OPEN_FAILED");
        assert_eq!(err.message, "Tidak bisa membuka situs.");
        assert_eq!(
            service.autofill_status(),
            AutofillStatus {
                available: false,
                enabled: false,
            }
        );
    }

    #[test]
    fn gateway_sistem_autofill_status_pengaturan_dan_bahasa_native() {
        let h = Harness::new();
        h.create();
        h.system.set_status(true, true);
        assert_eq!(
            h.service.autofill_status(),
            AutofillStatus {
                available: true,
                enabled: true,
            }
        );

        h.service.open_autofill_settings().unwrap();
        h.system.set_settings_fails(true);
        let err = expect_err(h.service.open_autofill_settings(), "AUTOFILL_SETTINGS_FAILED");
        assert_eq!(err.message, "Tidak bisa membuka pengaturan isi otomatis.");

        h.service.set_native_language("id").unwrap();
        h.service.set_native_language("en").unwrap();
        for invalid in ["fr", "en-US", "", "ID"] {
            let err = expect_err(h.service.set_native_language(invalid), "INVALID_ENTRY");
            assert_eq!(err.message, "Bahasa tidak dikenal.");
        }
        assert_eq!(h.system.languages(), vec!["id".to_string(), "en".to_string()]);

        h.service.ensure_unlocked().unwrap();
        h.service.lock().unwrap();
        expect_err(h.service.ensure_unlocked(), "LOCKED");
    }

    #[test]
    fn verify_backup_menghitung_skema_sama_tidaknya_dan_tidak_memberi_hibah() {
        let h = Harness::new();
        h.create();
        let bank = h.save_sample("Bank");
        let own_backup = h.service.export_backup(MASTER).unwrap();
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let entries_before = list_all(&h);

        h.service.lock().unwrap();
        expect_err(
            h.service.verify_backup(&own_backup, MASTER),
            "LOCKED",
        );
        h.service.unlock(MASTER).unwrap();

        expect_err(h.service.verify_backup("bukan json", MASTER), "INVALID_BACKUP");
        expect_err(h.service.verify_backup("{}", MASTER), "INVALID_BACKUP");
        let too_big = "x".repeat(BACKUP_MAX_BYTES + 1);
        expect_err(h.service.verify_backup(&too_big, MASTER), "INVALID_BACKUP");

        let checked = h.service.verify_backup(&own_backup, MASTER).unwrap();
        assert_eq!(
            checked,
            BackupCheck {
                entries: 1,
                schema: 3,
                same_vault: true,
            }
        );
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(list_all(&h), entries_before);
        assert!(h.service.status().unlocked);
        assert_eq!(h.clip.writes().len(), 0);
        expect_err(h.service.reveal(&bank.id, SecretField::Password), "VERIFICATION_REQUIRED");

        let other = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
        assert_eq!(
            h.service.verify_backup(&other, NEW_MASTER).unwrap(),
            BackupCheck {
                entries: 1,
                schema: 3,
                same_vault: false,
            }
        );
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);

        let legacy = backup_skema2_dengan_satu_entri();
        assert_eq!(
            h.service.verify_backup(&legacy, MASTER).unwrap(),
            BackupCheck {
                entries: 1,
                schema: 2,
                same_vault: false,
            }
        );
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);

        let base = 10_000;
        h.clock.set(base);
        for _ in 0..3 {
            expect_err(
                h.service.verify_backup(&own_backup, WRONG_MASTER),
                "INVALID_CREDENTIALS",
            );
        }
        let mut expected_delay = 2;
        let mut now = base;
        for _ in 0..5 {
            let error = expect_err(
                h.service.verify_backup(&own_backup, MASTER),
                "TOO_MANY_ATTEMPTS",
            );
            assert_eq!(error.retry_after_seconds, Some(expected_delay));
            now += expected_delay * 1000;
            h.clock.set(now);
            expect_err(
                h.service.verify_backup(&own_backup, WRONG_MASTER),
                "INVALID_CREDENTIALS",
            );
            expected_delay = (expected_delay * 2).min(30);
        }
        let error = expect_err(
            h.service.verify_backup(&own_backup, MASTER),
            "TOO_MANY_ATTEMPTS",
        );
        assert_eq!(error.retry_after_seconds, Some(30));

        h.clock.set(now + 30_000);
        assert!(h.service.verify_backup(&own_backup, MASTER).is_ok());
        expect_err(
            h.service.verify_backup(&own_backup, WRONG_MASTER),
            "INVALID_CREDENTIALS",
        );
        expect_err(
            h.service.verify_backup(&own_backup, WRONG_MASTER),
            "INVALID_CREDENTIALS",
        );
        assert!(h.service.verify_backup(&own_backup, MASTER).is_ok());
        expect_err(
            h.service.verify_backup(&own_backup, WRONG_MASTER),
            "INVALID_CREDENTIALS",
        );
        assert!(h.service.verify_backup(&own_backup, MASTER).is_ok());

        let touched_at = now + 30_000;
        h.clock.set(touched_at + IDLE_LOCK_MS - 10_000);
        assert!(h.service.verify_backup(&own_backup, MASTER).is_ok());
        expect_err(h.service.reveal(&bank.id, SecretField::Password), "VERIFICATION_REQUIRED");
    }

    #[test]
    fn restore_replace_terbuka_mengganti_isi_dan_membersihkan_sesi() {
        let h = Harness::new();
        h.create();
        let local = h.save_sample("Lain");
        h.service.enable_biometric_unlock().unwrap();
        h.service.verify_master_password(&local.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&local.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        h.service.copy_generated("rahasia-klip").unwrap();
        assert_eq!(h.clip.current().as_deref(), Some("rahasia-klip"));
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        let session = h.autofill.start_session(&h.dir, MASTER, "contoh.id", 0);
        assert!(!session.entries.is_empty());
        let backup = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
        let source_vault_id = Envelope::from_json(&backup).unwrap().vault_id;

        let outcome = h
            .service
            .restore_backup(&backup, NEW_MASTER, RestoreMode::Replace)
            .unwrap();
        assert_eq!(
            outcome,
            RestoreOutcome::Replace {
                status: StatusView {
                    has_vault: true,
                    unlocked: true,
                    biometric_unlock: false,
                },
            }
        );
        assert_eq!(item_titles(&h), vec!["Sumber"]);
        assert!(read_biometric(&h.dir).is_none());
        assert_eq!(h.clip.clears(), 1);
        assert_eq!(h.clip.current(), None);
        assert!(pending_token(&h).is_none());
        expect_err(
            h.service.apply_import(&preview.token, NEW_MASTER),
            "IMPORT_SESSION_EXPIRED",
        );
        assert_eq!(h.autofill.cancel_active_count(), 1);
        assert!(matches!(
            h.autofill.try_fill(&session.token, &session.entries[0].id, 0),
            Err(AutofillError::SessionExpired)
        ));
        let restored = list_all(&h).remove(0);
        expect_err(
            h.service.reveal(&restored.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );
        let stored = Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap())
            .unwrap();
        assert_eq!(stored.vault_id, source_vault_id);
        h.service.lock().unwrap();
        h.service.unlock(NEW_MASTER).unwrap();
        h.service.verify_master_password(&restored.id, NEW_MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&restored.id, SecretField::Password).unwrap(),
            "sandi-sumber"
        );
    }

    #[test]
    fn restore_replace_terkunci_memakai_kunci_cadangan_dan_menghitung_jeda() {
        let h = Harness::new();
        h.create();
        h.save_sample("Lain");
        h.service.enable_biometric_unlock().unwrap();
        let backup = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
        let source_vault_id = Envelope::from_json(&backup).unwrap().vault_id;
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        h.service.lock().unwrap();

        for _ in 0..3 {
            expect_err(
                h.service
                    .restore_backup(&backup, WRONG_MASTER, RestoreMode::Replace),
                "INVALID_CREDENTIALS",
            );
        }
        let error = expect_err(
            h.service
                .restore_backup(&backup, NEW_MASTER, RestoreMode::Replace),
            "TOO_MANY_ATTEMPTS",
        );
        assert_eq!(error.retry_after_seconds, Some(2));
        assert!(!h.service.status().unlocked);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        assert!(read_biometric(&h.dir).is_some());

        h.clock.set(2_000);
        let outcome = h
            .service
            .restore_backup(&backup, NEW_MASTER, RestoreMode::Replace)
            .unwrap();
        assert_eq!(
            outcome,
            RestoreOutcome::Replace {
                status: StatusView {
                    has_vault: true,
                    unlocked: true,
                    biometric_unlock: false,
                },
            }
        );
        assert_eq!(item_titles(&h), vec!["Sumber"]);
        assert!(read_biometric(&h.dir).is_none());
        let stored = Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap())
            .unwrap();
        assert_eq!(stored.vault_id, source_vault_id);
        h.service.lock().unwrap();
        h.service.unlock(NEW_MASTER).unwrap();
        h.service.verify_master_password(&list_all(&h)[0].id, NEW_MASTER).unwrap();
        assert_eq!(
            h.service
                .reveal(&list_all(&h)[0].id, SecretField::Password)
                .unwrap(),
            "sandi-sumber"
        );
    }

    #[test]
    fn restore_replace_tulis_gagal_tidak_mengubah_brankas_atau_sesi() {
        let h = Harness::new();
        h.create();
        let local = h.save_sample("Lain");
        h.service.enable_biometric_unlock().unwrap();
        h.service.verify_master_password(&local.id, MASTER).unwrap();
        h.service.copy_generated("rahasia-klip").unwrap();
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        let session = h.autofill.start_session(&h.dir, MASTER, "contoh.id", 0);
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        let backup = source_backup(NEW_MASTER, &[("Sumber", "sari", "sandi-sumber")]);
        fs::create_dir(h.dir.join("vault.tmp")).unwrap();

        let error = expect_err(
            h.service
                .restore_backup(&backup, NEW_MASTER, RestoreMode::Replace),
            "STORAGE_FAILED",
        );
        assert_eq!(error.message, "Gagal menyimpan brankas.");
        assert_eq!(item_titles(&h), vec!["Lain"]);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        assert!(read_biometric(&h.dir).is_some());
        assert!(h.service.status().biometric_unlock);
        assert_eq!(
            h.service.reveal(&local.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        assert_eq!(h.autofill.cancel_active_count(), 0);
        assert_eq!(
            h.autofill
                .try_fill(&session.token, &local.id, 0)
                .unwrap()
                .password,
            "sandi-rahasia"
        );
        assert_eq!(h.clip.clears(), 0);
        assert_eq!(h.clip.current().as_deref(), Some("rahasia-klip"));

        fs::remove_dir(h.dir.join("vault.tmp")).unwrap();
    }

    #[test]
    fn restore_merge_menambah_memperbarui_dan_mempertahankan_identitas() {
        let h = Harness::new();
        h.create();
        let update = h.save_sample("Update");
        h.service.verify_master_password(&update.id, MASTER).unwrap();
        h.clock.set(10_000);
        h.service
            .save_entry(entry_input(
                Some(&update.id),
                "Update",
                "budi",
                "lokal-baru",
                "catatan",
            ))
            .unwrap();
        let tetap = h.save_sample("Tetap");
        h.service.enable_biometric_unlock().unwrap();
        let bio_before = fs::read(h.dir.join(BIOMETRIC_FILE)).unwrap();
        h.service.verify_master_password(&update.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&update.id, SecretField::Password).unwrap(),
            "lokal-baru"
        );
        h.service.copy_generated("rahasia-klip").unwrap();
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        let session = h.autofill.start_session(&h.dir, MASTER, "contoh.id", 10_000);
        let before = Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap())
            .unwrap();
        let backup = backup_dari_vault(
            NEW_MASTER,
            Vault {
                schema: 3,
                entries: vec![
                    backup_entry(
                        &update.id,
                        "Update",
                        "budi",
                        "dari-cadangan",
                        Some(20_000),
                    ),
                    backup_entry(
                        &tetap.id,
                        "Tetap",
                        "budi",
                        "cadangan-kalah",
                        Some(10_000),
                    ),
                    backup_entry(
                        "entri-baru-dari-cadangan",
                        "Tambahan",
                        "sari",
                        "sandi-tambahan",
                        Some(5_000),
                    ),
                ],
                settings: VaultSettings::default(),
            },
        );

        h.clock.set(20_000);
        let outcome = h
            .service
            .restore_backup(&backup, NEW_MASTER, RestoreMode::Merge)
            .unwrap();
        assert_eq!(
            outcome,
            RestoreOutcome::Merge {
                added: 1,
                updated: 1,
                unchanged: 1,
            }
        );
        assert_eq!(item_titles(&h), vec!["Tambahan", "Tetap", "Update"]);
        let after = Envelope::from_json(&fs::read_to_string(h.dir.join(VAULT_FILE)).unwrap())
            .unwrap();
        assert_eq!(after.vault_id, before.vault_id);
        assert_eq!(
            serde_json::to_string(&after.kdf).unwrap(),
            serde_json::to_string(&before.kdf).unwrap()
        );
        assert_eq!(
            serde_json::to_string(&after.key_wrap).unwrap(),
            serde_json::to_string(&before.key_wrap).unwrap()
        );
        assert_ne!(
            serde_json::to_string(&after.payload).unwrap(),
            serde_json::to_string(&before.payload).unwrap()
        );
        assert_eq!(fs::read(h.dir.join(BIOMETRIC_FILE)).unwrap(), bio_before);
        assert!(h.service.status().unlocked);
        assert!(h.service.status().biometric_unlock);
        assert_eq!(h.clip.clears(), 1);
        assert_eq!(h.clip.current(), None);
        assert!(pending_token(&h).is_none());
        expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "IMPORT_SESSION_EXPIRED",
        );
        assert_eq!(h.autofill.cancel_active_count(), 1);
        assert!(matches!(
            h.autofill.try_fill(&session.token, &session.entries[0].id, 20_000),
            Err(AutofillError::SessionExpired)
        ));
        expect_err(
            h.service.reveal(&update.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );
        h.service.verify_master_password(&update.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&update.id, SecretField::Password).unwrap(),
            "dari-cadangan"
        );
        h.service.verify_master_password(&tetap.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&tetap.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        let added_id = meta_titled(&list_all(&h), "Tambahan").id.clone();
        h.service.verify_master_password(&added_id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&added_id, SecretField::Password).unwrap(),
            "sandi-tambahan"
        );
    }

    #[test]
    fn restore_merge_tanpa_perubahan_tidak_menulis_dan_menyentuh_sesi() {
        let h = Harness::new();
        h.create();
        let local = h.save_sample("Lokal");
        h.service.enable_biometric_unlock().unwrap();
        h.service.verify_master_password(&local.id, MASTER).unwrap();
        h.service.copy_generated("rahasia-klip").unwrap();
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        let session = h.autofill.start_session(&h.dir, MASTER, "contoh.id", 0);
        let backup = backup_dari_vault(
            NEW_MASTER,
            Vault {
                schema: 3,
                entries: vec![backup_entry(
                    &local.id,
                    "Lokal",
                    "budi",
                    "cadangan-kalah",
                    Some(0),
                )],
                settings: VaultSettings::default(),
            },
        );
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();

        h.clock.set(110_000);
        let outcome = h
            .service
            .restore_backup(&backup, NEW_MASTER, RestoreMode::Merge)
            .unwrap();
        assert_eq!(
            outcome,
            RestoreOutcome::Merge {
                added: 0,
                updated: 0,
                unchanged: 1,
            }
        );
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        assert_eq!(h.clip.clears(), 1);
        assert_eq!(h.clip.current(), None);
        assert!(pending_token(&h).is_none());
        expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "IMPORT_SESSION_EXPIRED",
        );
        assert_eq!(h.autofill.cancel_active_count(), 1);
        assert!(matches!(
            h.autofill.try_fill(&session.token, &session.entries[0].id, 110_000),
            Err(AutofillError::SessionExpired)
        ));
        expect_err(
            h.service.reveal(&local.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );

        h.clock.set(200_000);
        assert_eq!(list_all(&h).len(), 1);
        h.clock.set(200_000);
        h.service.verify_master_password(&local.id, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&local.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );

        h.clip.set_current("teks pengguna");
        let clears_before = h.clip.clears();
        let outcome = h
            .service
            .restore_backup(&backup, NEW_MASTER, RestoreMode::Merge)
            .unwrap();
        assert_eq!(
            outcome,
            RestoreOutcome::Merge {
                added: 0,
                updated: 0,
                unchanged: 1,
            }
        );
        assert_eq!(h.clip.clears(), clears_before);
        assert_eq!(h.clip.current().as_deref(), Some("teks pengguna"));
    }

    #[test]
    fn restore_merge_ditolak_terkunci_idle_idle_sandi_salah_dan_tulis_gagal() {
        let h = Harness::new();
        h.create();
        h.save_sample("Lokal");
        let backup = source_backup(NEW_MASTER, &[("Tambahan", "sari", "sandi-tambahan")]);
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        h.service.lock().unwrap();
        expect_err(
            h.service
                .restore_backup(&backup, NEW_MASTER, RestoreMode::Merge),
            "LOCKED",
        );
        h.service.unlock(MASTER).unwrap();
        h.clock.set(IDLE_LOCK_MS);
        expect_err(
            h.service
                .restore_backup(&backup, NEW_MASTER, RestoreMode::Merge),
            "LOCKED",
        );
        assert!(!h.service.status().unlocked);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);

        let h = Harness::new();
        h.create();
        let local = h.save_sample("Lokal");
        h.clock.set(1_000);
        h.service.verify_master_password(&local.id, MASTER).unwrap();
        h.service.copy_generated("rahasia-klip").unwrap();
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        let session = h.autofill.start_session(&h.dir, MASTER, "contoh.id", 1_000);
        let backup = backup_dari_vault(
            NEW_MASTER,
            Vault {
                schema: 3,
                entries: vec![backup_entry(
                    "entri-baru",
                    "Tambahan",
                    "sari",
                    "sandi-tambahan",
                    Some(1_000),
                )],
                settings: VaultSettings::default(),
            },
        );
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();

        expect_err(
            h.service
                .restore_backup(&backup, WRONG_MASTER, RestoreMode::Merge),
            "INVALID_CREDENTIALS",
        );
        assert_eq!(item_titles(&h), vec!["Lokal"]);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        assert_eq!(
            h.service.reveal(&local.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        assert_eq!(h.autofill.cancel_active_count(), 0);
        assert_eq!(
            h.autofill
                .try_fill(&session.token, &local.id, 1_000)
                .unwrap()
                .password,
            "sandi-rahasia"
        );
        assert_eq!(h.clip.clears(), 0);
        assert_eq!(h.clip.current().as_deref(), Some("rahasia-klip"));

        expect_err(
            h.service
                .restore_backup(&backup, WRONG_MASTER, RestoreMode::Merge),
            "INVALID_CREDENTIALS",
        );
        expect_err(
            h.service
                .restore_backup(&backup, WRONG_MASTER, RestoreMode::Merge),
            "INVALID_CREDENTIALS",
        );
        let error = expect_err(
            h.service
                .restore_backup(&backup, NEW_MASTER, RestoreMode::Merge),
            "TOO_MANY_ATTEMPTS",
        );
        assert_eq!(error.retry_after_seconds, Some(2));
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);

        h.clock.set(3_000);
        fs::create_dir(h.dir.join("vault.tmp")).unwrap();
        let error = expect_err(
            h.service
                .restore_backup(&backup, NEW_MASTER, RestoreMode::Merge),
            "STORAGE_FAILED",
        );
        assert_eq!(error.message, "Gagal menyimpan brankas.");
        assert_eq!(item_titles(&h), vec!["Lokal"]);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        assert_eq!(h.autofill.cancel_active_count(), 0);
        assert_eq!(h.clip.clears(), 0);
        assert_eq!(
            h.service.reveal(&local.id, SecretField::Password).unwrap(),
            "sandi-rahasia"
        );
        fs::remove_dir(h.dir.join("vault.tmp")).unwrap();

        let outcome = h
            .service
            .restore_backup(&backup, NEW_MASTER, RestoreMode::Merge)
            .unwrap();
        assert_eq!(
            outcome,
            RestoreOutcome::Merge {
                added: 1,
                updated: 0,
                unchanged: 0,
            }
        );
        assert_eq!(item_titles(&h), vec!["Lokal", "Tambahan"]);
        assert!(pending_token(&h).is_none());
        assert_eq!(h.autofill.cancel_active_count(), 1);
        assert_eq!(h.clip.clears(), 1);
        expect_err(
            h.service.reveal(&local.id, SecretField::Password),
            "VERIFICATION_REQUIRED",
        );
    }

    #[test]
    fn preview_import_terkunci_format_dan_penggantian_token() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        h.service.lock().unwrap();
        *h.service.lock_pending_import() = Some(PendingImport {
            token: "token-lama".to_string(),
            entries: Vec::new(),
        });
        expect_err(h.service.preview_import(CSV_NEW), "LOCKED");
        assert!(pending_token(&h).is_none());
        h.service.unlock(MASTER).unwrap();

        let preview = h.service.preview_import(CSV_DUPLIKAT).unwrap();
        assert_eq!(preview.token.len(), 32);
        assert!(preview
            .token
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        assert_eq!(preview.total_rows, 3);
        assert_eq!(preview.importable, 1);
        assert_eq!(preview.duplicates, 1);
        assert_eq!(preview.skipped, 1);
        assert_eq!(preview.totp_skipped, 0);
        assert_eq!(preview.total_rows, preview.importable + preview.duplicates + preview.skipped);
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        {
            let pending = h.service.lock_pending_import();
            let pending = pending.as_ref().unwrap();
            assert_eq!(pending.entries.len(), 1);
            assert_eq!(pending.entries[0].title, "Baru");
        }

        let second = h.service.preview_import(CSV_NEW).unwrap();
        assert_ne!(second.token, preview.token);
        assert_eq!(second.total_rows, 1);
        assert_eq!(second.importable, 1);
        assert_eq!(pending_token(&h).as_deref(), Some(second.token.as_str()));
        expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "IMPORT_SESSION_EXPIRED",
        );
        assert_eq!(pending_token(&h).as_deref(), Some(second.token.as_str()));

        h.service.cancel_import(&second.token);
        expect_err(h.service.preview_import(b""), "IMPORT_EMPTY");
        assert!(pending_token(&h).is_none());
        expect_err(
            h.service.preview_import(b"bukan format impor"),
            "IMPORT_UNSUPPORTED",
        );
        assert!(pending_token(&h).is_none());
        let too_big = vec![b'x'; IMPORT_MAX_BYTES + 1];
        expect_err(h.service.preview_import(&too_big), "IMPORT_TOO_LARGE");
        assert!(pending_token(&h).is_none());

        let third = h.service.preview_import(CSV_NEW).unwrap();
        assert_eq!(pending_token(&h).as_deref(), Some(third.token.as_str()));
        h.clock.set(IDLE_LOCK_MS);
        expect_err(h.service.preview_import(CSV_NEW), "LOCKED");
        assert!(pending_token(&h).is_none());
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn apply_import_token_salah_terkunci_dan_batal_idempoten() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        expect_err(
            h.service.apply_import("token-tidak-ada", MASTER),
            "IMPORT_SESSION_EXPIRED",
        );

        let preview = h.service.preview_import(CSV_NEW).unwrap();
        expect_err(
            h.service.apply_import("token-lain", MASTER),
            "IMPORT_SESSION_EXPIRED",
        );
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        h.service.cancel_import("token-lain");
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        h.service.cancel_import(&preview.token);
        assert!(pending_token(&h).is_none());
        h.service.cancel_import(&preview.token);
        expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "IMPORT_SESSION_EXPIRED",
        );

        let preview2 = h.service.preview_import(CSV_NEW).unwrap();
        h.service.lock().unwrap();
        assert!(pending_token(&h).is_none());
        *h.service.lock_pending_import() = Some(PendingImport {
            token: preview2.token.clone(),
            entries: Vec::new(),
        });
        expect_err(
            h.service.apply_import(&preview2.token, MASTER),
            "LOCKED",
        );
        assert!(pending_token(&h).is_none());

        h.service.unlock(MASTER).unwrap();
        let preview3 = h.service.preview_import(CSV_NEW).unwrap();
        assert_eq!(pending_token(&h).as_deref(), Some(preview3.token.as_str()));
        h.clock.set(IDLE_LOCK_MS);
        expect_err(
            h.service.apply_import(&preview3.token, MASTER),
            "LOCKED",
        );
        assert!(pending_token(&h).is_none());
        assert!(!h.service.status().unlocked);
    }

    #[test]
    fn pending_import_dibuang_saat_kunci_otomatis_dan_latar() {
        let h = Harness::new();
        h.create();
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));

        h.service.on_background();
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        h.clock.set(BACKGROUND_GRACE_MS);
        h.service.on_foreground();
        assert!(pending_token(&h).is_none());
        assert!(!h.service.status().unlocked);

        h.service.unlock(MASTER).unwrap();
        let preview2 = h.service.preview_import(CSV_NEW).unwrap();
        assert_eq!(pending_token(&h).as_deref(), Some(preview2.token.as_str()));
        h.clock.set(BACKGROUND_GRACE_MS + IDLE_LOCK_MS);
        h.service.housekeeping();
        assert!(pending_token(&h).is_none());
        assert!(!h.service.status().unlocked);

        *h.service.lock_pending_import() = Some(PendingImport {
            token: "sisa".to_string(),
            entries: Vec::new(),
        });
        h.service.on_background();
        assert!(pending_token(&h).is_none());
    }

    #[test]
    fn apply_import_sandi_salah_jeda_dan_tulis_gagal_mempertahankan_token() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();

        for _ in 0..3 {
            let error = expect_err(
                h.service.apply_import(&preview.token, WRONG_MASTER),
                "INVALID_CREDENTIALS",
            );
            assert_eq!(error.message, "Kata sandi induk salah atau berkas rusak.");
            assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
            assert_eq!(item_titles(&h), vec!["Bank"]);
        }
        let error = expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "TOO_MANY_ATTEMPTS",
        );
        assert_eq!(error.retry_after_seconds, Some(2));
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));

        h.clock.set(2_000);
        fs::create_dir(h.dir.join("vault.tmp")).unwrap();
        let error = expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "STORAGE_FAILED",
        );
        assert_eq!(error.message, "Gagal menyimpan brankas.");
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        assert_eq!(item_titles(&h), vec!["Bank"]);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        fs::remove_dir(h.dir.join("vault.tmp")).unwrap();

        let result = h.service.apply_import(&preview.token, MASTER).unwrap();
        assert_eq!(
            result,
            ImportResult {
                imported: 1,
                skipped_duplicates: 0,
            }
        );
        assert!(pending_token(&h).is_none());
        assert_eq!(item_titles(&h), vec!["Bank", "Baru"]);
        let metas = list_all(&h);
        let baru = meta_titled(&metas, "Baru").id.clone();
        h.service.verify_master_password(&baru, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&baru, SecretField::Password).unwrap(),
            "kedua"
        );
        expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "IMPORT_SESSION_EXPIRED",
        );
    }

    #[test]
    fn apply_import_menghitung_duplikat_baru_dan_semua_duplikat_tanpa_tulis() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        let preview = h.service.preview_import(CSV_DUA_BARU).unwrap();
        assert_eq!(preview.importable, 2);
        h.service
            .save_entry(entry_input(None, "Baru", "citra", "lokal", ""))
            .unwrap();
        let result = h.service.apply_import(&preview.token, MASTER).unwrap();
        assert_eq!(
            result,
            ImportResult {
                imported: 1,
                skipped_duplicates: 1,
            }
        );
        assert_eq!(item_titles(&h), vec!["Bank", "Baru", "Lain"]);
        assert!(pending_token(&h).is_none());
        let metas = list_all(&h);
        let lain = meta_titled(&metas, "Lain").id.clone();
        h.service.verify_master_password(&lain, MASTER).unwrap();
        assert_eq!(
            h.service.reveal(&lain, SecretField::Password).unwrap(),
            "ketiga"
        );

        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        h.service
            .save_entry(entry_input(None, "Baru", "citra", "lokal", ""))
            .unwrap();
        let primary_before = fs::read(h.dir.join(VAULT_FILE)).unwrap();
        let backup_before = fs::read(h.dir.join(BACKUP_FILE)).unwrap();
        let result = h.service.apply_import(&preview.token, MASTER).unwrap();
        assert_eq!(
            result,
            ImportResult {
                imported: 0,
                skipped_duplicates: 1,
            }
        );
        assert!(pending_token(&h).is_none());
        assert_eq!(item_titles(&h), vec!["Bank", "Baru"]);
        assert_eq!(fs::read(h.dir.join(VAULT_FILE)).unwrap(), primary_before);
        assert_eq!(fs::read(h.dir.join(BACKUP_FILE)).unwrap(), backup_before);
        expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "IMPORT_SESSION_EXPIRED",
        );
    }

    #[test]
    fn change_master_password_membatalkan_autofill_tetapi_menyimpan_impor_tertunda() {
        let h = Harness::new();
        h.create();
        h.save_sample("Bank");
        let preview = h.service.preview_import(CSV_NEW).unwrap();
        let session = h.autofill.start_session(&h.dir, MASTER, "contoh.id", 0);
        assert_eq!(h.autofill.cancel_active_count(), 0);

        h.service
            .change_master_password(MASTER, NEW_MASTER)
            .unwrap();
        assert_eq!(h.autofill.cancel_active_count(), 1);
        assert!(matches!(
            h.autofill.try_fill(&session.token, &session.entries[0].id, 0),
            Err(AutofillError::SessionExpired)
        ));
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));

        expect_err(
            h.service.apply_import(&preview.token, MASTER),
            "INVALID_CREDENTIALS",
        );
        assert_eq!(pending_token(&h).as_deref(), Some(preview.token.as_str()));
        let result = h.service.apply_import(&preview.token, NEW_MASTER).unwrap();
        assert_eq!(
            result,
            ImportResult {
                imported: 1,
                skipped_duplicates: 0,
            }
        );
        assert!(pending_token(&h).is_none());
    }
}
