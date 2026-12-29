# Brief pengguna — Kuroveil (28 Des 2026)

Catatan permintaan dan batasan dari percakapan sebelum desain ditulis. Fakta di sini adalah input; keputusan desain ada di design doc `docs/superpowers/specs/2026-12-28-kuroveil-android-design.md`.

## Permintaan

- Password manager dengan frontend React + Vite + Tailwind CSS dan core Rust untuk operasi kriptografi; bahasa Indonesia.
- Nama **Kuroveil** (黒 *kuro* + *veil*), visual sangat futuristik dengan animasi menarik; arah yang dipilih: **tirai mekanis**.
- Fokus utama aplikasi mobile, tetapi nanti ada versi web memakai server Cloudflare yang sudah terhubung. Rencana memakai WASM; Rust sebagai "main character".
- Saat pertama dibuka: membuat kata sandi induk. Saat dibuka lagi: memasukkan kata sandi induk untuk membuka brankas, lalu melihat daftar akun (metadata saja).
- Tombol salin untuk kata sandi; pengguna sempat ragu apakah melihat kata sandi perlu memasukkan kata sandi lagi.
- Bingung apakah database diperlukan.

## Keputusan yang sudah dipegang pengguna

- **Jalur 1**: Android native dulu lewat Tauri 2, lalu web WASM; iOS native menyusul saat ada Mac/CI.
- Nama **Kuroveil**.
- Sidik jari untuk aksi rahasia: menampilkan/menyalin kata sandi dan catatan rahasia perlu verifikasi sidik jari; menyalin nama pengguna tidak.
- Tanpa database: cukup satu berkas brankas terenkripsi.
- Struktur folder memakai ICM (folder sebagai kontur kerja); design doc dan rencana implementasi di `docs/superpowers/`; belum ada kode aplikasi.

## Batasan

- Keamanan di atas kenyamanan. Jangan menulis kriptografi sendiri; pakai pustaka mapan.
- Android v1 lokal-only; web/Cloudflare dan iOS bukan bagian rencana Android.
- Biaya Rp0: hanya tool gratis dan paket gratis Cloudflare untuk fase web nanti.
- UI dan dokumen berbahasa Indonesia; identifier kode berbahasa Inggris.
- Belum menulis kode pada tahap desain dan perencanaan ini.

## Permintaan 29 Des 2026

- Kerjakan seluruh saran alur harian, isi brankas yang masih dangkal, dan cadangan; tutup juga sisa fase. Web dan WASM nanti.
- Alur harian: isi otomatis Android untuk Login, impor CSV/Bitwarden JSON, buka situs dari detail entri.
- Isi brankas: jenis entri Login/Kartu/Catatan, tag, riwayat kata sandi, pencarian tag, buku periksa `no2fa`.
- Cadangan: uji cadangan, pulihkan dengan mode ganti/gabung, pengingat cadangan.
- Batas: tanpa izin `INTERNET`, tanpa kamera/QR, tanpa kriptografi sendiri, tanpa pemulihan kata sandi induk, tanpa ekstensi browser; dependensi baru hanya `jni` untuk target Android. Autofill hanya API 26+.
