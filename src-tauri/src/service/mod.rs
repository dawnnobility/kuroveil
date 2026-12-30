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
mod tests;
