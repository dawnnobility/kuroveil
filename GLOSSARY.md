# Kuroveil — Glosarium

Kosakata domain password manager. Satu istilah dipilih untuk UI, kode, dan dokumen; istilah Inggris di `_Avoid_` tetap boleh dipakai di nama tipe kode bila disebut di sini.

## Brankas & rahasia

**Brankas**:
Satu kumpulan **Entri** milik pengguna, disimpan sebagai satu **Envelope** terenkripsi di berkas `vault.json`. Di kode: `Vault` untuk isi terdekripsi, `Envelope` untuk berkasnya.
_Avoid_: Database, akun, vault (di teks UI)

**Entri**:
Satu akun tersimpan: `id`, `title`, `username`, `password`, dan `notes` opsional.
_Avoid_: Item, record, akun (di kode; "akun" boleh di teks UI)

**Metadata**:
Bagian **Entri** yang boleh tampil di daftar tanpa verifikasi: `title`, `username`, dan ada atau tidaknya catatan (`has_notes`).
_Avoid_: Data publik, info

**Rahasia**:
`password` dan `notes` sebuah **Entri**. Hanya boleh dilihat atau disalin setelah verifikasi sidik jari atau kata sandi induk.
_Avoid_: Kata sandi (untuk notes), konten sensitif

**Kata sandi induk**:
Rahasia pengguna untuk membuka **Brankas**. Tidak pernah disimpan; hanya dipakai untuk menurunkan **KEK**. Di kode: `master_password`.
_Avoid_: Master key, password utama, PIN

## Kriptografi & penyimpanan

**DEK (Data Encryption Key)**:
Kunci acak 32 byte yang mengenkripsi payload **Brankas** dengan AES-256-GCM. Dibungkus **KEK** saat disimpan, dan dibuang dari memori saat brankas terkunci.
_Avoid_: Kunci vault, kunci enkripsi

**KEK (Key Encryption Key)**:
Kunci 32 byte hasil Argon2id dari **Kata sandi induk** dan salt. Hanya hidup selama satu operasi buka/kunci.
_Avoid_: Kunci master, kunci turunan

**Envelope**:
Berkas JSON terenkripsi: `format`, `vault_id`, `kdf`, `key_wrap`, `payload`. Semua yang tersimpan di disk adalah **Envelope**; tidak ada plaintext.
_Avoid_: File vault, database

**Segel** (`Sealed`):
Pasangan `nonce` dan `ciphertext` (termasuk tag GCM) dalam **Envelope**.

**AAD**:
Additional Authenticated Data: byte domain yang diikat ke enkripsi tanpa dienkripsi. Nilainya tetap: `kuroveil/v1/key-wrap` dan `kuroveil/v1/payload`.

## Sesi & akses

**Terkunci** / **Terbuka**:
Status **Sesi**. Terkunci: tidak ada DEK di memori. Terbuka: DEK dan **Brankas** terdekripsi ada di memori Rust.
_Avoid_: Login/logout, aktif/nonaktif

**Sesi**:
State runtime di `vault-core` yang memegang status terkunci/terbuka, waktu aktivitas, **Izin rahasia**, dan sewa papan klip. Di kode: `Session`.

**Kunci otomatis**:
Perpindahan ke **Terkunci** karena tombol kunci, diam 2 menit, atau latar belakang 30 detik. Efeknya: DEK dibuang, **Izin rahasia** dihapus, papan klip dibersihkan.

**Izin rahasia**:
Izin 60 detik tetap untuk satu **Entri** setelah verifikasi sidik jari atau **Kata sandi induk**. Tidak diperpanjang oleh pemakaian; dibatalkan saat lock atau aplikasi masuk latar belakang.
_Avoid_: Grace period, sesi biometrik

**Buka dengan sidik jari**:
Fitur opt-in untuk membuka **Brankas** memakai **DEK** yang dibungkus kunci Keystore lewat `biometric_cipher`. Bukan pengganti **Kata sandi induk**; selalu ada fallback kata sandi induk.
_Avoid_: Login biometrik, passwordless

**Selubung Malam**:
Arah visual Kuroveil: latar polos sesuai tema (beludru hijau gelap di Malam, linen hangat di Fajar), kertas krem bergaris untuk panel, satu aksen permata, dan segel `K` di BrandMark. Di kode: token `@theme` `kv-*`, komponen `BrandMark` dan `LaunchSplash`.
_Avoid_: Tirai mekanis, beludru bergaris, Cyberpunk, neon, glassmorphism
