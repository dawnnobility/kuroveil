# Kuroveil

Password manager lokal-first untuk Android. Brankas terenkripsi disimpan di penyimpanan privat aplikasi, tanpa akun, server, atau jaringan. Rust memegang kriptografi, kebijakan sesi, pencarian, dan generator; UI React hanya menampilkan apa yang diizinkan Rust.

## Status fase Android

Aplikasi Android sudah dibangun dan bisa menghasilkan APK rilis bertanda tangan. Semua logika keamanan diuji di host, manifest rilis diaudit tanpa izin `INTERNET`, tanpa backup otomatis, dan dengan `FLAG_SECURE`. Uji di perangkat fisik atau emulator masih pekerjaan tahap rilis.

Yang sudah berjalan:

- Brankas dibuat dengan kata sandi induk. Kata sandi tidak disimpan; Argon2id menurunkan kunci pembungkus, lalu kunci acak 32 byte mengenkripsi isi brankas dengan AES-256-GCM. Biaya KDF dikalibrasi saat pembuatan brankas dan disimpan di header envelope.
- Daftar entri hanya memperlihatkan judul, nama pengguna, dan penanda catatan. Kata sandi dan catatan rahasia baru terlihat setelah sidik jari atau kata sandi induk diverifikasi ulang.
- Nama pengguna bisa disalin tanpa verifikasi. Penyalinan kata sandi dilakukan di Rust, dan papan klip dibersihkan setelah 20 detik.
- Brankas terkunci sendiri setelah diam 2 menit atau 30 detik di latar belakang. Kunci membuang kunci dari memori dan membersihkan papan klip.
- Generator kata sandi acak dan frasa sandi EFF berjalan di Rust.
- Tanpa database. Satu berkas `vault.json` terenkripsi, ditulis atomik dengan cadangan terenkripsi `vault.bak.json`.

## Prasyarat

- Rust edition 2024, versi stabil 1.94 atau lebih baru, dengan target Android: `rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`.
- Node.js 26 dan npm.
- JDK 17 untuk Gradle.
- Android SDK dan NDK, plus `adb` untuk memasang APK. Android minimum API 24 (Android 7.0).
- Tauri CLI 2.13.1 lewat devDependency `@tauri-apps/cli` (dipanggil dengan `npx tauri`).
- Di Windows, build Android membutuhkan MSVC linker, Windows SDK, dan `llvm-rc.exe` dari NDK. Set `JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME`, `RC` (ke `llvm-rc.exe`), dan `INCLUDE` (header MSVC dan Windows SDK) sebelum menjalankan build.

## Menjalankan tes dan build frontend

Dari root repo:

```powershell
npm install
cargo test --workspace
npm run typecheck
npm test
npm run build
```

`cargo test --workspace` menjalankan tes `vault-core` dan service Tauri di host. `npm run typecheck` memeriksa TypeScript, `npm test` menjalankan tes UI dengan Vitest, dan `npm run build` menghasilkan `dist/` yang dipakai shell Tauri.

## Build APK

Build debug, dipakai untuk pengembangan:

```powershell
npx tauri android build --debug --apk
```

Build rilis bertanda tangan, dipecah per arsitektur:

```powershell
npx tauri android build --apk --split-per-abi
```

Build debug tetap menghasilkan APK universal di `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`. Build rilis per arsitektur menghasilkan empat APK:

- `src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk` untuk sebagian besar ponsel Android (`arm64-v8a`)
- `src-tauri/gen/android/app/build/outputs/apk/arm/release/app-arm-release.apk` untuk perangkat 32-bit (`armeabi-v7a`)
- `src-tauri/gen/android/app/build/outputs/apk/x86/release/app-x86-release.apk` untuk emulator `x86`
- `src-tauri/gen/android/app/build/outputs/apk/x86_64/release/app-x86_64-release.apk` untuk emulator `x86_64`

Tanpa `--split-per-abi`, build rilis menghasilkan satu APK universal di `src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`.

Build rilis membaca `src-tauri/gen/android/keystore.properties`. Bila berkas itu tidak ada, build rilis berhenti dengan pesan galat yang jelas, sedangkan build debug tetap jalan.

