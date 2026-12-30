# Stack & batas Kuroveil

Fakta tetap yang berlaku untuk semua tahap: versi, batas platform, konvensi. Dokumen lain menaut ke sini, tidak menyalin.

## Prinsip

- Security over convenience. Tidak ada kriptografi buatan sendiri; hanya crate RustCrypto/Android Keystore yang mapan.
- Rust sebagai inti: semua kriptografi, model brankas, pencarian, generator, dan kebijakan sesi ada di `vault-core`. UI tidak pernah memegang kunci.
- Android native dulu lewat Tauri 2; web memakai UI yang sama + `vault-wasm` + Cloudflare; iOS native menyusul.
- Tanpa database. Satu **Envelope** terenkripsi di penyimpanan privat aplikasi.
- Tanpa layanan berbayar. Tanpa telemetri, iklan, atau jaringan di fase Android.

## Versi & tooling (fakta per Des 2026)

| Bagian | Pilihan | Catatan |
|---|---|---|
| Shell mobile | Tauri `2.13.1` | Tauri 3 masih alpha; jangan dipakai |
| Rust | `>= 1.94`, edition 2024 | Stabil untuk Android dan `wasm32` |
| Node | 26, npm | Proyek `pemula/` memakai npm |
| UI | React 19, TypeScript ~5.9, Vite 8, Tailwind CSS 4 (`@tailwindcss/vite`) | Versi mayor mengikuti proyek `pemula/` |
| State & ikon | Zustand 5, lucide-react | Tanpa react-router di v1 |
| Animasi | `motion` (import `motion/react`) | Hanya transform/opacity; hormati reduced motion |
| Font | `@fontsource-variable/unbounded`, `instrument-sans`, `jetbrains-mono` | Di-bundle lokal, tanpa CDN/Google Fonts |
| Tes UI | Vitest 5, Testing Library, jsdom | Mock `@tauri-apps/api` |
| Plugin Tauri | `tauri-plugin-biometric` 2.5.0, `tauri-plugin-clipboard-manager` 2.5.0 | Dipanggil dari Rust; tidak membuka permission plugin ke WebView |
| Kripto | `argon2` 0.6, `aes-gcm` 0.11.1, `zeroize`, `secrecy` 0.10.3, `getrandom` | Tanpa crate kripto lain |
| Serde/util | `serde`, `serde_json`, `base64` 0.22, `thiserror` 2, `tokio` 1 (`time`, khusus `src-tauri`) | `serde(deny_unknown_fields)` di envelope; `tokio` hanya untuk loop housekeeping 1 detik |
| Android | SDK/NDK stabil + JDK 17, minSdk 24 | `npx tauri android init` membuat proyek Android |
| Android native | `jni` 0.21 khusus target Android; Autofill API 26+ | Plugin sistem `kuroveil-system` lewat `SystemPlugin.kt`; layanan isi otomatis aktif lewat `res/values-v26/bools.xml`, tanpa izin baru |

Ambil versi stabil terbaru yang memenuhi batas di atas saat scaffold, lalu kunci di `package-lock.json` dan `Cargo.lock`. Jangan upgrade Tauri atau plugin di tengah rencana.

## Fakta API yang sudah diverifikasi

