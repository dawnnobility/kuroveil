use serde_json::{Value, json};

use crate::autofill::{AutofillError, AutofillFillOk, AutofillUnlockOk};

fn unlock_ok_json(ok: &AutofillUnlockOk) -> String {
    let entries: Vec<Value> = ok
        .entries
        .iter()
        .map(|entry| {
            json!({
                "id": entry.id,
                "title": entry.title,
                "username": entry.username,
            })
        })
        .collect();
    json!({
        "ok": true,
        "token": ok.token,
        "entries": entries,
        "siteMismatch": ok.site_mismatch,
    })
    .to_string()
}

fn unlock_error_json(error: &AutofillError) -> String {
    match error {
        AutofillError::InvalidCredentials => json!({"ok": false, "code": "INVALID_CREDENTIALS"}),
        AutofillError::TooManyAttempts(seconds) => {
            json!({"ok": false, "code": "TOO_MANY_ATTEMPTS", "retryAfterSeconds": seconds})
        }
        AutofillError::StorageFailed => json!({"ok": false, "code": "STORAGE_FAILED"}),
        AutofillError::Internal | AutofillError::SessionExpired => {
            json!({"ok": false, "code": "INTERNAL"})
        }
    }
    .to_string()
}

fn fill_ok_json(ok: &AutofillFillOk) -> String {
    json!({
        "ok": true,
        "username": ok.username,
        "password": ok.password,
    })
    .to_string()
}

fn fill_error_json(error: &AutofillError) -> String {
    match error {
        AutofillError::SessionExpired => json!({"ok": false, "code": "SESSION_EXPIRED"}),
        _ => json!({"ok": false, "code": "INTERNAL"}),
    }
    .to_string()
}

#[cfg(target_os = "android")]
mod android {
    use std::panic::{AssertUnwindSafe, catch_unwind};
    use std::path::Path;
    use std::ptr;

    use jni::JNIEnv;
    use jni::objects::{JObject, JString};
    use jni::sys::jstring;
    use zeroize::Zeroizing;

    use super::{fill_error_json, fill_ok_json, unlock_error_json, unlock_ok_json};
    use crate::autofill::{AutofillError, global_autofill};
    use crate::clock::{Clock, SystemClock};

