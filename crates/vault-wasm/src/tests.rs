use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};

use crate::{NativeTestClock, VaultWasm};

const MASTER: &str = "KataSandiInduk!1";
const SALAH: &str = "KataSandiSalah!1";

fn clock() -> Arc<NativeTestClock> {
    Arc::new(NativeTestClock::new(1_000_000))
}

fn throttle_awal() -> Value {
    json!({ "failedAttempts": 0, "throttleUntilMs": 0 })
}

fn host_json(has_vault: bool, envelope: Option<&str>, throttle: &Value) -> String {
    host_json_sync(has_vault, envelope, throttle, None)
}

fn host_json_sync(
    has_vault: bool,
    envelope: Option<&str>,
    throttle: &Value,
    sync_meta: Option<&Value>,
) -> String {
    let candidates: Vec<Value> = envelope
        .map(|envelope_json| vec![json!({ "envelopeJson": envelope_json, "fromBackup": false })])
        .unwrap_or_default();
    json!({
        "hasVault": has_vault,
        "candidates": candidates,
        "throttle": throttle,
        "syncMeta": sync_meta.cloned().unwrap_or(Value::Null),
    })
    .to_string()
}

fn host_kosong() -> String {
    host_json(false, None, &throttle_awal())
}

fn parse(response: &str) -> Value {
    serde_json::from_str(response).expect("respons RPC harus JSON valid")
}

fn input_login() -> Value {
    json!({
        "input": {
            "id": null,
            "kind": "login",
            "title": "GitHub",
            "username": "budi",
            "password": "rahasia123",
            "notes": "",
            "url": "https://github.com",
            "favorite": false,
            "totp": { "action": "keep" },
            "tags": []
        }
    })
}

struct Sesi {
    wasm: VaultWasm,
    clock: Arc<NativeTestClock>,
    envelope: Option<String>,
    throttle: Value,
    sync_meta: Option<Value>,
}

impl Sesi {
    fn baru() -> Self {
        let clock = clock();
        let wasm = VaultWasm::with_clock(clock.clone());
        Self {
            wasm,
            clock,
            envelope: None,
            throttle: throttle_awal(),
            sync_meta: None,
        }
    }

    fn host(&self) -> String {
        host_json_sync(
            self.envelope.is_some(),
            self.envelope.as_deref(),
            &self.throttle,
            self.sync_meta.as_ref(),
        )
    }

    fn persist_write(&mut self, response: &Value) {
        let write = &response["write"];
        if !write.is_object() {
            return;
        }
        if let Some(envelope) = write["envelopeJson"].as_str() {
            self.envelope = Some(envelope.to_string());
        }
        if let Some(meta) = write.get("syncMeta") {
            self.sync_meta = if meta.is_null() {
                None
            } else {
                Some(meta.clone())
            };
        }
    }

    fn commit(&mut self, tx_id: u32) -> Value {
        let response = parse(&self.wasm.commit_write(tx_id, &self.host()));
        self.serap_throttle(&response);
        response
    }

    fn serap_throttle(&mut self, response: &Value) {
        if let Some(throttle) = response.get("throttle") {
            self.throttle = throttle.clone();
        }
    }

    fn call(&mut self, method: &str, args: Value) -> Value {
        let host = self.host();
        let response = parse(&self.wasm.call(method, &args.to_string(), &host));
        self.serap_throttle(&response);
        response
    }

    fn commit_write(&mut self, tx_id: u32, envelope_baru: Option<&str>) -> Value {
        let response = parse(&self.wasm.commit_write(tx_id, &self.host()));
        self.serap_throttle(&response);
        if response["ok"] == true {
            if let Some(envelope) = envelope_baru {
                self.envelope = Some(envelope.to_string());
            }
        }
        response
    }

    fn abort_write(&mut self, tx_id: u32) -> Value {
        let response = parse(&self.wasm.abort_write(tx_id));
        self.serap_throttle(&response);
        response
    }

