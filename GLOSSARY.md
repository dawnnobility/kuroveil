# Kuroveil — Glosarium

Kosakata domain password manager. Satu istilah dipilih untuk UI, kode, dan dokumen; istilah Inggris di `_Avoid_` tetap boleh dipakai di nama tipe kode bila disebut di sini.

## Brankas & rahasia

**Brankas**:
Satu kumpulan **Entri** milik pengguna, disimpan sebagai satu **Envelope** terenkripsi di berkas `vault.json` (Android) atau IndexedDB `kuroveil-web` (web). Di kode: `Vault` untuk isi terdekripsi, `Envelope` untuk berkasnya.
_Avoid_: Database, akun, vault (di teks UI)

**Entri**:
Satu benda tersimpan dengan **Jenis entri** `login`, `card`, atau `note`: `id`, `title`, `tags`, `favorite`, `notes`, dan field khusus jenisnya.
_Avoid_: Item, record, akun (di kode; "akun" boleh di teks UI)

**Jenis entri**:
Salah satu dari `login` (Login), `card` (**Kartu**), atau `note` (**Catatan**). Jenis menentukan field wajib dan field yang harus kosong; jenis tidak diganti saat mengubah entri di UI.
_Avoid_: Tipe item, kategori (untuk jenis)

**Kartu**:
**Entri** berjenis `card` dengan **Rahasia** `card`: `holder`, `number` (12–19 digit), `expiry` (`MM/YY`), dan `securityCode` (3–4 digit). Tidak punya nama pengguna, kata sandi, URL, atau 2FA.
_Avoid_: Kartu kredit, kartu debit (di kode)

**Catatan**:
**Entri** berjenis `note` yang isinya hanya catatan wajib; tidak punya nama pengguna, kata sandi, URL, 2FA, atau `card`.
_Avoid_: Catatan aman, secure note (di teks UI)

**Tag**:
Label pendek pada **Entri** untuk mengelompokkan dan menyaring: maksimal 10 per entri, 1–24 karakter, unik tanpa peduli huruf besar/kecil. Tag adalah **Metadata**, bukan **Rahasia**.
_Avoid_: Folder, kategori, label

**Riwayat kata sandi**:
Daftar maksimal 5 kata sandi lama milik **Entri** Login, terbaru dulu, berisi `password` dan `replacedAt`. Bertambah saat kata sandi berubah; termasuk **Rahasia** dan tidak punya tombol salin.
_Avoid_: Password history (di teks UI), riwayat akun

**Metadata**:
Bagian **Entri** yang boleh tampil di daftar tanpa verifikasi: `id`, `kind`, `title`, `username`, `hasNotes`, `url`, `favorite`, `hasTotp`, `tags`, `historyCount`, `createdAt`, `updatedAt`. Tidak pernah memuat kata sandi, catatan, isi kartu, atau riwayat.
_Avoid_: Data publik, info

**Rahasia**:
Nilai yang hanya boleh dilihat atau disalin setelah verifikasi sidik jari atau kata sandi induk: `password` (Login), `notes` (semua jenis), field kartu pada **Kartu**, dan **Riwayat kata sandi**. Di kode: `SecretField`.
_Avoid_: Kata sandi (untuk notes atau kartu), konten sensitif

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
Berkas JSON terenkripsi: `format`, `vault_id`, `kdf`, `key_wrap`, `payload`. `payload` yang terdekripsi memuat `schema` (3 di aplikasi Android `v0.1.0`, 4 di web), **Entri**, pengaturan, dan mulai skema 4 **Penanda Hapus** serta `sync`. Di Android brankas ada di `vault.json` dengan cadangan terenkripsi `vault.bak.json`; di web IndexedDB `kuroveil-web` menyimpan **Envelope** terenkripsi bersama `syncMeta` dan keadaan jeda, tanpa plaintext rahasia.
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
Perpindahan ke **Terkunci** karena tombol kunci, diam melewati `idleLockMs`, atau latar belakang melewati `backgroundGraceMs`. Efeknya: DEK dibuang, **Izin rahasia** dihapus, papan klip dibersihkan, dan **Impor** tertunda dibuang. Di web, latar berarti tab tersembunyi dan kunci otomatis juga menghentikan sinkronisasi.