    fn read_required<'local>(
        env: &mut JNIEnv<'local>,
        value: &JString<'local>,
    ) -> Option<String> {
        if value.as_raw().is_null() {
            return None;
        }
        env.get_string(value).ok().map(String::from)
    }

    fn read_optional<'local>(
        env: &mut JNIEnv<'local>,
        value: JObject<'local>,
    ) -> Option<String> {
        if value.as_raw().is_null() {
            return Some(String::new());
        }
        let value = JString::from(value);
        env.get_string(&value).ok().map(String::from)
    }

    fn reply(env: &mut JNIEnv<'_>, payload: String) -> jstring {
        match env.new_string(payload) {
            Ok(text) => text.into_raw(),
            Err(_) => ptr::null_mut(),
        }
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_com_kuroveil_dn_autofill_AutofillBridge_unlock<'local>(
        mut env: JNIEnv<'local>,
        _this: JObject<'local>,
        data_dir: JString<'local>,
        password: JString<'local>,
        web_domain: JObject<'local>,
    ) -> jstring {
        let payload = catch_unwind(AssertUnwindSafe(|| {
            let Some(data_dir) = read_required(&mut env, &data_dir) else {
                return unlock_error_json(&AutofillError::Internal);
            };
            let Some(password) = read_required(&mut env, &password) else {
                return unlock_error_json(&AutofillError::Internal);
            };
            let Some(web_domain) = read_optional(&mut env, web_domain) else {
                return unlock_error_json(&AutofillError::Internal);
            };
            let password = Zeroizing::new(password);
            let now_ms = SystemClock.now_ms();
            let autofill = global_autofill();
            match autofill.unlock(
                Path::new(&data_dir),
                password.as_str(),
                &web_domain,
                now_ms,
            ) {
                Ok(ok) => unlock_ok_json(&ok),
                Err(error) => unlock_error_json(&error),
            }
        }))
        .unwrap_or_else(|_| unlock_error_json(&AutofillError::Internal));
        reply(&mut env, payload)
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_com_kuroveil_dn_autofill_AutofillBridge_fill<'local>(
        mut env: JNIEnv<'local>,
        _this: JObject<'local>,
        token: JString<'local>,
        entry_id: JString<'local>,
    ) -> jstring {
        let payload = catch_unwind(AssertUnwindSafe(|| {
            let Some(token) = read_required(&mut env, &token) else {
                return fill_error_json(&AutofillError::SessionExpired);
            };
            let Some(entry_id) = read_required(&mut env, &entry_id) else {
                return fill_error_json(&AutofillError::Internal);
            };
            let token = Zeroizing::new(token);
            let now_ms = SystemClock.now_ms();
            let autofill = global_autofill();
            match autofill.fill(token.as_str(), &entry_id, now_ms) {
                Ok(ok) => fill_ok_json(&ok),
                Err(error) => fill_error_json(&error),
            }
        }))
        .unwrap_or_else(|_| fill_error_json(&AutofillError::Internal));
        reply(&mut env, payload)
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_com_kuroveil_dn_autofill_AutofillBridge_cancel<'local>(
        mut env: JNIEnv<'local>,
        _this: JObject<'local>,
        token: JString<'local>,
    ) {
        let _ = catch_unwind(AssertUnwindSafe(|| {
            if let Some(token) = read_required(&mut env, &token) {
                let token = Zeroizing::new(token);
                let autofill = global_autofill();
                autofill.cancel(token.as_str());
            }
        }));
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{fill_error_json, fill_ok_json, unlock_error_json, unlock_ok_json};
    use crate::autofill::{AutofillCandidate, AutofillError, AutofillFillOk, AutofillUnlockOk};

    fn parse(raw: String) -> Value {
        serde_json::from_str(&raw).unwrap()
    }

    #[test]
    fn unlock_sukses_memuat_site_mismatch_dan_entri_camel_case() {
        let ok = AutofillUnlockOk {
            token: "token-uji".to_string(),
            entries: vec![AutofillCandidate {
                id: "entri-1".to_string(),
                title: "Bank".to_string(),
                username: "ani".to_string(),
            }],
            site_mismatch: true,
        };
        assert_eq!(
            parse(unlock_ok_json(&ok)),
            json!({
                "ok": true,
                "token": "token-uji",
                "entries": [{"id": "entri-1", "title": "Bank", "username": "ani"}],
                "siteMismatch": true,
            })
        );

        let kosong = AutofillUnlockOk {
            token: "token-2".to_string(),
            entries: Vec::new(),
            site_mismatch: false,
        };
        let value = parse(unlock_ok_json(&kosong));
        assert_eq!(value["entries"], json!([]));
        assert_eq!(value["siteMismatch"], json!(false));
        assert_eq!(value.get("retryAfterSeconds"), None);
    }

    #[test]
    fn unlock_error_memetakan_kode_dan_jeda() {
        assert_eq!(
            parse(unlock_error_json(&AutofillError::InvalidCredentials)),
            json!({"ok": false, "code": "INVALID_CREDENTIALS"})
        );
        assert_eq!(
            parse(unlock_error_json(&AutofillError::TooManyAttempts(7))),
            json!({"ok": false, "code": "TOO_MANY_ATTEMPTS", "retryAfterSeconds": 7})
        );
        assert_eq!(
            parse(unlock_error_json(&AutofillError::StorageFailed)),
            json!({"ok": false, "code": "STORAGE_FAILED"})
        );
        assert_eq!(
            parse(unlock_error_json(&AutofillError::Internal)),
            json!({"ok": false, "code": "INTERNAL"})
        );
        assert_eq!(
            parse(unlock_error_json(&AutofillError::SessionExpired)),
            json!({"ok": false, "code": "INTERNAL"})
        );
    }

    #[test]
    fn fill_sukses_dan_gagal_sesuai_kontrak_jembatan() {
        let ok = AutofillFillOk {
            username: "ani".to_string(),
            password: "rahasia".to_string(),
        };
        assert_eq!(
            parse(fill_ok_json(&ok)),
            json!({"ok": true, "username": "ani", "password": "rahasia"})
        );
        assert_eq!(
            parse(fill_error_json(&AutofillError::SessionExpired)),
            json!({"ok": false, "code": "SESSION_EXPIRED"})
        );
        assert_eq!(
            parse(fill_error_json(&AutofillError::Internal)),
            json!({"ok": false, "code": "INTERNAL"})
        );
        assert_eq!(
            parse(fill_error_json(&AutofillError::InvalidCredentials)),
            json!({"ok": false, "code": "INTERNAL"})
        );
    }
}
