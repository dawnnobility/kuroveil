use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri::plugin::{Builder, TauriPlugin};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutofillStatus {
    pub available: bool,
    pub enabled: bool,
}

pub trait SystemGateway: Send + Sync {
    fn open_url(&self, url: &str) -> Result<(), ()>;
    fn autofill_status(&self) -> AutofillStatus;
    fn open_autofill_settings(&self) -> Result<(), ()>;
    fn set_language(&self, language: &str) -> Result<(), ()>;
}

pub struct SystemState(pub Arc<dyn SystemGateway>);

pub fn kuroveil_system<R: tauri::Runtime>() -> TauriPlugin<R> {
    Builder::<R, ()>::new("kuroveil-system")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let gateway: Arc<dyn SystemGateway> = Arc::new(AndroidSystemGateway::register(&api)?);
            #[cfg(not(target_os = "android"))]
            let gateway: Arc<dyn SystemGateway> = {
                let _ = api;
                Arc::new(HostSystem)
            };
            app.manage(SystemState(gateway));
            Ok(())
        })
        .build()
}

fn map_open_result(result: Result<(), ()>) -> Result<(), &'static str> {
    result.map_err(|()| "SITE_OPEN_FAILED")
}

fn map_autofill_settings_result(result: Result<(), ()>) -> Result<(), &'static str> {
    result.map_err(|()| "AUTOFILL_SETTINGS_FAILED")
}

fn map_autofill_status(result: Result<AutofillStatus, ()>) -> AutofillStatus {
    result.unwrap_or(AutofillStatus {
        available: false,
        enabled: false,
    })
}

#[derive(Clone, Copy, Debug, Default)]
pub struct HostSystem;

impl HostSystem {
    pub fn new() -> Self {
        Self
    }
}

impl SystemGateway for HostSystem {
    fn open_url(&self, _url: &str) -> Result<(), ()> {
        map_open_result(Err(())).map_err(|_| ())
    }

    fn autofill_status(&self) -> AutofillStatus {
        map_autofill_status(Err(()))
    }

    fn open_autofill_settings(&self) -> Result<(), ()> {
        map_autofill_settings_result(Err(())).map_err(|_| ())
    }

    fn set_language(&self, _language: &str) -> Result<(), ()> {
        Ok(())
    }
}

#[cfg(target_os = "android")]
struct AndroidSystemGateway<R: tauri::Runtime> {
    handle: tauri::plugin::PluginHandle<R>,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
struct OpenUrlPayload<'a> {
    url: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
struct SetLanguagePayload<'a> {
    language: &'a str,
}

#[cfg(target_os = "android")]
impl<R: tauri::Runtime> AndroidSystemGateway<R> {
    fn register<C: serde::de::DeserializeOwned>(
        api: &tauri::plugin::PluginApi<R, C>,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let handle = api.register_android_plugin("com.kuroveil.dn.plugin", "SystemPlugin")?;
        Ok(Self { handle })
    }
}

#[cfg(target_os = "android")]
impl<R: tauri::Runtime> SystemGateway for AndroidSystemGateway<R> {
    fn open_url(&self, url: &str) -> Result<(), ()> {
        let result = self
            .handle
            .run_mobile_plugin::<()>("openUrl", OpenUrlPayload { url })
            .map_err(|_| ());
        map_open_result(result).map_err(|_| ())
    }

    fn autofill_status(&self) -> AutofillStatus {
        let result = self
            .handle
            .run_mobile_plugin::<AutofillStatus>("autofillStatus", ())
            .map_err(|_| ());
        map_autofill_status(result)
    }

    fn open_autofill_settings(&self) -> Result<(), ()> {
        let result = self
            .handle
            .run_mobile_plugin::<()>("openAutofillSettings", ())
            .map_err(|_| ());
        map_autofill_settings_result(result).map_err(|_| ())
    }

    fn set_language(&self, language: &str) -> Result<(), ()> {
        self.handle
            .run_mobile_plugin::<()>("setLanguage", SetLanguagePayload { language })
            .map_err(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        AutofillStatus, HostSystem, SystemGateway, map_autofill_settings_result,
        map_autofill_status, map_open_result,
    };

    #[test]
    fn map_open_result_dan_pengaturan_isi_otomatis_memakai_kode_tetap() {
        assert_eq!(map_open_result(Ok(())), Ok(()));
        assert_eq!(map_open_result(Err(())), Err("SITE_OPEN_FAILED"));
        assert_eq!(map_autofill_settings_result(Ok(())), Ok(()));
        assert_eq!(
            map_autofill_settings_result(Err(())),
            Err("AUTOFILL_SETTINGS_FAILED")
        );
    }

    #[test]
    fn map_autofill_status_jatuh_ke_tidak_tersedia_saat_gagal() {
        let aktif = AutofillStatus {
            available: true,
            enabled: true,
        };
        assert_eq!(map_autofill_status(Ok(aktif)), aktif);
        assert_eq!(
            map_autofill_status(Err(())),
            AutofillStatus {
                available: false,
                enabled: false,
            }
        );
    }

    #[test]
    fn host_system_selalu_gagal_membuka_dan_menolak_isi_otomatis() {
        let host = HostSystem::new();
        assert_eq!(host.open_url("https://contoh.id"), Err(()));
        assert_eq!(
            host.autofill_status(),
            AutofillStatus {
                available: false,
                enabled: false,
            }
        );
        assert_eq!(host.open_autofill_settings(), Err(()));
        assert_eq!(host.set_language("id"), Ok(()));
        assert_eq!(host.set_language("en"), Ok(()));
        assert_eq!(
            serde_json::to_value(host.autofill_status()).unwrap(),
            serde_json::json!({"available": false, "enabled": false})
        );
    }

    #[test]
    fn autofill_status_berserialisasi_dan_dideserialisasi_camel_case() {
        let status = AutofillStatus {
            available: true,
            enabled: false,
        };
        assert_eq!(
            serde_json::to_value(status).unwrap(),
            serde_json::json!({"available": true, "enabled": false})
        );
        let parsed: AutofillStatus =
            serde_json::from_value(serde_json::json!({"available": true, "enabled": true}))
                .unwrap();
        assert_eq!(
            parsed,
            AutofillStatus {
                available: true,
                enabled: true,
            }
        );
    }
}
