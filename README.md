# Kuroveil

Password manager lokal-first untuk Android. Brankas terenkripsi disimpan di perangkat, tanpa akun, server, atau jaringan. Rust memegang kriptografi, kebijakan sesi, pencarian, dan generator; UI React hanya menampilkan apa yang diizinkan Rust.

Status: tahap awal; kode aplikasi belum ditulis.

## Yang direncanakan

- Brankas dibuat dengan kata sandi induk. Kata sandi tidak disimpan; Argon2id menurunkan kunci pembungkus, lalu kunci acak 32 byte mengenkripsi isi brankas dengan AES-256-GCM.
- Daftar entri hanya memperlihatkan judul, nama pengguna, dan penanda catatan. Kata sandi dan catatan rahasia baru terlihat setelah sidik jari atau kata sandi induk diverifikasi ulang.
- Nama pengguna bisa disalin tanpa verifikasi. Penyalinan kata sandi dilakukan di Rust, dan papan klip dibersihkan setelah 20 detik.
- Brankas terkunci sendiri setelah diam 2 menit atau 30 detik di latar belakang. Kunci membuang kunci dari memori dan membersihkan papan klip.
- Generator kata sandi acak dan frasa sandi EFF berjalan di Rust.
- Tanpa database. Satu berkas `vault.json` terenkripsi, ditulis atomik dengan cadangan terenkripsi.

## Rencana stack

- Core: Rust (`crates/vault-core`), tanpa Tauri, filesystem, atau jam dinding.
- Android: Tauri 2; plugin biometric dan clipboard dipanggil dari Rust.
- UI: React 19, Vite, Tailwind CSS 4, Zustand, `motion`.
- Uji: `cargo test`, Vitest, Testing Library.
- Web nanti: UI yang sama dengan `vault-wasm` di Cloudflare.

## Arah tampilan

Tirai mekanis: bidang gelap berlipat, grafit dan aluminium, satu lampu sinyal amber. Font Unbounded, Instrument Sans, dan JetBrains Mono dibundel lokal. Gerak hanya pada transform dan opacity, dan menghormati preferensi gerak minimal.

## Lisensi

Frasa sandi memakai [EFF Large Wordlist](https://www.eff.org/dice) dari Electronic Frontier Foundation, lisensi CC BY 3.0.