**Izin rahasia**:
Izin 60 detik tetap untuk satu **Entri** setelah verifikasi sidik jari atau **Kata sandi induk**. Tidak diperpanjang oleh pemakaian; dibatalkan saat lock atau aplikasi masuk latar belakang.
_Avoid_: Grace period, sesi biometrik

**Jeda setelah salah**:
Jeda wajib setelah **Kata sandi induk** salah tiga kali berturut-turut: 2, 4, 8, 16, lalu 30 detik. Hitungan disimpan di `throttle.json` di folder data aplikasi Android atau store `throttle` di IndexedDB web, dipakai bersama aplikasi dan **Isi otomatis** di Android, dan tetap ada setelah proses mati; sukses mereset. Berlaku untuk buka brankas, verifikasi, ganti kata sandi, ekspor, uji/pulihkan cadangan, dan impor. Di kode: `TOO_MANY_ATTEMPTS`.
_Avoid_: Rate limit, throttle, banned

**Buka dengan sidik jari**:
Fitur opt-in untuk membuka **Brankas** memakai **DEK** yang dibungkus kunci Keystore lewat `biometric_cipher`. Bukan pengganti **Kata sandi induk**; selalu ada fallback kata sandi induk.
_Avoid_: Login biometrik, passwordless

## Alur harian & cadangan

**Kode 2FA**:
Kode TOTP 6 atau 8 digit dari rahasia `totp` entri Login, dihitung Rust dan ditampilkan bersama sisa detik. Rahasia 2FA tidak pernah dikirim balik ke UI; tautan `otpauth://totp` bisa ditempel di formulir dan diurai lewat `parse_otpauth`.
_Avoid_: Authenticator, OTP, Google Authenticator

**Buku periksa**:
Laporan dari `vault_health`: jumlah semua entri, lalu daftar entri Login dengan kata sandi lemah (di bawah 40 bit), dipakai ulang, basi (lebih dari 180 hari sejak kata sandi terakhir diubah), atau tanpa 2FA. Bagian kata sandi dan 2FA hanya memeriksa Login.
_Avoid_: Audit, laporan keamanan

**Buka situs**:
Tombol di detail **Entri** Login untuk membuka `url` lewat browser perangkat. URL dirapikan dan hanya boleh `http` atau `https`; tanpa skema ditambah `https://`. Di kode: `entry_open_site`.
_Avoid_: Buka di WebView, tautan eksternal

**Isi otomatis**:
Layanan Android API 26+ yang menawarkan pengisian nama pengguna dan kata sandi **Entri** Login ke formulir aplikasi lain. Butuh **Kata sandi induk**, hanya untuk Login, tanpa sidik jari. Di kode: `KuroveilAutofillService`, `AutofillAuthActivity`.
_Avoid_: Autofill (di teks UI), pengisi otomatis, keyboard

**Sesi Autofill**:
Sesi singkat di memori Rust (token sekali pakai, berlaku 60 detik) setelah **Kata sandi induk** benar di layar isi otomatis. Berakhir saat entri diisi, dibatalkan, kedaluwarsa, kata sandi induk diganti, atau brankas dipulihkan/digabung.

**Impor**:
Memasukkan **Entri** Login baru dari berkas CSV atau Bitwarden JSON tanpa enkripsi, maksimal 4 MiB dan 2.000 baris/item. Entri lama tidak pernah ditimpa; duplikat dilewati. Di kode: `ImportPreview`, `ImportResult`.
_Avoid_: Sinkronisasi, restore, migrasi

**Cadangan**:
Berkas **Envelope** JSON yang diekspor pengguna untuk disimpan di luar aplikasi. Bisa diuji atau dipulihkan.
_Avoid_: Backup (di teks UI), dump

**Uji cadangan**:
Memilih **Cadangan** dan membukanya dengan kata sandi induk cadangan tanpa mengubah **Brankas**; hasilnya jumlah entri, skema berkas, dan apakah berasal dari brankas yang sama. Di kode: `vault_verify_backup`.
_Avoid_: Verifikasi restore, cek file