    fn buat_dan_commit(&mut self) {
        let created = self.call("vault_create", json!({ "masterPassword": MASTER }));
        assert_eq!(created["ok"], true, "vault_create: {created}");
        let tx_id = created["write"]["txId"].as_u64().expect("txId") as u32;
        let envelope = created["write"]["envelopeJson"]
            .as_str()
            .expect("envelopeJson")
            .to_string();
        let committed = self.commit_write(tx_id, Some(&envelope));
        assert_eq!(committed["ok"], true, "commit create: {committed}");
    }

    fn simpan_entri_dan_commit(&mut self) -> String {
        let saved = self.call("entry_save", input_login());
        assert_eq!(saved["ok"], true, "entry_save: {saved}");
        let id = saved["value"]["id"]
            .as_str()
            .expect("id entri")
            .to_string();
        let tx_id = saved["write"]["txId"].as_u64().expect("txId") as u32;
        let envelope = saved["write"]["envelopeJson"]
            .as_str()
            .expect("envelopeJson")
            .to_string();
        let committed = self.commit_write(tx_id, Some(&envelope));
        assert_eq!(committed["ok"], true, "commit entri: {committed}");
        id
    }
}

#[test]
fn create_commit_dan_status_lewat_rpc_json() {
    let mut wasm = VaultWasm::with_clock(clock());

    let created = parse(&wasm.call(
        "vault_create",
        r#"{"masterPassword":"KataSandiInduk!1"}"#,
        &host_kosong(),
    ));
    assert_eq!(created["ok"], true, "vault_create: {created}");
    assert_eq!(
        created["value"],
        json!({ "hasVault": true, "unlocked": false })
    );
    assert_eq!(created["write"]["txId"], 1);
    let envelope_json = created["write"]["envelopeJson"]
        .as_str()
        .expect("envelopeJson")
        .to_string();
    let envelope: Value = serde_json::from_str(&envelope_json).expect("envelope JSON");
    assert_eq!(envelope["format"], 1);
    assert!(envelope["vaultId"].is_string());
    assert_eq!(created["throttle"], throttle_awal());
    assert_eq!(created["clipboardClear"], false);

    let host = host_json(true, Some(&envelope_json), &created["throttle"]);
    let committed = parse(&wasm.commit_write(1, &host));
    assert_eq!(committed["ok"], true, "commit: {committed}");
    assert!(committed.get("value").is_none());
    assert_eq!(committed["clipboardClear"], false);

    let status = parse(&wasm.call("vault_status", "{}", &host));
    assert_eq!(status["ok"], true, "status: {status}");
    assert_eq!(
        status["value"],
        json!({ "hasVault": true, "unlocked": true })
    );
    assert_eq!(status["clipboardClear"], false);
}

#[test]
fn unlock_salah_mengembalikan_error_dan_throttle_bertambah() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    let locked = sesi.call("vault_lock", json!({}));
    assert_eq!(locked["ok"], true);

    let salah = sesi.call("vault_unlock", json!({ "masterPassword": SALAH }));
    assert_eq!(salah["ok"], false);
    assert_eq!(salah["error"]["code"], "INVALID_CREDENTIALS");
    assert_eq!(salah["throttle"]["failedAttempts"], 1);
    assert!(salah["throttle"]["throttleUntilMs"].is_number());
    assert_eq!(salah["clipboardClear"], false);
    assert!(salah.get("value").is_none());

    let status = sesi.call("vault_status", json!({}));
    assert_eq!(
        status["value"],
        json!({ "hasVault": true, "unlocked": false })
    );
}

#[test]
fn method_tidak_dikenal_menghasilkan_error_internal_tanpa_panik() {
    let mut wasm = VaultWasm::with_clock(clock());
    let response = parse(&wasm.call("tidak_ada", "{}", &host_kosong()));
    assert_eq!(response["ok"], false);
    assert_eq!(response["error"]["code"], "INTERNAL");
    assert_eq!(response["error"]["message"], "Terjadi kesalahan internal.");
    assert_eq!(response["throttle"], throttle_awal());
    assert_eq!(response["clipboardClear"], false);
}

