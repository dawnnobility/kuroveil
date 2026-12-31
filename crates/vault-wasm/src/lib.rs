#![forbid(unsafe_code)]

use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use vault_core::PasswordOptions;
use vault_core::envelope::Envelope;
use vault_core::key::OsRandom;
use vault_core::model::{EntryFilter, EntryInput, EntrySort, SecretField, VaultSettings};
use vault_core::throttle::UnlockThrottle;
use vault_engine::{
    Clock, CommandError, Engine, EnvelopeCandidate, HostState, KdfChoice, Prepared, RestoreMode,
    SyncAction, SyncMeta, SyncReply, WrapChoice, sanitize_backup_name,
};
use wasm_bindgen::prelude::*;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

#[cfg(test)]
mod tests;

#[cfg(target_arch = "wasm32")]
struct WasmClock;

#[cfg(target_arch = "wasm32")]
impl Clock for WasmClock {
    fn now_ms(&self) -> u64 {
        js_sys::Date::now() as u64
    }

    fn monotonic_ms(&self) -> u64 {
        performance_now().map_or_else(|| js_sys::Date::now() as u64, |ms| ms as u64)
    }
}

#[cfg(target_arch = "wasm32")]
fn performance_now() -> Option<f64> {
    use wasm_bindgen::{JsCast, JsValue};

    let global = js_sys::global();
    let performance = js_sys::Reflect::get(&global, &JsValue::from_str("performance")).ok()?;
    if !performance.is_object() {
        return None;
    }
    let now = js_sys::Reflect::get(&performance, &JsValue::from_str("now")).ok()?;
    let function = now.dyn_into::<js_sys::Function>().ok()?;
    function.call0(&performance).ok()?.as_f64()
}

#[cfg(not(target_arch = "wasm32"))]
pub struct NativeTestClock {
    now_ms: std::sync::Mutex<u64>,
}

#[cfg(not(target_arch = "wasm32"))]
impl NativeTestClock {
    pub fn new(now_ms: u64) -> Self {
        Self {
            now_ms: std::sync::Mutex::new(now_ms),
        }
    }

    pub fn advance(&self, delta_ms: u64) {
        let mut now = self
            .now_ms
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        *now = now.saturating_add(delta_ms);
    }

