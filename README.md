# Kuroveil

Password manager lokal-first untuk Android, dengan versi web PWA yang memakai inti Rust yang sama lewat WASM. Brankas terenkripsi disimpan di penyimpanan privat aplikasi atau IndexedDB browser, tanpa akun dan tanpa pemulihan kata sandi induk. Rust memegang kriptografi, kebijakan sesi, pencarian, generator, impor, cadangan, dan logika sinkronisasi; UI React hanya menampilkan apa yang diizinkan Rust.

## Status fase Android

Fase alur harian, isi brankas, dan cadangan sudah dibangun. Logika Rust dan UI React diuji di host, APK rilis split-per-abi bertanda tangan dibangun ulang, dan manifest tiap APK diaudit tanpa izin `INTERNET` atau izin berbahaya, tanpa backup otomatis, dan dengan `FLAG_SECURE`. Uji di perangkat fisik atau emulator, termasuk isi otomatis, buka situs, dan sidik jari, masih pekerjaan tahap rilis.

Yang sudah berjalan:

- Brankas dibuat dengan kata sandi induk. Kata sandi tidak disimpan; Argon2id menurunkan kunci pembungkus, lalu kunci acak 32 byte mengenkripsi isi brankas dengan AES-256-GCM. Biaya KDF dikalibrasi saat pembuatan brankas dan disimpan di header envelope.
- Entri berjenis Login, Kartu, dan Catatan, dengan tag, favorit, pencarian, saring tag, dan urutan. Daftar hanya memperlihatkan metadata; kata sandi, catatan, field Kartu, dan riwayat baru terlihat setelah sidik jari atau kata sandi induk diverifikasi ulang.
- Riwayat kata sandi menyimpan sampai 5 kata sandi lama per entri Login, tampil di detail setelah verifikasi, tanpa tombol salin.
- Kode 2FA (TOTP) dihitung di Rust dan tampil dengan cincin hitung mundur. Formulir menerima rahasia Base32 atau tautan `otpauth://totp`.
- Buku periksa brankas menampilkan jumlah semua entri serta daftar entri Login dengan kata sandi lemah, dipakai ulang, basi (lebih dari 180 hari), atau tanpa 2FA.
- Buka situs membuka URL `http` atau `https` entri Login di browser perangkat.
- Nama pengguna bisa disalin tanpa verifikasi. Penyalinan field rahasia (kata sandi, catatan, field Kartu) dilakukan di Rust, dan papan klip dibersihkan setelah 20 detik.
- Ganti kata sandi induk, kunci otomatis setelah diam 2 menit atau 30 detik di latar belakang, dan jeda 2–30 detik setelah tiga kali salah kata sandi induk. Jeda berlaku sama untuk aplikasi dan isi otomatis, serta tetap ada setelah aplikasi ditutup.
- Cadangan terenkripsi bisa diekspor, diuji tanpa mengubah brankas, dipulihkan dengan mode ganti (dari layar kunci atau Pengaturan) atau gabung (hanya di Pengaturan). Pengingat cadangan muncul setelah 30 hari sejak ekspor terakhir, atau 7 hari sejak entri tertua bila belum pernah ekspor, dan bisa ditunda 7 hari.
- Impor entri Login dari CSV atau Bitwarden JSON tanpa enkripsi, maksimal 4 MiB dan 2.000 baris atau item. Entri lama tidak ditimpa dan duplikat dilewati.
- Isi otomatis Android 8+ (API 26+) untuk entri Login lewat layanan Autofill sistem. Butuh kata sandi induk, tanpa sidik jari.
- Generator kata sandi acak dan frasa sandi EFF berjalan di Rust.
- Bahasa Indonesia dan Inggris, tema Malam dan Fajar, serta buka dengan sidik jari.
- Tanpa database. Isi brankas ada di `vault.json` terenkripsi, ditulis atomik dengan cadangan terenkripsi `vault.bak.json`. Status jeda disimpan di `throttle.json` dan hanya berisi hitungan serta waktu, tanpa data rahasia.

## Status fase web

Versi web live di https://kuroveil.dawnnobility.workers.dev dengan UI yang sama seperti Android: inti Rust yang sama dikompilasi ke WASM lewat `vault-wasm`, aplikasi bisa dipasang sebagai PWA dan dibuka kembali saat offline, dan sinkronisasi opsional memakai Kode Penghubung lewat Worker Cloudflare. Tanpa sinkronisasi aktif, web tidak mengirim permintaan `/api/*`.