#[test]
fn prepare_copy_menghasilkan_teks_dan_commit_write_menolak_tx_id_salah() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    let locked = sesi.call("vault_lock", json!({}));
    assert_eq!(locked["ok"], true);
    let unlocked = sesi.call("vault_unlock", json!({ "masterPassword": MASTER }));
    assert_eq!(unlocked["ok"], true, "unlock: {unlocked}");
    assert_eq!(unlocked["value"]["restoredFromBackup"], false);
    let id = sesi.simpan_entri_dan_commit();

    let verified = sesi.call(
        "verify_master_password",
        json!({ "entryId": id, "password": MASTER }),
    );
    assert_eq!(verified["ok"], true, "verify: {verified}");
    assert_eq!(verified["value"], Value::Null);

    let copied = sesi.call(
        "entry_copy_secret",
        json!({ "entryId": id, "field": "password" }),
    );
    assert_eq!(copied["ok"], true, "copy: {copied}");
    assert_eq!(copied["value"], "rahasia123");
    assert_eq!(copied["clipboardClear"], false);

    let confirmed = sesi.call("confirm_clipboard_write", json!({}));
    assert_eq!(confirmed["ok"], true);
    assert_eq!(confirmed["clipboardClear"], false);

    sesi.clock.advance(21_000);
    let bersih = sesi.call("housekeeping", json!({}));
    assert_eq!(bersih["ok"], true);
    assert_eq!(bersih["clipboardClear"], true);
    assert_eq!(
        bersih["value"],
        json!({ "hasVault": true, "unlocked": true })
    );

    let lagi = sesi.call("housekeeping", json!({}));
    assert_eq!(lagi["clipboardClear"], false);

    let salah = sesi.commit_write(999, None);
    assert_eq!(salah["ok"], false);
    assert_eq!(salah["error"]["code"], "INTERNAL");
    assert_eq!(salah["throttle"]["failedAttempts"], 0);
    assert_eq!(salah["clipboardClear"], false);
}

#[test]
fn export_backup_menyaring_nama_dan_impor_lewat_base64() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    let id = sesi.simpan_entri_dan_commit();

    let open = sesi.call("entry_open_site", json!({ "entryId": id }));
    assert_eq!(open["ok"], true, "open: {open}");
    assert_eq!(open["value"], "https://github.com");

    let copied = sesi.call("generator_copy", json!({ "text": "sandi-baru-123" }));
    assert_eq!(copied["ok"], true, "generator_copy: {copied}");
    assert_eq!(copied["value"], "sandi-baru-123");

    let daftar = sesi.call(
        "entries_list",
        json!({ "filter": "all", "sort": "titleAsc" }),
    );
    assert_eq!(daftar["ok"], true, "entries_list: {daftar}");
    assert_eq!(daftar["value"].as_array().map(Vec::len), Some(1));
    assert_eq!(daftar["value"][0]["title"], "GitHub");

    let export = sesi.call(
        "vault_export_backup",
        json!({ "masterPassword": MASTER, "fileName": "../laporan", "language": "id" }),
    );
    assert_eq!(export["ok"], true, "export: {export}");
    assert_eq!(export["value"]["fileName"], "laporan.json");
    let backup_json = export["value"]["json"]
        .as_str()
        .expect("json cadangan")
        .to_string();
    assert!(serde_json::from_str::<Value>(&backup_json).is_ok());

    let verify = sesi.call(
        "vault_verify_backup",
        json!({ "backupJson": backup_json, "masterPassword": MASTER }),
    );
    assert_eq!(verify["ok"], true, "verify: {verify}");
    assert_eq!(
        verify["value"],
        json!({ "entries": 1, "schema": 4, "sameVault": true })
    );

    let rusak = sesi.call("import_preview", json!({ "bytesBase64": "bukan base64!!" }));
    assert_eq!(rusak["ok"], false);
    assert_eq!(rusak["error"]["code"], "IMPORT_READ_FAILED");
    assert_eq!(rusak["clipboardClear"], false);

    let csv = "title,username,password\nExample,budi,rahasia123\n";
    let preview = sesi.call(
        "import_preview",
        json!({ "bytesBase64": STANDARD.encode(csv) }),
    );
    assert_eq!(preview["ok"], true, "preview: {preview}");
    assert_eq!(preview["value"]["totalRows"], 1);
    assert_eq!(preview["value"]["importable"], 1);
    assert_eq!(preview["value"]["duplicates"], 0);
    let token = preview["value"]["token"].as_str().expect("token").to_string();

    let apply = sesi.call(
        "import_apply",
        json!({ "token": token, "masterPassword": MASTER }),
    );
    assert_eq!(apply["ok"], true, "apply: {apply}");
    assert_eq!(
        apply["value"],
        json!({ "imported": 1, "skippedDuplicates": 0 })
    );
    let tx_id = apply["write"]["txId"].as_u64().expect("txId") as u32;
    let envelope = apply["write"]["envelopeJson"]
        .as_str()
        .expect("envelopeJson");
    let committed = sesi.commit_write(tx_id, Some(envelope));
    assert_eq!(committed["ok"], true, "commit import: {committed}");

    let daftar = sesi.call(
        "entries_list",
        json!({ "filter": "all", "sort": "titleAsc" }),
    );
    assert_eq!(daftar["value"].as_array().map(Vec::len), Some(2));
}

