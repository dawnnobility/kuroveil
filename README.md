# Kuroveil

Kuroveil adalah pengelola kata sandi lokal-first untuk Android dan web. Brankas disimpan terenkripsi di perangkat atau browser, tanpa akun, iklan, atau analitik. Inti Rust memegang kriptografi, kebijakan sesi, pencarian, generator, impor, cadangan, dan logika sinkronisasi; UI React hanya menampilkan apa yang diizinkan Rust.

- Versi web: https://kuroveil.dawnnobility.workers.dev
- APK Android 0.1.0: https://github.com/dawnnobility/kuroveil/releases/tag/v0.1.0

## Memakai versi web

Buka https://kuroveil.dawnnobility.workers.dev di browser dan buat brankas dengan kata sandi induk. Tidak ada yang perlu dipasang. Untuk memakainya seperti aplikasi, pasang sebagai PWA lewat menu browser (biasanya "Pasang aplikasi" atau "Tambahkan ke layar utama"). Setelah kunjungan pertama, aplikasi bisa dibuka kembali saat offline. Tampilannya sama dengan aplikasi Android karena keduanya memakai inti Rust yang sama lewat WASM (`vault-wasm`).

Brankas tersimpan di IndexedDB browser (`kuroveil-web`) sebagai Envelope terenkripsi bersama `syncMeta` dan keadaan jeda; `localStorage` hanya berisi preferensi tampilan `kuroveil-prefs`. Data ikut hilang bila data situs atau penyimpanan browser dibersihkan, jadi simpan cadangan terenkripsi secara berkala dan jangan hanya bergantung pada satu browser.

Sinkronisasi bersifat opsional dan tanpa akun. Aktifkan di Pengaturan setelah verifikasi kata sandi induk, lalu bagikan Kode Penghubung (`KV1.<roomId>.<kunci>`) ke browser baru lewat "Punya Kode Penghubung?" di layar awal. Kode ini rahasia: siapa pun yang memegangnya bisa membaca ciphertext dan menghapus ruang cloud, tetapi tetap butuh kata sandi induk untuk membuka brankas. Server Cloudflare hanya menyimpan Envelope terenkripsi dan tidak bisa memulihkan kata sandi induk maupun Kode Penghubung. Sinkronisasi hanya berjalan saat brankas terbuka; tanpa sinkronisasi aktif, web tidak mengirim permintaan `/api/*`.

Service worker hanya menyimpan kerangka aplikasi: HTML, JavaScript, CSS, font, ikon, dan WASM ber-hash. Permintaan `/api/*` tidak pernah di-cache dan tidak dialihkan ke `index.html`.

