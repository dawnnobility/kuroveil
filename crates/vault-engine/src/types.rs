use serde::Serialize;
use vault_core::crypto::KdfCost;
use vault_core::envelope::Envelope;
use vault_core::throttle::UnlockThrottle;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KdfChoice {
    Calibrate,
    Fixed(KdfCost),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EnvelopeCandidate {
    pub envelope: Envelope,
    pub from_backup: bool,
}

pub struct HostState<'a> {
    pub has_vault: bool,
    pub candidates: &'a [EnvelopeCandidate],
    pub throttle: &'a mut UnlockThrottle,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreStatus {
    pub has_vault: bool,
    pub unlocked: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockOutcome {
    pub restored_from_backup: bool,
    pub restore_envelope_json: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Prepared<T> {
    Unchanged(T),
    Write(PreparedWrite<T>),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedWrite<T> {
    pub tx_id: u64,
    pub result: T,
    pub envelope_json: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TotpView {
    pub code: String,
    pub seconds_remaining: u32,
}