#[test]
fn lifecycle_dan_housekeeping_mengembalikan_core_status() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();

    let tersembunyi = sesi.call("lifecycle", json!({ "hidden": true }));
    assert_eq!(tersembunyi["ok"], true, "lifecycle: {tersembunyi}");
    assert_eq!(
        tersembunyi["value"],
        json!({ "hasVault": true, "unlocked": true })
    );

    let sentuh = sesi.call("session_touch", json!({}));
    assert_eq!(
        sentuh["value"],
        json!({ "hasVault": true, "unlocked": true })
    );
    let cek = sesi.call("session_check", json!({}));
    assert_eq!(cek["value"], json!({ "hasVault": true, "unlocked": true }));

    sesi.clock.advance(31_000);
    let tampil = sesi.call("lifecycle", json!({ "hidden": false }));
    assert_eq!(tampil["ok"], true, "lifecycle: {tampil}");
    assert_eq!(
        tampil["value"],
        json!({ "hasVault": true, "unlocked": false })
    );

    let housekeeping = sesi.call("housekeeping", json!({}));
    assert_eq!(housekeeping["ok"], true);
    assert_eq!(
        housekeeping["value"],
        json!({ "hasVault": true, "unlocked": false })
    );
}

#[test]
fn abort_write_membatalkan_tulisan_tertunda() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    let saved = sesi.call("entry_save", input_login());
    assert_eq!(saved["ok"], true);
    let tx_id = saved["write"]["txId"].as_u64().expect("txId") as u32;

    let aborted = sesi.abort_write(tx_id);
    assert_eq!(aborted["ok"], true);
    assert_eq!(aborted["clipboardClear"], false);
    assert!(aborted.get("throttle").is_some());

    let daftar = sesi.call(
        "entries_list",
        json!({ "filter": "all", "sort": "titleAsc" }),
    );
    assert_eq!(daftar["value"], json!([]));

    let id = sesi.simpan_entri_dan_commit();
    assert!(!id.is_empty());
}

