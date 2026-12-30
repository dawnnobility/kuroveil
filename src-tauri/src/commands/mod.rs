mod backup;
mod entries;
mod generator;
mod import;
mod system;
mod vault;

#[cfg(test)]
mod tests_support;

pub use backup::*;
pub use entries::*;
pub use generator::*;
pub use import::*;
pub use system::*;
pub use vault::*;

use crate::error::CommandError;

async fn run_blocking<T, F>(task: F) -> Result<T, CommandError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, CommandError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|_| CommandError::internal())?
}