Batasan khusus web, seperti satu tab aktif dan pembersihan papan klip, ada di bagian [Batasan](#batasan).

## Fitur

Fitur berikut berjalan di Android dan web, kecuali disebut lain.

- Brankas dibuat dengan kata sandi induk. Kata sandi tidak disimpan; Argon2id menurunkan kunci pembungkus, lalu kunci acak 32 byte mengenkripsi isi brankas dengan AES-256-GCM. Biaya KDF dikalibrasi saat pembuatan brankas dan disimpan di header envelope.
- Entri berjenis Login, Kartu, dan Catatan, dengan tag, favorit, pencarian, saring tag, dan urutan. Daftar hanya memperlihatkan metadata; kata sandi, catatan, field Kartu, dan riwayat baru terlihat setelah sidik jari atau kata sandi induk diverifikasi ulang.
- Riwayat kata sandi menyimpan sampai 5 kata sandi lama per entri Login, tampil di detail setelah verifikasi, tanpa tombol salin.
- Kode 2FA (TOTP) dihitung di Rust dan tampil dengan cincin hitung mundur. Formulir menerima rahasia Base32 atau tautan `otpauth://totp`.
- Buku periksa brankas menampilkan jumlah semua entri dan daftar entri Login dengan kata sandi lemah, dipakai ulang, basi (lebih dari 180 hari), atau tanpa 2FA.
- Buka situs membuka URL `http` atau `https` entri Login di browser perangkat.
- Nama pengguna bisa disalin tanpa verifikasi. Penyalinan field rahasia (kata sandi, catatan, field Kartu) dilakukan di Rust, dan papan klip dibersihkan setelah 20 detik.
- Generator kata sandi acak dan frasa sandi EFF berjalan di Rust.
- Ganti kata sandi induk, kunci otomatis setelah diam 2 menit atau 30 detik di latar belakang, dan jeda 2–30 detik setelah tiga kali salah kata sandi induk. Jeda berlaku sama untuk aplikasi dan isi otomatis, serta tetap ada setelah aplikasi ditutup.
- Cadangan terenkripsi bisa diekspor, diuji tanpa mengubah brankas, dipulihkan dengan mode ganti (dari layar kunci atau Pengaturan) atau gabung (hanya di Pengaturan). Pengingat cadangan muncul setelah 30 hari sejak ekspor terakhir, atau 7 hari sejak entri tertua bila belum pernah ekspor, dan bisa ditunda 7 hari.
- Impor entri Login dari CSV atau Bitwarden JSON tanpa enkripsi, maksimal 4 MiB dan 2.000 baris atau item. Entri lama tidak ditimpa dan duplikat dilewati.
- Isi otomatis Android 8+ (API 26+) untuk entri Login lewat layanan Autofill sistem, butuh kata sandi induk dan tanpa sidik jari. Fitur ini hanya ada di Android.
- Bahasa Indonesia dan Inggris, tema Malam, Tinta, Fajar, dan Kabut, delapan pilihan aksen, serta pengaturan gerakan. Buka dengan sidik jari tersedia di Android.
- Tanpa database. Di Android, isi brankas ada di `vault.json` terenkripsi yang ditulis atomik dengan cadangan terenkripsi `vault.bak.json`. Status jeda disimpan di `throttle.json` dan hanya berisi hitungan serta waktu, tanpa data rahasia.

## Status dan kompatibilitas

Verifikasi produksi web sudah selesai untuk header keamanan dan CSP, PWA dan ikon, offline setelah kunjungan pertama, alur lokal dan ekspor cadangan, serta sinkronisasi dua browser lewat Kode Penghubung. Laporan rilis dan laporan audit fase web hanya artefak lokal di mesin pengembang dan tidak ikut repo.

APK rilis split-per-abi bertanda tangan tersedia di halaman rilis GitHub. Manifest tiap APK diaudit tanpa izin `INTERNET` atau izin berbahaya, tanpa backup otomatis, dan dengan `FLAG_SECURE`.

Brankas dan cadangan web memakai skema 4. APK Android `v0.1.0` tidak diubah pada fase web dan belum bisa membuka brankas skema 4. Sinkronisasi Android–web menyusul di tahap terpisah, dan aplikasi iOS belum tersedia.

## Batasan

### Android `v0.1.0`

- Satu brankas per perangkat. Tidak ada brankas bersama, peran, sinkronisasi, server, atau akun. APK tidak diubah pada fase web dan belum bisa membuka brankas skema 4 buatan web.
- Plugin biometrik memakai satu alias Keystore statis `tauri-plugin-biometric-key` untuk seluruh aplikasi. Enrollment baru atau kunci yang diinvalidasi membuat buka dengan sidik jari gagal; brankas tetap utuh dan bisa dibuka dengan kata sandi induk.
- Pembersihan papan klip saat aplikasi di latar bersifat upaya terbaik di Android 10+ dan diulang saat aplikasi kembali ke depan.
- Tidak ada pemulihan kata sandi induk. Bila kata sandi induk lupa dan biometrik tidak bisa dipakai, brankas tidak bisa dibuka.
- Isi otomatis hanya untuk Android 8+ (API 26+), hanya entri Login, dan tanpa sidik jari. Deteksi bergantung pada hint atau inputType formulir tujuan; kolom yang tidak lazim bisa tidak terdeteksi. Activity isi otomatis memakai palet gelap tetap dan bahasa aplikasi, belum mengikuti tema aktif.
- Buka situs hanya mengizinkan `http` dan `https`, tanpa WebView.
- Impor hanya menerima CSV berpemisah koma dan Bitwarden JSON tanpa enkripsi, maksimal 4 MiB dan 2.000 baris atau item. Folder menjadi satu tag, Bitwarden hanya mengambil URI pertama, nilai 2FA tidak valid dilewati. Kandidat impor berada di memori sampai diterapkan, dibatalkan, atau brankas terkunci.
- Gabung memakai `updatedAt` dari jam perangkat; pengaturan tidak ikut digabung. Pengingat cadangan memakai jam perangkat dan preferensi lokal yang tidak terenkripsi, jadi hilang bila data aplikasi dihapus.
- Dialog berkas native memakai bahasa aplikasi untuk judul dan filter, sedangkan tombol sistemnya mengikuti bahasa perangkat.
- APK dibuat dan dipasang secara lokal, tidak lewat Play Store atau CI.

### Web

- Tidak ada pemulihan kata sandi induk maupun Kode Penghubung. Bila kata sandi induk lupa, brankas tidak bisa dibuka; bila Kode Penghubung hilang, brankas di cloud tidak bisa dibuka dari browser lain.
- Brankas dan cadangan web memakai skema 4, belum terbaca Android `v0.1.0`. Sinkronisasi Android–web menyusul di tahap terpisah; aplikasi iOS belum tersedia.
- Data web tersimpan di IndexedDB browser yang dipakai dan bisa hilang bila data situs atau penyimpanan browser dibersihkan. Simpan cadangan terenkripsi secara berkala.
- Sinkronisasi web hanya berjalan saat brankas terbuka; tidak ada sinkronisasi latar saat terkunci.
- Brankas hanya bisa terbuka di satu tab per browser. Tab kedua menampilkan pilihan untuk mengambil alih; tab lama langsung terkunci dan berhenti menyinkronkan. Browser tanpa Web Locks belum didukung.
- Tidak ada sidik jari atau isi otomatis di web. Papan klip dibersihkan 20 detik selama tab hidup, dengan batas izin browser; bila browser menolak akses papan klip atau tab ditutup, pembersihan tidak bisa dijamin dan UI memberi tahu pengguna.
- Iklan, analitik, dan CDN tidak dipakai; semua aset dan font disajikan dari origin sendiri, dan tanpa sinkronisasi aktif tidak ada permintaan `/api/*`.
- Versi web live di https://kuroveil.dawnnobility.workers.dev; laporan rilis dan auditnya hanya disimpan lokal di mesin pengembang.

## Pengembangan

### Prasyarat

- Rust edition 2024, versi stabil 1.94 atau lebih baru, dengan target Android: `rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`.
- Untuk build web: target WASM `rustup target add wasm32-unknown-unknown`. `wasm-pack` sudah menjadi devDependency dan terpasang lewat `npm install`.
- Node.js 26 dan npm.
- JDK 17 untuk Gradle.
- Android SDK dan NDK, plus `adb` untuk memasang APK. Android minimum API 24 (Android 7.0).
- Tauri CLI 2.13.1 lewat devDependency `@tauri-apps/cli` (dipanggil dengan `npx tauri`).
- Di Windows, build Android membutuhkan MSVC linker, Windows SDK, dan `llvm-rc.exe` dari NDK. Set `JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME`, `RC` (ke `llvm-rc.exe`), dan `INCLUDE` (header MSVC dan Windows SDK) sebelum menjalankan build.

### Menjalankan dan menguji

Dari root repo:

```powershell
npm install
cargo test --workspace
npm run typecheck
npm test
npm run build
```

`cargo test --workspace` menjalankan tes Rust workspace (`vault-core`, `vault-engine`, `vault-wasm`, dan service Tauri) di host. `npm run typecheck` memeriksa TypeScript aplikasi dan Worker, `npm test` menjalankan tes UI dan Web Worker di `src/` dengan Vitest, dan `npm run build` menghasilkan `dist/` yang dipakai shell Tauri.

Untuk web, jalankan `npm run dev:web` setelah `npm install`. Pada klon baru, jalankan `npm run build:wasm` (atau `npm run build:web`) sekali dulu, karena `dev:web` tidak membangun WASM dan `src/wasm/pkg/` tidak ikut repo. `dev:web` menjalankan Worker lokal di `127.0.0.1:8787` dan Vite web di `http://localhost:5174` dengan `/api` diproksi ke Worker.

Build dan pratinjau web:

```powershell
npm run build:web
npm run preview:web
```

`build:web` membangun WASM, menulis `dist-web/` (aset ber-hash, service worker, manifest, dan `_headers`), lalu menjalankan `scripts/periksa-web.mjs` untuk memeriksa CSP dan header keamanan, memastikan tidak ada skrip inline, tautan ke origin lain di HTML/CSS, atau source map, dan memastikan `sw.js` memuat aset utama. `preview:web` menyajikan `dist-web/` di port `4173` tanpa Worker; untuk menguji sinkronisasi lokal, gunakan `npx wrangler dev`. Mesin yang menjalankan `npm run deploy:web` perlu `npx wrangler login` lebih dulu; perintah itu membangun ulang `dist-web/` lalu men-deploy Worker `kuroveil` ke Cloudflare. Tidak ada akun, token, atau `account_id` di repo.

Perintah tes web:

- `npm run test:worker` menjalankan tes integrasi Worker dan Durable Object dengan Vitest pool Workers.
- `npm run test:e2e` membangun `dist-web/` lalu menguji alur lokal (`e2e/web-local.spec.ts`) terhadap `preview:web`.
- `npm run test:e2e:sync` membangun `dist-web/` lalu menguji sinkronisasi dua browser (`e2e-sync/web-sync.spec.ts`) terhadap `wrangler dev`.
- `npm run test:pwa` mengaudit PWA, offline, header, dan keamanan penyimpanan (`e2e/web-pwa.spec.ts`) terhadap build di `wrangler dev`.
- `npm run test:e2e:prod` menjalankan asap produksi (`e2e-prod/web-prod.spec.ts`) ke alamat live: header dan CSP, manifest dan ikon, PWA, alur lokal dan ekspor cadangan, sinkronisasi dua browser, serta offline setelah kunjungan pertama. Isi `KUROVEIL_E2E_BASE` lebih dulu, misalnya `$env:KUROVEIL_E2E_BASE = "https://kuroveil.dawnnobility.workers.dev"`; tanpa itu perintah berhenti dengan galat.
- `npm run audit:web` mencetak ukuran bundel dan total precache `dist-web/`, lalu gagal bila total melebihi 10 MiB, satu berkas melebihi 6 MiB, ada source map, `eval(`, atau `new Function(`, atau manifest tidak valid; jalankan setelah `npm run build:web`.
- `npm run icons:web` membuat ulang ikon PWA dari ikon aplikasi.

Tes Playwright membutuhkan Chromium Playwright; pasang sekali dengan `npx playwright install chromium`.

### Build APK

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

#### Keystore rilis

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

### Memasang APK

Hubungkan perangkat dengan USB debugging aktif atau jalankan emulator, lalu:

```powershell
adb install -r src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk
```

Ganti `arm64` dengan `arm`, `x86`, atau `x86_64` sesuai arsitektur perangkat atau emulator.

## Lisensi

Frasa sandi memakai [EFF Large Wordlist](https://www.eff.org/dice) (7.776 kata) dari Electronic Frontier Foundation, disertakan apa adanya di `crates/vault-core/src/eff_large_wordlist.txt` dengan lisensi [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
