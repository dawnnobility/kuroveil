#![forbid(unsafe_code)]

mod clipboard;
mod clock;
mod engine;
mod entries;
mod error;
mod generator;
mod settings;
mod types;
mod vault;

#[cfg(test)]
mod tests;

pub use clipboard::ClipboardPayload;
pub use clock::Clock;
pub use engine::Engine;
pub use entries::parse_otpauth;
pub use error::CommandError;
pub use types::{
    CoreStatus, EnvelopeCandidate, HostState, KdfChoice, Prepared, PreparedWrite, TotpView,
    UnlockOutcome,
};
