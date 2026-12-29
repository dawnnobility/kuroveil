use tauri::AppHandle;
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::service::ClipboardWriter;

pub struct PluginClipboard {
    app: AppHandle,
}

impl PluginClipboard {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl ClipboardWriter for PluginClipboard {
    fn write_secret(&self, text: &str) -> Result<(), ()> {
        self.app.clipboard().write_secret(text).map_err(|_| ())
    }

    fn read_text(&self) -> Result<String, ()> {
        self.app.clipboard().read_text().map_err(|_| ())
    }

    fn clear(&self) {
        let _ = self.app.clipboard().clear();
    }
}