    fn read(&self) -> u64 {
        *self
            .now_ms
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl Clock for NativeTestClock {
    fn now_ms(&self) -> u64 {
        self.read()
    }

    fn monotonic_ms(&self) -> u64 {
        self.read()
    }
}

fn build_engine(clock: Arc<dyn Clock>) -> Engine {
    #[cfg(target_arch = "wasm32")]
    let kdf = KdfChoice::Calibrate;
    #[cfg(not(target_arch = "wasm32"))]
    let kdf = KdfChoice::Fixed(vault_core::crypto::KdfCost {
        m_cost_kib: vault_core::constants::KDF_FLOOR_M_KIB,
        t_cost: vault_core::constants::KDF_FLOOR_T,
        p_cost: 1,
    });
    Engine::new(clock, Box::new(OsRandom), kdf)
}

fn default_clock() -> Arc<dyn Clock> {
    #[cfg(target_arch = "wasm32")]
    {
        Arc::new(WasmClock)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        Arc::new(NativeTestClock::new(1_700_000_000_000))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostJson {
    has_vault: bool,
    candidates: Vec<HostCandidate>,
    throttle: HostThrottle,
    #[serde(default)]
    sync_meta: Option<SyncMeta>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostCandidate {
    envelope_json: String,
    from_backup: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HostThrottle {
    failed_attempts: u32,
    throttle_until_ms: Option<u64>,
}

impl HostThrottle {
    fn into_throttle(self) -> Result<UnlockThrottle, serde_json::Error> {
        serde_json::from_value(json!({
            "failedAttempts": self.failed_attempts,
            "throttleUntilMs": self.throttle_until_ms.unwrap_or(0),
        }))
    }
}

struct ParsedHost {
    has_vault: bool,
    candidates: Vec<EnvelopeCandidate>,
    throttle: UnlockThrottle,
    sync_meta: Option<SyncMeta>,
}

fn parse_host(host_json: &str) -> Option<ParsedHost> {
    let host: HostJson = serde_json::from_str(host_json).ok()?;
    let candidates = host
        .candidates
        .into_iter()
        .filter_map(|candidate| {
            let envelope = Envelope::from_json(&candidate.envelope_json)?;
            Some(EnvelopeCandidate {
                envelope,
                from_backup: candidate.from_backup,
            })
        })
        .collect();
    let throttle = host.throttle.into_throttle().ok()?;
    Some(ParsedHost {
        has_vault: host.has_vault,
        candidates,
        throttle,
        sync_meta: host.sync_meta,
    })
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct MasterPasswordArgs {
    master_password: String,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct VerifyMasterPasswordArgs {
    entry_id: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntriesListArgs {
    #[serde(default)]
    filter: EntryFilter,
    #[serde(default)]
    sort: EntrySort,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntriesSearchArgs {
    query: String,
    #[serde(default)]
    filter: EntryFilter,
    #[serde(default)]
    sort: EntrySort,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryIdArgs {
    entry_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryFieldArgs {
    entry_id: String,
    field: SecretField,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UriArgs {
    uri: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntrySaveArgs {
    input: EntryInput,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryFavoriteArgs {
    entry_id: String,
    favorite: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GeneratorPasswordArgs {
    options: PasswordOptions,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WordsArgs {
    words: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsArgs {
    settings: VaultSettings,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct ChangeMasterPasswordArgs {
    current_password: String,
    new_password: String,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct ExportBackupArgs {
    master_password: String,
    file_name: String,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct BackupJsonArgs {
    backup_json: String,
    master_password: String,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct RestoreBackupArgs {
    backup_json: String,
    master_password: String,
    #[zeroize(skip)]
    mode: RestoreMode,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct ImportPreviewArgs {
    bytes_base64: String,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct ImportApplyArgs {
    token: String,
    master_password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenArgs {
    token: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TextArgs {
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LifecycleArgs {
    hidden: bool,
}

#[derive(Deserialize)]
struct NoArgs {}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct CodeArgs {
    code: String,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct CodeMasterPasswordArgs {
    code: String,
    master_password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HttpReplyArgs {
    status: u16,
    body: Option<String>,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SyncReplyArgs {
    #[zeroize(skip)]
    http: Option<HttpReplyArgs>,
    #[zeroize(skip)]
    wrap_choice: Option<WrapChoice>,
    password: Option<String>,
}

impl SyncReplyArgs {
    fn into_reply(mut self) -> Result<SyncReply, CommandError> {
        let count = usize::from(self.http.is_some())
            + usize::from(self.wrap_choice.is_some())
            + usize::from(self.password.is_some());
        if count != 1 {
            return Err(CommandError::internal());
        }
        if let Some(http) = self.http.take() {
            return Ok(SyncReply::Http {
                status: http.status,
                body: http.body,
            });
        }
        if let Some(choice) = self.wrap_choice.take() {
            return Ok(SyncReply::WrapChoice(choice));
        }
        match self.password.take() {
            Some(password) => Ok(SyncReply::Password(password)),
            None => Err(CommandError::internal()),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncResumeArgs {
    reply: SyncReplyArgs,
}

struct WriteJson {
    tx_id: u64,
    envelope_json: String,
}

enum DispatchResult {
    Plain {
        value: Option<Value>,
        write: Option<WriteJson>,
    },
    Sync(SyncAction),
}

fn parse_args<T: DeserializeOwned>(args_json: &str) -> Result<T, CommandError> {
    serde_json::from_str(args_json).map_err(|_| CommandError::internal())
}

fn to_value<T: serde::Serialize>(value: T) -> Result<Value, CommandError> {
    serde_json::to_value(value).map_err(|_| CommandError::internal())
}

fn prepared<T: serde::Serialize>(
    prepared: Prepared<T>,
) -> Result<(Value, Option<WriteJson>), CommandError> {
    match prepared {
        Prepared::Unchanged(value) => Ok((to_value(value)?, None)),
        Prepared::Write(write) => Ok((
            to_value(write.result)?,
            Some(WriteJson {
                tx_id: write.tx_id,
                envelope_json: write.envelope_json,
            }),
        )),
    }
}

fn throttle_value(throttle: &UnlockThrottle) -> Value {
    serde_json::to_value(throttle).unwrap_or(Value::Null)
}

fn success_response(
    value: Option<Value>,
    write: Option<WriteJson>,
    throttle: &UnlockThrottle,
    clipboard_clear: bool,
) -> String {
    let mut body = serde_json::Map::new();
    body.insert("ok".to_string(), Value::Bool(true));
    if let Some(value) = value {
        body.insert("value".to_string(), value);
    }
    if let Some(write) = write {
        body.insert(
            "write".to_string(),
            json!({ "txId": write.tx_id, "envelopeJson": write.envelope_json }),
        );
    }
    body.insert("throttle".to_string(), throttle_value(throttle));
    body.insert("clipboardClear".to_string(), Value::Bool(clipboard_clear));
    Value::Object(body).to_string()
}

fn sync_action_response(
    action: SyncAction,
    throttle: &UnlockThrottle,
    clipboard_clear: bool,
) -> String {
    let mut body = serde_json::Map::new();
    body.insert("ok".to_string(), Value::Bool(true));
    match action {
        SyncAction::Write {
            tx_id,
            envelope_json,
            sync_meta,
        } => {
            let mut write = serde_json::Map::new();
            write.insert("txId".to_string(), json!(tx_id));
            write.insert("envelopeJson".to_string(), Value::String(envelope_json));
            write.insert(
                "syncMeta".to_string(),
                serde_json::to_value(sync_meta).unwrap_or(Value::Null),
            );
            body.insert("write".to_string(), Value::Object(write));
        }
        other => {
            body.insert(
                "sync".to_string(),
                serde_json::to_value(&other).unwrap_or(Value::Null),
            );
        }
    }
    body.insert("throttle".to_string(), throttle_value(throttle));
    body.insert("clipboardClear".to_string(), Value::Bool(clipboard_clear));
    Value::Object(body).to_string()
}

fn error_response(error: CommandError, throttle: &UnlockThrottle, clipboard_clear: bool) -> String {
    let error_value = serde_json::to_value(error).unwrap_or_else(|_| {
        json!({ "code": "INTERNAL", "message": "Terjadi kesalahan internal." })
    });
    let mut body = serde_json::Map::new();
    body.insert("ok".to_string(), Value::Bool(false));
    body.insert("error".to_string(), error_value);
    body.insert("throttle".to_string(), throttle_value(throttle));
    body.insert("clipboardClear".to_string(), Value::Bool(clipboard_clear));
    Value::Object(body).to_string()
}

#[wasm_bindgen]
pub struct VaultWasm {
    engine: Engine,
    last_throttle: UnlockThrottle,
}

#[wasm_bindgen]
impl VaultWasm {
    #[wasm_bindgen(constructor)]
    pub fn new() -> VaultWasm {
        VaultWasm {
            engine: build_engine(default_clock()),
            last_throttle: UnlockThrottle::new(),
        }
    }

    pub fn call(&mut self, method: &str, args_json: &str, host_json: &str) -> String {
        let Some(parsed) = parse_host(host_json) else {
            let clipboard_clear = self.engine.take_clipboard_clear_request();
            return error_response(
                CommandError::internal(),
                &self.last_throttle,
                clipboard_clear,
            );
        };
        let ParsedHost {
            has_vault,
            candidates,
            mut throttle,
            sync_meta,
        } = parsed;
        let result = self.dispatch(
            method,
            args_json,
            has_vault,
            &candidates,
            &mut throttle,
            sync_meta,
        );
        self.last_throttle = throttle.clone();
        let clipboard_clear = self.engine.take_clipboard_clear_request();
        match result {
            Ok(DispatchResult::Plain { value, write }) => {
                success_response(value, write, &throttle, clipboard_clear)
            }
            Ok(DispatchResult::Sync(action)) => {
                sync_action_response(action, &throttle, clipboard_clear)
            }
            Err(error) => error_response(error, &throttle, clipboard_clear),
        }
    }

    #[wasm_bindgen(js_name = commitWrite)]
    pub fn commit_write(&mut self, tx_id: u32, host_json: &str) -> String {
        let Some(parsed) = parse_host(host_json) else {
            let clipboard_clear = self.engine.take_clipboard_clear_request();
            return error_response(
                CommandError::internal(),
                &self.last_throttle,
                clipboard_clear,
            );
        };
        let ParsedHost {
            has_vault,
            candidates,
            mut throttle,
            sync_meta,
        } = parsed;
        let result = {
            let mut host = HostState {
                has_vault,
                candidates: &candidates,
                throttle: &mut throttle,
                sync_meta,
            };
            self.engine.commit_any_write(u64::from(tx_id), &mut host)
        };
        self.last_throttle = throttle.clone();
        let clipboard_clear = self.engine.take_clipboard_clear_request();
        match result {
            Ok(None) => success_response(None, None, &throttle, clipboard_clear),
            Ok(Some(action)) => sync_action_response(action, &throttle, clipboard_clear),
            Err(error) => error_response(error, &throttle, clipboard_clear),
        }
    }

    #[wasm_bindgen(js_name = abortWrite)]
    pub fn abort_write(&mut self, tx_id: u32) -> String {
        self.engine.abort_any_write(u64::from(tx_id));
        let clipboard_clear = self.engine.take_clipboard_clear_request();
        success_response(None, None, &self.last_throttle, clipboard_clear)
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl VaultWasm {
    pub fn with_clock(clock: Arc<dyn Clock>) -> Self {
        Self {
            engine: build_engine(clock),
            last_throttle: UnlockThrottle::new(),
        }
    }
}

impl VaultWasm {
    fn dispatch(
        &mut self,
        method: &str,
        args_json: &str,
        has_vault: bool,
        candidates: &[EnvelopeCandidate],
        throttle: &mut UnlockThrottle,
        sync_meta: Option<SyncMeta>,
    ) -> Result<DispatchResult, CommandError> {
        let mut host = HostState {
            has_vault,
            candidates,
            throttle,
            sync_meta,
        };
        if method.starts_with("sync_") {
            return self.dispatch_sync(method, args_json, &mut host);
        }
        let (value, write) = match method {
            "vault_status" | "session_check" => {
                parse_args::<NoArgs>(args_json)?;
                let status = self.engine.status(has_vault);
                Ok((to_value(status)?, None))
            }
            "vault_create" => {
                let args: MasterPasswordArgs = parse_args(args_json)?;
                prepared(self.engine.create_vault(&args.master_password, &mut host)?)
            }
            "vault_unlock" => {
                let args: MasterPasswordArgs = parse_args(args_json)?;
                let outcome = self.engine.unlock(&args.master_password, &mut host)?;
                Ok((to_value(outcome)?, None))
            }
            "vault_lock" => {
                parse_args::<NoArgs>(args_json)?;
                self.engine.lock()?;
                Ok((Value::Null, None))
            }
            "session_touch" => {
                parse_args::<NoArgs>(args_json)?;
                let status = self.engine.touch(has_vault);
                Ok((to_value(status)?, None))
            }
            "verify_master_password" => {
                let args: VerifyMasterPasswordArgs = parse_args(args_json)?;
                self.engine
                    .verify_master_password(&args.entry_id, &args.password, &mut host)?;
                Ok((Value::Null, None))
            }
            "entries_list" => {
                let args: EntriesListArgs = parse_args(args_json)?;
                let entries = self.engine.list_entries(args.filter, args.sort)?;
                Ok((to_value(entries)?, None))
            }
            "entries_search" => {
                let args: EntriesSearchArgs = parse_args(args_json)?;
                let entries = self
                    .engine
                    .search_entries(&args.query, args.filter, args.sort)?;
                Ok((to_value(entries)?, None))
            }
            "entry_reveal" => {
                let args: EntryFieldArgs = parse_args(args_json)?;
                let secret = self.engine.reveal(&args.entry_id, args.field)?;
                Ok((Value::String(secret), None))
            }
            "entry_history" => {
                let args: EntryIdArgs = parse_args(args_json)?;
                let history = self.engine.entry_history(&args.entry_id)?;
                Ok((to_value(history)?, None))
            }
            "parse_otpauth" => {
                let args: UriArgs = parse_args(args_json)?;
                let parsed = vault_engine::parse_otpauth(&args.uri)?;
                Ok((to_value(parsed)?, None))
            }
            "entry_open_site" => {
                let args: EntryIdArgs = parse_args(args_json)?;
                let url = self.engine.prepare_open_site(&args.entry_id)?;
                Ok((Value::String(url), None))
            }
            "entry_save" => {
                let args: EntrySaveArgs = parse_args(args_json)?;
                prepared(self.engine.save_entry(args.input)?)
            }
            "entry_set_favorite" => {
                let args: EntryFavoriteArgs = parse_args(args_json)?;
                prepared(self.engine.set_favorite(&args.entry_id, args.favorite)?)
            }
            "entry_delete" => {
                let args: EntryIdArgs = parse_args(args_json)?;
                prepared(self.engine.delete_entry(&args.entry_id)?)
            }
            "generator_password" => {
                let args: GeneratorPasswordArgs = parse_args(args_json)?;
                let password = self.engine.generate_password(args.options)?;
                Ok((Value::String(password), None))
            }
            "generator_passphrase" => {
                let args: WordsArgs = parse_args(args_json)?;
                let passphrase = self.engine.generate_passphrase(args.words)?;
                Ok((Value::String(passphrase), None))
            }
            "entry_totp" => {
                let args: EntryIdArgs = parse_args(args_json)?;
                let view = self.engine.entry_totp(&args.entry_id)?;
                Ok((to_value(view)?, None))
            }
            "vault_health" => {
                let report = self.engine.health_report()?;
                Ok((to_value(report)?, None))
            }
            "vault_lock_settings" => {
                let settings = self.engine.lock_settings()?;
                Ok((to_value(settings)?, None))
            }
            "vault_set_settings" => {
                let args: SettingsArgs = parse_args(args_json)?;
                prepared(self.engine.save_settings(args.settings)?)
            }
            "vault_change_master_password" => {
                let args: ChangeMasterPasswordArgs = parse_args(args_json)?;
                prepared(self.engine.prepare_change_master_password(
                    &args.current_password,
                    &args.new_password,
                    &mut host,
                )?)
            }
            "vault_export_backup" => {
                let args: ExportBackupArgs = parse_args(args_json)?;
                let json = self
                    .engine
                    .export_backup(&args.master_password, &mut host)?;
                let file_name = sanitize_backup_name(&args.file_name);
                Ok((json!({ "json": json, "fileName": file_name }), None))
            }
            "vault_verify_backup" => {
                let args: BackupJsonArgs = parse_args(args_json)?;
                let check = self
                    .engine
                    .verify_backup(&args.backup_json, &args.master_password, &mut host)?;
                Ok((to_value(check)?, None))
            }
            "vault_restore_backup" => {
                let args: RestoreBackupArgs = parse_args(args_json)?;
                prepared(self.engine.restore_backup(
                    &args.backup_json,
                    &args.master_password,
                    args.mode,
                    &mut host,
                )?)
            }
            "import_preview" => {
                let args: ImportPreviewArgs = parse_args(args_json)?;
                let bytes = STANDARD
                    .decode(args.bytes_base64.as_bytes())
                    .map_err(|_| CommandError::import_read_failed())?;
                let bytes = Zeroizing::new(bytes);
                let preview = self.engine.preview_import(&bytes)?;
                Ok((to_value(preview)?, None))
            }
            "import_apply" => {
                let args: ImportApplyArgs = parse_args(args_json)?;
                prepared(self.engine.apply_import(
                    &args.token,
                    &args.master_password,
                    &mut host,
                )?)
            }
            "import_cancel" => {
                let args: TokenArgs = parse_args(args_json)?;
                self.engine.cancel_import(&args.token);
                Ok((Value::Null, None))
            }
            "confirm_clipboard_write" => {
                parse_args::<NoArgs>(args_json)?;
                self.engine.confirm_clipboard_write();
                Ok((Value::Null, None))
            }
            "entry_copy_secret" => {
                let args: EntryFieldArgs = parse_args(args_json)?;
                let payload = self
                    .engine
                    .prepare_copy_secret(&args.entry_id, args.field)?;
                Ok((Value::String(payload.as_str().to_string()), None))
            }
            "entry_copy_username" => {
                let args: EntryIdArgs = parse_args(args_json)?;
                let payload = self.engine.prepare_copy_username(&args.entry_id)?;
                Ok((Value::String(payload.as_str().to_string()), None))
            }
            "entry_copy_url" => {
                let args: EntryIdArgs = parse_args(args_json)?;
                let payload = self.engine.prepare_copy_url(&args.entry_id)?;
                Ok((Value::String(payload.as_str().to_string()), None))
            }
            "generator_copy" => {
                let args: TextArgs = parse_args(args_json)?;
                let payload = self.engine.prepare_copy_generated(&args.text)?;
                Ok((Value::String(payload.as_str().to_string()), None))
            }
            "housekeeping" => {
                parse_args::<NoArgs>(args_json)?;
                self.engine.housekeeping();
                let status = self.engine.status(has_vault);
                Ok((to_value(status)?, None))
            }
            "lifecycle" => {
                let args: LifecycleArgs = parse_args(args_json)?;
                if args.hidden {
                    self.engine.on_background();
                } else {
                    self.engine.on_foreground();
                }
                let status = self.engine.status(has_vault);
                Ok((to_value(status)?, None))
            }
            _ => Err(CommandError::internal()),
        }?;
        Ok(DispatchResult::Plain {
            value: Some(value),
            write,
        })
    }

    fn dispatch_sync(
        &mut self,
        method: &str,
        args_json: &str,
        host: &mut HostState<'_>,
    ) -> Result<DispatchResult, CommandError> {
        match method {
            "sync_status" => {
                parse_args::<NoArgs>(args_json)?;
                let status = self.engine.sync_status(host);
                Ok(DispatchResult::Plain {
                    value: Some(to_value(status)?),
                    write: None,
                })
            }
            "sync_connect_code" => {
                let args: MasterPasswordArgs = parse_args(args_json)?;
                let code = self.engine.sync_connect_code(&args.master_password, host)?;
                Ok(DispatchResult::Plain {
                    value: Some(Value::String(code)),
                    write: None,
                })
            }
            "sync_start" => {
                parse_args::<NoArgs>(args_json)?;
                Ok(DispatchResult::Sync(self.engine.sync_start(host)?))
            }
            "sync_enable" => {
                let args: MasterPasswordArgs = parse_args(args_json)?;
                Ok(DispatchResult::Sync(
                    self.engine.sync_enable(&args.master_password, host)?,
                ))
            }
            "sync_join_start" => {
                let args: CodeArgs = parse_args(args_json)?;
                Ok(DispatchResult::Sync(
                    self.engine.sync_join_start(&args.code, host)?,
                ))
            }
            "sync_reconnect_start" => {
                let args: CodeMasterPasswordArgs = parse_args(args_json)?;
                Ok(DispatchResult::Sync(self.engine.sync_reconnect_start(
                    &args.code,
                    &args.master_password,
                    host,
                )?))
            }
            "sync_rotate_start" => {
                let args: MasterPasswordArgs = parse_args(args_json)?;
                Ok(DispatchResult::Sync(
                    self.engine.sync_rotate_start(&args.master_password, host)?,
                ))
            }
            "sync_detach_local" => {
                parse_args::<NoArgs>(args_json)?;
                Ok(DispatchResult::Sync(self.engine.sync_detach_local(host)?))
            }
            "sync_disable_start" => {
                let args: MasterPasswordArgs = parse_args(args_json)?;
                Ok(DispatchResult::Sync(
                    self.engine.sync_disable_start(&args.master_password, host)?,
                ))
            }
            "sync_resume" => {
                let args: SyncResumeArgs = parse_args(args_json)?;
                let reply = args.reply.into_reply()?;
                Ok(DispatchResult::Sync(self.engine.sync_resume(reply, host)?))
            }
            "sync_cancel" => {
                parse_args::<NoArgs>(args_json)?;
                self.engine.sync_cancel();
                Ok(DispatchResult::Plain {
                    value: Some(Value::Null),
                    write: None,
                })
            }
            _ => Err(CommandError::internal()),
        }
    }
}