**Pulihkan**:
Memakai **Cadangan** untuk mengganti seluruh **Brankas** (mode `replace`: isi, pengaturan, `vault_id`, kunci, dan mencabut buka dengan sidik jari) atau **Gabung** (mode `merge`). Mode `replace` tersedia juga dari layar kunci, kecuali saat sinkronisasi web aktif: matikan sinkronisasi lebih dulu. Ekspor cadangan web tidak pernah memuat Kode Penghubung atau data `sync`.
_Avoid_: Restore, import

**Gabung**:
Mode pulihkan `merge` yang menggabungkan **Entri** cadangan ke **Brankas** saat ini: `id` baru ditambahkan, `id` yang sama dimenangkan `updatedAt` yang lebih baru; bila `updatedAt` sama (termasuk sama-sama kosong), teks JSON kanonik yang lebih besar menang secara deterministik. Pengaturan, `vault_id`, dan kunci tidak berubah. Di web, mode ini tetap boleh saat sinkronisasi aktif dan mempertahankan `sync` lokal; hasilnya ikut di-push seperti perubahan biasa. Alur "Gabung dengan Kode Penghubung" terpisah: menghubungkan browser baru ke **Ruang Sinkronisasi**, bukan mode pulihkan.
_Avoid_: Sinkronisasi, merge (di teks UI)

**Pengingat cadangan**:
Banner di daftar entri saat brankas terbuka dan sudah 30 hari sejak ekspor terakhir, atau 7 hari sejak entri tertua bila belum pernah ekspor; bisa ditunda 7 hari. Cap waktu ada di preferensi lokal `kuroveil-prefs` (`lastBackupAt`, `backupSnoozeUntil`).
_Avoid_: Notifikasi, alarm

## Sinkronisasi

**Kunci Sinkronisasi**:
Kunci acak 32 byte di dalam payload **Brankas** (`sync.key`, atau `sync.pendingKey` selama rotasi **Kode Penghubung** belum tuntas). Diturunkan lewat HMAC-SHA256 menjadi otorisasi server; bukan **Kata sandi induk** dan tidak pernah disimpan di luar payload terenkripsi.
_Avoid_: Sync key, token, API key

**Kode Penghubung**:
Teks `KV1.<roomId>.<kunci>` untuk menghubungkan browser atau perangkat lain ke **Ruang Sinkronisasi** yang sama. Diperlakukan sebagai rahasia karena pemegangnya bisa membaca ciphertext dan menimpa ruang cloud, tetapi tidak bisa membuka **Brankas** tanpa **Kata sandi induk**.
_Avoid_: Kode sync, pairing code, undangan

**Ruang Sinkronisasi**:
Satu ruang Durable Object berisi satu **Envelope** terenkripsi dan nomor revisinya, dialamatkan `roomId` 32 karakter heksadesimal. `roomId` bukan `vault_id`.
_Avoid_: Akun, bucket, folder cloud

**Penanda Hapus**:
Catatan `{ id, deletedAt }` di payload **Brankas** skema 4 agar **Entri** yang dihapus tidak hidup kembali saat **Gabung** atau sinkronisasi. Tombstone menang bila `deletedAt >= updatedAt`. Di kode: `tombstone`.
_Avoid_: Sampah, recycle bin, soft delete

**Konflik kata sandi induk**:
Keadaan setelah penggabungan saat kedua sisi mengganti **Kata sandi induk** sebelum sempat sinkron; UI meminta pengguna memilih pembungkus lokal atau cloud, isi entri sudah tergabung. Di kode: `MASTER_PASSWORD_CONFLICT`.
_Avoid_: merge conflict, password conflict

## Tampilan

**Selubung Malam**:
Arah visual Kuroveil: latar polos sesuai tema (beludru hijau gelap di Malam, linen hangat di Fajar), kertas krem bergaris untuk panel, satu aksen permata, dan segel `K` di BrandMark. Di kode: token `@theme` `kv-*`, komponen `BrandMark` dan `LaunchSplash`.
_Avoid_: Tirai mekanis, beludru bergaris, Cyberpunk, neon, glassmorphism
