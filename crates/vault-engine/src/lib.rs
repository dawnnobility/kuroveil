#![forbid(unsafe_code)]

mod backup;
mod clipboard;
mod clock;
mod engine;
mod entries;
mod error;
mod generator;
mod import;
mod settings;
mod sync;
mod sync_flow;
mod types;
mod vault;

#[cfg(test)]
mod tests;

pub use backup::{parse_backup_envelope, sanitize_backup_name};
pub use clipboard::ClipboardPayload;
pub use clock::Clock;
pub use engine::Engine;
pub use entries::parse_otpauth;
pub use error::CommandError;
pub use sync::{
    SYNC_MAX_ATTEMPTS, SyncAction, SyncHttpMethod, SyncHttpRequest, SyncMeta, SyncReply, SyncStatus,
    WrapChoice,
};
pub use types::{
    BackupCheck, CoreStatus, EnvelopeCandidate, HostState, ImportPreview, ImportResult, KdfChoice,
    Prepared, PreparedWrite, RestoreMode, RestoreOutcome, TotpView, UnlockOutcome,
};