- `Biometric::biometric_cipher(reason: String, options: AuthOptions) -> Result<CipherResult>` di plugin 2.5.0 hanya ada di build mobile (Android); `Biometric` desktop cuma punya `status`/`authenticate`, jadi adapter `src-tauri/src/biometric.rs` menggerbangi panggilan dengan `cfg(mobile)` dan mengembalikan galat di host. `AuthOptions` memuat `data_to_encrypt`/`data_to_decrypt` (string) dan `allow_device_credential` (bawaan `false`, jangan dinyalakan). `CipherResult { data: String }` berisi hasil enkripsi/dekripsi. Plugin memakai kunci Keystore AES-256-GCM alias statis `tauri-plugin-biometric-key` dengan `setUserAuthenticationRequired(true)`; data masuk sebagai string UTF-8, hasil terenkripsi berisi `data;iv` dalam Base64.
- Alias statis berarti satu kunci untuk seluruh aplikasi. Untuk v1 dengan satu brankas, ini cukup: simpan hanya **DEK** yang dibungkus di `biometric.json`, ikat ke `vault_id`, dan verifikasi dengan mendekripsi payload. Jika plugin mengubah perilaku, ganti di adapter `biometric.rs`, bukan di UI.
- Enrol sidik jari baru atau lockout dapat membatalkan kunci. Dekripsi gagal = kembali ke kata sandi induk; jangan pernah menghapus brankas.
- `Clipboard::write_secret<'a, T: Into<Cow<'a, str>>>(text: T) -> Result<()>` (menerima `&str`) dan `Clipboard::clear() -> Result<()>` ada di build desktop dan mobile plugin 2.5.0. Di Android `write_secret` menandai klip dengan `EXTRA_IS_SENSITIVE` sehingga tidak tampil di pratinjau; `clear` memakai `clearPrimaryClip()` di API 28+. Plugin yang sama menyediakan `write_text_with_label`. Di Android 10+, akses papan klip dari latar belakang dibatasi OS; pembersihan saat latar adalah upaya terbaik dan diulang saat aplikasi kembali.
- Tauri 2.13 mengirim `WindowEvent::Suspended` saat Android `onPause` dan `Resumed` saat `onResume`; tangani lewat `Builder::on_window_event`. UI tidak mendengarkan event Tauri; sinkronisasi kunci lewat polling `session_check`, `visibilitychange`, dan evaluasi otoritatif di Rust.
- Plugin Android didaftarkan lewat `api.register_android_plugin("com.kuroveil.dn.plugin", "SystemPlugin")` di dalam plugin Rust `kuroveil-system`; `run_mobile_plugin` memanggil command `openUrl`, `autofillStatus`, `openAutofillSettings`, `setLanguage`. Di paket `com.kuroveil.dn.autofill`, `KuroveilAutofillService` dan `AutofillAuthActivity` hanya aktif di API 26+ (`@bool/kv_autofill_enabled`), dilindungi permission sistem `BIND_AUTOFILL_SERVICE`, dan memakai JNI `jni` 0.21 ke `AutofillBridge` (`unlock`, `fill`, `cancel`) tanpa panic melintasi FFI.

## Batas keamanan Android v1

- Penyimpanan privat: `app_data_dir()` saja. Tanpa kartu SD, tanpa database, tanpa `localStorage`/`IndexedDB` untuk data brankas.
- Auto Backup dimatikan: `allowBackup="false"`, `fullBackupContent="false"`, dan `dataExtractionRules` mengecualikan seluruh domain cloud-backup dan device-transfer.
- `FLAG_SECURE` di `MainActivity` mencegah screenshot, rekaman layar, dan pratinjau recent apps.
- Build rilis tanpa izin `INTERNET`, tanpa `usesCleartextTraffic`, tanpa devtools, tanpa `withGlobalTauri`. `core:default` saja di capability; plugin biometric/clipboard tidak diberi permission WebView.
- Tidak ada log, crash reporter, analytics, atau pesan galat yang memuat rahasia.

## Konvensi

- Nama berkas, folder kode, tipe, fungsi: Inggris. Teks UI, pesan galat pengguna, dan dokumen: Indonesia.
- Di batas IPC: field JSON dan argumen perintah `camelCase`; nama command Rust `snake_case`.
- `src/` hanya berbicara ke Rust lewat `src/lib/api.ts`. Tidak ada `invoke()` di komponen.
- `vault-core` bebas Tauri, filesystem, jaringan, dan jam dinding: waktu masuk sebagai `now_ms: u64`, keacakan lewat trait `RandomSource`, sehingga bisa diuji dengan jam dan RNG palsu serta dipakai ulang oleh `vault-wasm`.
- Angka keamanan dan pesan validasi tinggal di `vault-core::constants` dan validasi Rust sebagai penentu akhir. `src/lib/constants.ts` hanya untuk tampilan dan cermin batas kontrol UI; bila cermin berubah, keduanya dan tesnya diubah bersamaan.
- Lisensi: EFF Large Wordlist untuk frasa sandi disertakan apa adanya di `crates/vault-core/src/eff_large_wordlist.txt` (format asli EFF); atribusi CC BY 3.0 untuk EFF ditulis di README.
- Setiap artefak dokumen ditulis lugas; hindari klise dan pola khas AI. Periksa tautan dengan `python -I _tools/links.py` dari root.