Verifikasi produksi selesai untuk header keamanan dan CSP, PWA dan ikon, offline setelah kunjungan pertama, alur lokal dan ekspor cadangan, serta sinkronisasi dua browser lewat Kode Penghubung. Laporan rilis dan laporan audit fase web hanya artefak lokal di mesin pengembang dan tidak ikut repo.

Brankas dan cadangan web memakai skema 4. APK Android `v0.1.0` tidak diubah pada fase web dan belum bisa membuka brankas skema 4. Sinkronisasi Android–web menyusul di tahap terpisah, dan aplikasi iOS belum tersedia.

## Prasyarat

- Rust edition 2024, versi stabil 1.94 atau lebih baru, dengan target Android: `rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`.
- Untuk build web: target WASM `rustup target add wasm32-unknown-unknown`. `wasm-pack` sudah menjadi devDependency dan terpasang lewat `npm install`.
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

`cargo test --workspace` menjalankan tes Rust workspace (`vault-core`, `vault-engine`, `vault-wasm`, dan service Tauri) di host. `npm run typecheck` memeriksa TypeScript aplikasi dan Worker, `npm test` menjalankan tes UI dan Web Worker di `src/` dengan Vitest, dan `npm run build` menghasilkan `dist/` yang dipakai shell Tauri.

## Menjalankan versi web

Versi live ada di https://kuroveil.dawnnobility.workers.dev. Untuk pengembangan lokal, dari root repo setelah `npm install`:

```powershell
npm run dev:web
```

Pada klon baru, jalankan `npm run build:wasm` (atau `npm run build:web`) sekali sebelum `npm run dev:web`, karena `npm run dev:web` tidak membangun WASM dan `src/wasm/pkg/` tidak ikut repo.

`npm run dev:web` menjalankan Worker lokal di `127.0.0.1:8787` dan Vite web di `http://localhost:5174` dengan `/api` diproksi ke `127.0.0.1:8787`, jadi sinkronisasi bisa diuji secara lokal.

```powershell
npm run build:web
npm run preview:web
```

`npm run build:web` membangun WASM, lalu menghasilkan `dist-web/` (aset ber-hash, service worker, manifest, dan `_headers`) dan menjalankan `scripts/periksa-web.mjs` untuk memeriksa keamanan build: CSP dan header keamanan, tidak ada skrip inline atau tautan ke origin lain di HTML/CSS, tidak ada source map, dan `sw.js` memuat aset utama. `npm run preview:web` menyajikan `dist-web/` di port `4173` tanpa Worker; untuk menguji sinkronisasi lokal gunakan `npx wrangler dev`.

Perintah pemeriksaan dan tes web:

- `npm test` menjalankan tes UI dan tes Web Worker di dalam `src/` dengan Vitest.
- `npm run typecheck` memeriksa TypeScript aplikasi dan Worker.
- `npm run test:worker` menjalankan tes integrasi Worker dan Durable Object dengan Vitest pool Workers.
- `npm run test:e2e` membangun `dist-web/` lalu menjalankan Playwright untuk alur lokal (`e2e/web-local.spec.ts`) terhadap `preview:web`.
- `npm run test:e2e:sync` membangun `dist-web/` lalu menjalankan Playwright untuk sinkronisasi dua browser (`e2e-sync/web-sync.spec.ts`) terhadap `wrangler dev`.
- `npm run test:pwa` menjalankan Playwright untuk audit PWA, offline, header, dan keamanan penyimpanan (`e2e/web-pwa.spec.ts`) terhadap build di `wrangler dev`.
- `npm run test:e2e:prod` menjalankan asap produksi (`e2e-prod/web-prod.spec.ts`) terhadap alamat live: header dan CSP, manifest dan ikon, PWA, alur lokal dan ekspor cadangan, sinkronisasi dua browser, serta offline setelah kunjungan pertama. Isi `KUROVEIL_E2E_BASE` lebih dulu, misalnya `$env:KUROVEIL_E2E_BASE = "https://kuroveil.dawnnobility.workers.dev"`; tanpa itu perintah berhenti dengan galat.
- `npm run audit:web` mencetak tabel ukuran bundel dan total precache `dist-web/`, lalu gagal bila total melebihi 10 MiB, satu berkas melebihi 6 MiB, ada source map, `eval(`, atau `new Function(`, atau manifest tidak valid; jalankan setelah `npm run build:web`.
- `npm run icons:web` membuat ulang ikon PWA dari ikon aplikasi.