#[test]
fn host_json_rusak_atau_throttle_null_tidak_membuat_panik() {
    let mut sesi = Sesi::baru();
    let rusak = parse(&sesi.wasm.call("vault_status", "{}", "bukan json"));
    assert_eq!(rusak["ok"], false);
    assert_eq!(rusak["error"]["code"], "INTERNAL");
    assert_eq!(rusak["throttle"], throttle_awal());
    assert_eq!(rusak["clipboardClear"], false);

    sesi.buat_dan_commit();
    let locked = sesi.call("vault_lock", json!({}));
    assert_eq!(locked["ok"], true);
    // Host dari IndexedDB boleh mengirim throttleUntilMs null saat belum ada jeda.
    sesi.throttle = json!({ "failedAttempts": 0, "throttleUntilMs": null });
    let unlocked = sesi.call("vault_unlock", json!({ "masterPassword": MASTER }));
    assert_eq!(unlocked["ok"], true, "unlock null throttle: {unlocked}");
    assert_eq!(unlocked["throttle"]["failedAttempts"], 0);

    let argumen_rusak = sesi.call("entry_save", json!({ "salah": true }));
    assert_eq!(argumen_rusak["ok"], false);
    assert_eq!(argumen_rusak["error"]["code"], "INTERNAL");

    let status_rusak = parse(&sesi.wasm.call("vault_status", "bukan json", &sesi.host()));
    assert_eq!(status_rusak["ok"], false);
    assert_eq!(status_rusak["error"]["code"], "INTERNAL");
}

fn aktifkan_sinkron(sesi: &mut Sesi) -> Value {
    let enabled = sesi.call("sync_enable", json!({ "masterPassword": MASTER }));
    assert_eq!(enabled["ok"], true, "sync_enable: {enabled}");
    assert!(
        enabled.get("sync").is_none(),
        "write tidak boleh disertai sync: {enabled}"
    );
    let write = enabled["write"].clone();
    assert!(
        write["envelopeJson"].as_str().is_some_and(|json| json.len() > 10),
        "envelope tertulis: {enabled}"
    );
    assert_eq!(
        write["syncMeta"],
        json!({
            "revision": null,
            "dirty": true,
            "lastSyncedAt": null,
            "baseWrapHash": null,
        })
    );
    sesi.persist_write(&enabled);
    let tx_id = write["txId"].as_u64().expect("txId enable") as u32;
    let committed = sesi.commit(tx_id);
    assert_eq!(committed["ok"], true, "commit enable: {committed}");
    assert_eq!(committed["sync"]["type"], "http", "PUT awal: {committed}");
    assert!(committed.get("write").is_none(), "commit tidak disertai write: {committed}");
    let request = &committed["sync"]["request"];
    assert_eq!(request["method"], "PUT");
    assert!(
        request["path"]
            .as_str()
            .is_some_and(|path| path.starts_with("/api/v1/vault/")),
        "path PUT: {request}"
    );
    assert!(
        request["headers"]["Authorization"]
            .as_str()
            .is_some_and(|value| value.starts_with("Bearer ")),
        "otorisasi PUT: {request}"
    );
    assert!(
        request["body"].as_str().is_some_and(|body| !body.is_empty()),
        "body PUT: {request}"
    );

    let resumed = sesi.call(
        "sync_resume",
        json!({ "reply": { "http": { "status": 201, "body": "{\"revision\":1}" } } }),
    );
    assert_eq!(resumed["ok"], true, "resume 201: {resumed}");
    assert!(resumed.get("sync").is_none(), "201 menghasilkan write: {resumed}");
    assert_eq!(resumed["write"]["syncMeta"]["revision"], 1);
    assert_eq!(resumed["write"]["syncMeta"]["dirty"], false);
    assert!(resumed["write"]["syncMeta"]["baseWrapHash"].is_string());
    sesi.persist_write(&resumed);
    let tx2 = resumed["write"]["txId"].as_u64().expect("txId push") as u32;
    let finished = sesi.commit(tx2);
    assert_eq!(finished["ok"], true, "commit push: {finished}");
    assert_eq!(finished["sync"], json!({ "type": "done", "changed": true }));
    finished
}

