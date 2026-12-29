use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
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

#[derive(Clone, Copy, Debug, Default)]
pub struct HostSystem;

impl HostSystem {
    pub fn new() -> Self {
        Self
    }
}

impl SystemGateway for HostSystem {
    fn open_url(&self, _url: &str) -> Result<(), ()> {
        Err(())
    }

    fn autofill_status(&self) -> AutofillStatus {
        AutofillStatus {
            available: false,
            enabled: false,
        }
    }

    fn open_autofill_settings(&self) -> Result<(), ()> {
        Err(())
    }

    fn set_language(&self, _language: &str) -> Result<(), ()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{AutofillStatus, HostSystem, SystemGateway};

    #[test]
    fn host_system_menolak_buka_url_dan_pengaturan_isi_otomatis() {
        let host = HostSystem;
        assert_eq!(host.open_url("https://contoh.id"), Err(()));
        assert_eq!(host.open_autofill_settings(), Err(()));
        assert_eq!(
            host.autofill_status(),
            AutofillStatus {
                available: false,
                enabled: false,
            }
        );
        assert_eq!(host.set_language("id"), Ok(()));
        assert_eq!(host.set_language("en"), Ok(()));
    }

    #[test]
    fn autofill_status_berserialisasi_camel_case() {
        let status = AutofillStatus {
            available: true,
            enabled: false,
        };
        assert_eq!(
            serde_json::to_value(status).unwrap(),
            serde_json::json!({"available": true, "enabled": false})
        );
    }
}