### Keystore rilis

Simpan keystore di luar repo, misalnya di `%USERPROFILE%\.kuroveil\kuroveil-release.jks` (PowerShell):

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.kuroveil" | Out-Null
keytool -genkeypair -v -keystore "$env:USERPROFILE\.kuroveil\kuroveil-release.jks" `
  -alias kuroveil -keyalg RSA -keysize 4096 -validity 10000 `
  -storepass <sandi> -keypass <sandi> -dname "CN=Kuroveil, O=Kuroveil, C=ID"
```

Gunakan sandi acak yang kuat dan panjang. Simpan sandi hanya di berkas properti lokal, bukan di repo. Lalu buat `src-tauri/gen/android/keystore.properties`:

```properties
storeFile=C:/Users/<pengguna>/.kuroveil/kuroveil-release.jks
storePassword=<sandi>
keyAlias=kuroveil
keyPassword=<sandi>
```

Pakai garis miring maju untuk `storeFile`. Berkas `keystore.properties`, `*.jks`, dan `local.properties` sudah diabaikan Git dan tidak boleh di-commit.

## Memasang APK

Hubungkan perangkat dengan USB debugging aktif atau jalankan emulator, lalu:

```powershell
adb install -r src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk
```

Ganti `arm64` dengan `arm`, `x86`, atau `x86_64` sesuai arsitektur perangkat atau emulator.

## Daftar uji perangkat

Jalankan di emulator API 24 atau perangkat fisik:

- Buat brankas, buka, lalu tambah, ubah, dan hapus entri.
- Salin nama pengguna dan kata sandi; tempel ke aplikasi lain sebelum dan sesudah 20 detik untuk memastikan papan klip dibersihkan.
- Verifikasi sidik jari untuk aksi rahasia (atau kata sandi induk bila emulator tanpa sensor atau biometrik gagal).
- Biarkan aplikasi di latar 30 detik sampai terkunci, lalu buka lagi dengan sidik jari.
- Ganti enrollment sidik jari, lalu pastikan fallback kata sandi induk tetap membuka brankas.
- Pastikan screenshot dan rekaman layar diblokir, pratinjau recent apps kosong, dan `vault.json` di penyimpanan aplikasi hanya berisi ciphertext.

## Batasan

- Satu brankas per perangkat. Tidak ada brankas bersama, peran, atau riwayat versi.
- Plugin biometrik memakai satu alias Keystore statis `tauri-plugin-biometric-key` untuk seluruh aplikasi. Enrollment baru atau kunci yang diinvalidasi membuat buka dengan sidik jari gagal; brankas tetap utuh dan bisa dibuka dengan kata sandi induk.
- Tanpa sinkronisasi, server, atau akun.
- Pembersihan papan klip saat aplikasi di latar bersifat upaya terbaik di Android 10+ dan diulang saat aplikasi kembali ke depan.
- Tidak ada pemulihan kata sandi induk. Bila kata sandi induk lupa dan biometrik tidak bisa dipakai, brankas tidak bisa dibuka.
- Fase web WASM belum ada. Saat ini hanya jalur Android Tauri yang dibangun.
- APK dibuat dan dipasang secara lokal, tidak lewat Play Store atau CI.

## Struktur repo

```text
kuroveil/
├── crates/vault-core/     core Rust: kriptografi, envelope, sesi, generator, pencarian
├── src/                   UI React 19, Vite, Tailwind CSS 4, Zustand, motion
├── src-tauri/             shell Tauri 2, perintah IPC, adapter biometrik dan papan klip
│   └── gen/android/       proyek Android hasil tauri android init
├── stages/                kontrak tahap kerja
├── _shared/               stack dan konvensi proyek
├── _templates/            templat kontrak tahap
├── _tools/                skrip pemeriksa tautan
├── Cargo.toml             workspace Rust
├── package.json           dependensi dan skrip npm
└── README.md
```

## Lisensi

Frasa sandi memakai [EFF Large Wordlist](https://www.eff.org/dice) (7.776 kata) dari Electronic Frontier Foundation, disertakan apa adanya di `crates/vault-core/src/eff_large_wordlist.txt` dengan lisensi [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