#[test]
fn sync_enable_mengembalikan_write_lalu_commit_menghasilkan_request_put() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    let finished = aktifkan_sinkron(&mut sesi);
    assert_eq!(finished["sync"]["type"], "done");
}

#[test]
fn sync_start_tanpa_sync_selesai_done_tanpa_http() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();

    let response = sesi.call("sync_start", json!({}));
    assert_eq!(response["ok"], true, "sync_start: {response}");
    assert_eq!(response["sync"], json!({ "type": "done", "changed": false }));
    assert!(response.get("write").is_none());
    assert!(response["sync"].get("request").is_none());
}

#[test]
fn sync_status_dan_connect_code_membaca_syncmeta_dari_host() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    aktifkan_sinkron(&mut sesi);

    sesi.sync_meta = Some(json!({
        "revision": 7,
        "dirty": true,
        "lastSyncedAt": 1234,
        "baseWrapHash": null,
    }));
    let status = sesi.call("sync_status", json!({}));
    assert_eq!(status["ok"], true, "sync_status: {status}");
    assert!(status.get("sync").is_none());
    assert!(status.get("write").is_none());
    assert_eq!(
        status["value"],
        json!({
            "active": true,
            "revision": 7,
            "dirty": true,
            "lastSyncedAt": 1234,
            "pendingKey": false,
            "needsWrapChoice": false,
        })
    );

    sesi.sync_meta = Some(json!({
        "revision": 1,
        "dirty": false,
        "lastSyncedAt": 1_000_000,
        "baseWrapHash": null,
    }));
    let code = sesi.call("sync_connect_code", json!({ "masterPassword": MASTER }));
    assert_eq!(code["ok"], true, "sync_connect_code: {code}");
    assert!(code.get("sync").is_none());
    let formatted = code["value"].as_str().expect("kode penghubung").to_string();
    let parts: Vec<&str> = formatted.split('.').collect();
    assert_eq!(parts.len(), 3, "format kode: {formatted}");
    assert_eq!(parts[0], "KV1");
    assert_eq!(parts[1].len(), 32);
    assert!(!parts[2].is_empty());

    let wrong = sesi.call("sync_connect_code", json!({ "masterPassword": SALAH }));
    assert_eq!(wrong["ok"], false);
    assert_eq!(wrong["error"]["code"], "INVALID_CREDENTIALS");
    assert_eq!(wrong["throttle"]["failedAttempts"], 1);
}

#[test]
fn sync_join_mengembalikan_ask_password_lalu_meneruskan_dengan_reply_password() {
    let mut sumber = Sesi::baru();
    sumber.buat_dan_commit();
    aktifkan_sinkron(&mut sumber);
    let code_response = sumber.call("sync_connect_code", json!({ "masterPassword": MASTER }));
    assert_eq!(code_response["ok"], true, "kode sumber: {code_response}");
    let code = code_response["value"].as_str().expect("kode").to_string();
    let cloud_envelope = sumber.envelope.clone().expect("envelope sumber");
    let room_id = code.split('.').nth(1).expect("room id").to_string();

    let mut tujuan = Sesi::baru();
    let join = tujuan.call("sync_join_start", json!({ "code": code }));
    assert_eq!(join["ok"], true, "sync_join_start: {join}");
    assert_eq!(join["sync"]["type"], "http");
    let request = &join["sync"]["request"];
    assert_eq!(request["method"], "GET");
    assert_eq!(request["path"], format!("/api/v1/vault/{room_id}"));
    assert!(
        request["headers"]["Authorization"]
            .as_str()
            .is_some_and(|value| value.starts_with("Bearer ")),
        "otorisasi join: {request}"
    );
    assert!(join.get("write").is_none());

    let cloud_body = json!({ "revision": 1, "envelope": cloud_envelope }).to_string();
    let fetched = tujuan.call(
        "sync_resume",
        json!({ "reply": { "http": { "status": 200, "body": cloud_body } } }),
    );
    assert_eq!(fetched["ok"], true, "join fetch: {fetched}");
    assert_eq!(fetched["sync"], json!({ "type": "askPassword" }));
    assert!(fetched.get("write").is_none());

    let joined = tujuan.call("sync_resume", json!({ "reply": { "password": MASTER } }));
    assert_eq!(joined["ok"], true, "join password: {joined}");
    assert!(joined.get("sync").is_none());
    let write = joined["write"].clone();
    assert_eq!(write["syncMeta"]["revision"], 1);
    assert_eq!(write["syncMeta"]["dirty"], false);
    assert!(write["syncMeta"]["baseWrapHash"].is_string());
    tujuan.persist_write(&joined);
    let tx_id = write["txId"].as_u64().expect("txId join") as u32;
    let done = tujuan.commit(tx_id);
    assert_eq!(done["ok"], true, "commit join: {done}");
    assert_eq!(done["sync"], json!({ "type": "done", "changed": true }));

    let status = tujuan.call("sync_status", json!({}));
    assert_eq!(status["ok"], true);
    assert_eq!(status["value"]["active"], true);
    assert_eq!(status["value"]["revision"], 1);
    assert_eq!(status["value"]["dirty"], false);
    let saved = tujuan.call("entry_save", input_login());
    assert_eq!(saved["ok"], true, "entry_save setelah join: {saved}");
}

