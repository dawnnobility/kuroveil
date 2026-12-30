pub mod autofill;
#[cfg(any(target_os = "android", test))]
mod autofill_jni;
mod biometric;
pub mod clock;
mod clipboard;
mod commands;
pub mod error;
mod lifecycle;
mod native_text;
pub mod service;
pub mod storage;
pub mod system;
mod throttle;

use std::sync::Arc;
use std::time::Duration;

use tauri::Manager;

use crate::biometric::PluginBiometric;
use crate::clipboard::PluginClipboard;
use crate::clock::SystemClock;
use crate::lifecycle::{LifecycleEvent, LifecycleQueue};
use crate::service::{KdfChoice, VaultService};
use crate::system::{SystemState, kuroveil_system};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(kuroveil_system())
        .plugin(tauri_plugin_biometric::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let biometric = Arc::new(PluginBiometric::new(app.handle().clone()));
            let clipboard = Arc::new(PluginClipboard::new(app.handle().clone()));
            let service = Arc::new(
                VaultService::new(
                    dir,
                    Arc::new(SystemClock),
                    biometric,
                    clipboard,
                    KdfChoice::Calibrate,
                )
                .with_system(app.state::<SystemState>().0.clone()),
            );
            app.manage(service.clone());

            let lifecycle_service = Arc::clone(&service);
            let lifecycle = LifecycleQueue::start(move |event| match event {
                LifecycleEvent::Suspended => lifecycle_service.on_background(),
                LifecycleEvent::Resumed => lifecycle_service.on_foreground(),
            });
            app.manage(lifecycle);

            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_millis(1000));
                loop {
                    interval.tick().await;
                    let worker = Arc::clone(&service);
                    let _ = tauri::async_runtime::spawn_blocking(move || worker.housekeeping())
                        .await;
                }
            });
            Ok(())
        })
        .on_window_event(|_window, event| match event {
            #[cfg(mobile)]
            tauri::WindowEvent::Suspended => {
                if let Some(queue) = _window.app_handle().try_state::<LifecycleQueue>() {
                    queue.send(LifecycleEvent::Suspended);
                }
            }
            #[cfg(mobile)]
            tauri::WindowEvent::Resumed => {
                if let Some(queue) = _window.app_handle().try_state::<LifecycleQueue>() {
                    queue.send(LifecycleEvent::Resumed);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault_status,
            commands::vault_create,
            commands::vault_unlock,
            commands::vault_unlock_biometric,
            commands::vault_lock,
            commands::vault_enable_biometric_unlock,
            commands::vault_disable_biometric_unlock,
            commands::biometric_available,
            commands::session_check,
            commands::session_touch,
            commands::verify_biometric,
            commands::verify_master_password,
            commands::entries_list,
            commands::entries_search,
            commands::entry_reveal,
            commands::entry_copy_username,
            commands::entry_copy_secret,
            commands::entry_history,
            commands::parse_otpauth,
            commands::entry_open_site,
            commands::entry_copy_url,
            commands::entry_save,
            commands::entry_set_favorite,
            commands::entry_delete,
            commands::generator_password,
            commands::generator_passphrase,
            commands::generator_copy,
            commands::entry_totp,
            commands::vault_health,
            commands::vault_lock_settings,
            commands::vault_set_settings,
            commands::vault_change_master_password,
            commands::vault_export_backup,
            commands::vault_pick_backup,
            commands::vault_verify_backup,
            commands::vault_restore_backup,
            commands::import_preview,
            commands::import_apply,
            commands::import_cancel,
            commands::autofill_status,
            commands::autofill_open_settings,
            commands::native_set_language,
        ])
        .run(tauri::generate_context!())
        .expect("Kuroveil gagal berjalan");
}
