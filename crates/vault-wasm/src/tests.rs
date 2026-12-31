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
    let candidates: Vec<Value> = envelope
        .map(|envelope_json| vec![json!({ "envelopeJson": envelope_json, "fromBackup": false })])
        .unwrap_or_default();
    json!({ "hasVault": has_vault, "candidates": candidates, "throttle": throttle }).to_string()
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
        }
    }

    fn host(&self) -> String {
        host_json(
            self.envelope.is_some(),
            self.envelope.as_deref(),
            &self.throttle,
        )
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