#[test]
fn sync_submit_reply_salah_bentuk_menghasilkan_error_internal() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    for args in [
        json!({}),
        json!({ "reply": {} }),
        json!({ "reply": { "foo": 1 } }),
        json!({ "reply": { "http": { "status": 500 }, "password": "x" } }),
        json!({ "reply": { "http": { "status": "500", "body": null } } }),
        json!({ "reply": { "wrapChoice": "both" } }),
    ] {
        let response = sesi.call("sync_resume", args.clone());
        assert_eq!(response["ok"], false, "args {args}: {response}");
        assert_eq!(response["error"]["code"], "INTERNAL", "args {args}: {response}");
        assert_eq!(
            response["error"]["message"], "Terjadi kesalahan internal.",
            "args {args}: {response}"
        );
    }
}

#[test]
fn abort_write_membatalkan_alur_sync_tertunda() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    let enabled = sesi.call("sync_enable", json!({ "masterPassword": MASTER }));
    assert_eq!(enabled["ok"], true, "sync_enable: {enabled}");
    let tx_id = enabled["write"]["txId"].as_u64().expect("txId") as u32;

    let aborted = sesi.abort_write(tx_id);
    assert_eq!(aborted["ok"], true, "abort_write: {aborted}");
    let status = sesi.call("sync_status", json!({}));
    assert_eq!(status["value"]["active"], false);
    let started = sesi.call("sync_start", json!({}));
    assert_eq!(started["ok"], true, "sync_start: {started}");
    assert_eq!(started["sync"], json!({ "type": "done", "changed": false }));
}

#[test]
fn sync_detach_local_menghapus_syncmeta() {
    let mut sesi = Sesi::baru();
    sesi.buat_dan_commit();
    aktifkan_sinkron(&mut sesi);

    let detached = sesi.call("sync_detach_local", json!({}));
    assert_eq!(detached["ok"], true, "sync_detach_local: {detached}");
    assert!(detached.get("sync").is_none());
    assert_eq!(detached["write"]["syncMeta"], Value::Null);
    let tx_id = detached["write"]["txId"].as_u64().expect("txId") as u32;
    sesi.persist_write(&detached);
    assert!(sesi.sync_meta.is_none());
    let done = sesi.commit(tx_id);
    assert_eq!(done["ok"], true, "commit detach: {done}");
    assert_eq!(done["sync"], json!({ "type": "done", "changed": true }));
    let status = sesi.call("sync_status", json!({}));
    assert_eq!(status["value"]["active"], false);
    assert_eq!(status["value"]["revision"], Value::Null);
}
