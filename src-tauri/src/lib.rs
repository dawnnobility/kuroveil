pub mod clock;
pub mod error;
pub mod service;
pub mod storage;

pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Kuroveil gagal berjalan");
}