Tes Playwright membutuhkan Chromium Playwright; pasang sekali dengan `npx playwright install chromium`.

`npm run deploy:web` membangun ulang `dist-web/` lalu men-deploy Worker `kuroveil` ke Cloudflare. Mesin yang menjalankannya perlu `npx wrangler login` lebih dulu; tidak ada akun, token, atau `account_id` di repo.

## PWA dan sinkronisasi web

Bagian ini berlaku untuk versi live di https://kuroveil.dawnnobility.workers.dev.

- **Memasang PWA.** Buka aplikasi di browser yang mendukung service worker, lalu pilih menu pasang aplikasi dari browser (biasanya "Pasang aplikasi" atau "Tambahkan ke layar utama"). Service worker hanya menyimpan kerangka aplikasi (HTML, JavaScript, CSS, font, ikon, dan WASM ber-hash); permintaan `/api/*` tidak pernah di-cache dan tidak dialihkan ke `index.html`.
- **Penyimpanan browser.** Brankas tersimpan di IndexedDB `kuroveil-web` sebagai Envelope terenkripsi bersama `syncMeta` dan keadaan jeda; `localStorage` hanya berisi preferensi tampilan `kuroveil-prefs`. Data tersimpan di browser yang dipakai dan bisa hilang bila data situs atau penyimpanan browser dibersihkan. Simpan cadangan terenkripsi secara berkala dan jangan hanya bergantung pada satu browser.
- **Sinkronisasi opsional.** Tanpa akun. Aktifkan sinkronisasi di Pengaturan setelah verifikasi kata sandi induk, lalu bagikan Kode Penghubung (`KV1.<roomId>.<kunci>`) ke browser baru lewat "Punya Kode Penghubung?" di layar awal. Kode bersifat rahasia: siapa pun yang memegangnya bisa membaca ciphertext dan menghapus ruang cloud, tetapi tetap butuh kata sandi induk untuk membuka brankas. Server Cloudflare hanya menyimpan Envelope terenkripsi dan tidak bisa memulihkan kata sandi induk maupun Kode Penghubung. Sinkronisasi hanya berjalan saat brankas terbuka; tidak ada sinkronisasi latar saat terkunci.
- **Satu tab aktif.** Brankas hanya bisa terbuka di satu tab pada browser yang sama. Tab kedua menampilkan pilihan untuk mengambil alih; tab lama langsung terkunci dan berhenti menyinkronkan. Browser tanpa Web Locks belum didukung.
- **Khusus web.** Tidak ada sidik jari atau isi otomatis di web. Papan klip dibersihkan otomatis setelah 20 detik selama tab hidup, dengan batas izin browser; bila browser menolak akses papan klip atau tab ditutup, pembersihan tidak bisa dijamin dan UI memberi tahu pengguna.
- **Skema dan kompatibilitas.** Brankas dan cadangan web memakai skema 4 (dengan Penanda Hapus dan data sinkronisasi), belum terbaca Android `v0.1.0`. Sinkronisasi Android menyusul di tahap terpisah.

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

