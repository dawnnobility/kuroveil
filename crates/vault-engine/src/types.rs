use serde::{Deserialize, Serialize};
use vault_core::crypto::KdfCost;
use vault_core::envelope::Envelope;
use vault_core::throttle::UnlockThrottle;

use crate::sync::SyncMeta;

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
    pub sync_meta: Option<SyncMeta>,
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RestoreMode {
    Replace,
    Merge,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum RestoreOutcome {
    Replace { status: CoreStatus },
    Merge {
        added: usize,
        updated: usize,
        unchanged: usize,
        removed: usize,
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