- Buat brankas, buka, lalu tambah, ubah, dan hapus entri Login, Kartu, dan Catatan. Isi tag, favorit, URL, dan 2FA (Base32 maupun tempelan `otpauth://totp`).
- Ubah kata sandi entri Login dan periksa riwayat (maksimal 5) di detail. Saring daftar dengan chip tag, cari kata dari judul, nama pengguna, URL, atau tag, dan ganti urutan.
- Buka Buku periksa: empat bagian tampil, total sesuai, dan menekan judul item membuka detail entri.
- Salin nama pengguna tanpa verifikasi, lalu salin tiap field rahasia setelah verifikasi; tempel ke aplikasi lain sebelum dan sesudah 20 detik untuk memastikan papan klip dibersihkan.
- Verifikasi sidik jari untuk aksi rahasia (atau kata sandi induk bila emulator tanpa sensor atau biometrik gagal).
- Buka situs dari detail Login: URL `http`/`https` terbuka di browser, URL tanpa skema ditambah `https://`, skema lain ditolak, dan tombol tidak muncul di Kartu atau Catatan.
- Ekspor cadangan, uji cadangan dengan sandi benar dan salah, pulihkan mode ganti dari layar kunci dan Pengaturan, gabung dari Pengaturan, lalu coba pengingat cadangan dan tombol tunda.
- Impor CSV dan Bitwarden JSON: pratinjau menampilkan jumlah, sandi induk diminta, impor tidak menimpa entri lama, duplikat dilewati, dan batal tidak menambah apa pun.
- Isi otomatis (perangkat atau emulator API 26+): aktifkan layanan Kuroveil di pengaturan isi otomatis Android, buka formulir login aplikasi lain, pilih entri, dan pastikan nama pengguna serta kata sandi terisi. Coba sandi induk salah untuk melihat jeda, lalu batal, dan pastikan jeda yang sama menahan buka brankas di aplikasi. Di API 24–25 pastikan status tidak tersedia dan aplikasi tetap berjalan.
- Ganti bahasa ke English lalu buka pemilih berkas, Buku periksa, dan activity isi otomatis: teks mengikuti bahasa aplikasi.
- Ganti kata sandi induk: brankas terbuka dengan sandi baru, cadangan lama tetap bisa dipulihkan dengan sandi lama, dan sesi isi otomatis yang aktif dibatalkan.
- Biarkan aplikasi di latar 30 detik sampai terkunci, lalu buka lagi dengan sidik jari.
- Ganti enrollment sidik jari, lalu pastikan fallback kata sandi induk tetap membuka brankas.
- Pastikan screenshot dan rekaman layar diblokir, pratinjau recent apps kosong, dan `vault.json` di penyimpanan aplikasi hanya berisi ciphertext.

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
- Satu tab aktif per browser; browser tanpa Web Locks belum didukung.
- Tidak ada sidik jari atau isi otomatis di web. Papan klip dibersihkan 20 detik selama tab hidup, dengan batas izin browser; bila browser menolak akses papan klip, pembersihan tidak bisa dijamin.
- Iklan, analitik, dan CDN tidak dipakai; semua aset dan font disajikan dari origin sendiri, dan tanpa sinkronisasi aktif tidak ada permintaan `/api/*`.
- Versi web live di https://kuroveil.dawnnobility.workers.dev; laporan rilis dan auditnya hanya disimpan lokal di mesin pengembang.

## Struktur repo

```text
kuroveil/
├── crates/
│   ├── vault-core/        kriptografi, envelope, skema 4, merge, sesi, generator, pencarian, impor, URL, TOTP
│   ├── vault-engine/      layanan bersama Android dan web: alur brankas, impor, cadangan, sinkronisasi
│   └── vault-wasm/        pembungkus WASM untuk browser
├── src/                   UI React 19, Vite, Tailwind CSS 4, Zustand, motion; adaptor Tauri dan web
├── src-tauri/             shell Tauri 2, perintah IPC, plugin sistem Android, adapter biometrik dan papan klip
│   └── gen/android/       proyek Android hasil tauri android init, layanan isi otomatis, activity autentikasi
├── worker/                Worker Cloudflare dan Durable Object VaultRoom untuk sinkronisasi
├── public/                aset statis web dan _headers
├── scripts/               pemeriksa build web, laporan bundel, pembuat ikon
├── e2e/                   tes Playwright alur lokal dan audit PWA
├── e2e-sync/              tes Playwright sinkronisasi dua browser
├── e2e-prod/              tes Playwright asap produksi
├── docs/                  panduan rak dokumen produk
├── stages/                kontrak tahap kerja
├── _shared/               stack dan konvensi proyek
├── _templates/            templat kontrak tahap
├── _tools/                skrip pemeriksa tautan
├── Cargo.toml             workspace Rust
├── package.json           dependensi dan skrip npm
├── vite.config.ts         build Tauri ke dist/
├── vite.web.config.ts     build web PWA ke dist-web/
├── wrangler.jsonc         konfigurasi Worker kuroveil dan aset dist-web/
└── README.md
```

## Lisensi

Frasa sandi memakai [EFF Large Wordlist](https://www.eff.org/dice) (7.776 kata) dari Electronic Frontier Foundation, disertakan apa adanya di `crates/vault-core/src/eff_large_wordlist.txt` dengan lisensi [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
