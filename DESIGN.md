---
mode: operate
surface: adaptive
theme: dual (malam default, fajar opsional)
color-strategy: restrained
world: "Selubung Malam"
version: 4
updated: 2026-12-30
---

# DESIGN — Kuroveil

Sumber kebenaran visual proyek ini. Semua layar, komponen, dan perubahan berikutnya mengikuti file ini. Ubah hanya untuk keputusan visual yang bertahan lama.

## 1. Arah

- **Produk:** password manager lokal-first untuk orang yang menyimpan kata sandi di perangkat sendiri; Android lewat Tauri, web menyusul.
- **Karakter:** tenang, berwibawa, seperti buku besar rahasia yang disimpan di balik tirai beludru.
- **Dunia:** berkas rahasia di atas meja beludru hijau tua. Lembar kertas krem polos, panel bertepi tipis dengan kurung sudut emas, stempel lilin, dan pita aksen yang bisa diganti pemilik brankas. Kuroveil berarti tirai hitam: nama dan fungsinya bertemu di selubung yang menutupi rahasia sampai pemiliknya membuka.
- **Momen:** kertas rahasia terungkap dari balik beludru saat brankas dibuka; cap verifikasi muncul di samping kata sandi yang baru ditampilkan; panel Pengaturan terasa seperti membuka laci alat tulis.
- **Tanda tangan:** kertas krem polos tanpa garis latar, kurung sudut tipis, segel `K` di BrandMark, dan display Fraunces dengan aksen miring.
- **Anti-contoh:** dasbor password manager gelap yang datar, gradient ungu-biru, kaca buram bertumpuk, kartu neon dengan glow, atau emoji sebagai ikon.

**Thesis:** buku besar rahasia di atas beludru — kertas krem polos dan tinta gelap di atas beludru hijau tua, dengan satu aksen permata yang bisa dipilih; menolak dasbor password manager generik dan glassmorphism ungu-biru.

## 1b. Direktif direktur

- **Pasangan tipografi & alasan:** Fraunces (variable, dengan italic) untuk display dan judul. Bentuk serifnya seperti buku besar dan memberi rasa dokumen rahasia; italic dipakai untuk penekanan (`kv-display-em`). Instrument Sans 400–600 untuk UI dan formulir; JetBrains Mono 400–500 untuk label teknis, indeks, nama pengguna, URL, dan rahasia. Tiga keluarga, peran jelas: serif untuk suara, sans untuk kerja, mono untuk data.
- **Strategi warna & material:** restrained. Malam (default): beludru hijau gelap sebagai tanah, kertas krem sebagai lembar, tinta cokelat gelap di atas kertas, emas untuk aksi dan indikator, alert merah bata untuk bahaya. Fajar (opsional): linen hangat sebagai tanah, kertas tetap terang, aksen menjadi tinta tua. Aksen Emas (default), Zamrud, Nilam, Delima hanya mengganti peran aksen, bukan warna kertas.
- **Komposisi hero:** layar kunci, buat, dan brankas memakai dua kolom di desktop: rel kiri untuk merek, judul, fakta keamanan, dan kontrol; kolom kanan untuk formulir, daftar entri, atau panel. Di ponsel semua menumpuk dan rel menjadi header ringkas.
- **Ritme section & bidang:** BrandBar tipis (segel + merek + status + tombol pengaturan) → rel/lembar → daftar kartu kertas atau keadaan kosong → overlay. Latar halaman polos sesuai tema: beludru hijau gelap di Malam, linen hangat di Fajar, tanpa pola, garis, atau gradien.
- **Alur CTA & form:** aksi utama mengisi warna aksen dengan tinta gelap; sekunder bergaris; salin nama pengguna dan URL langsung tanpa verifikasi; reveal/salin kata sandi lewat verifikasi; detail menjadi laci kanan di desktop dan sheet bawah di ponsel; formulir, verifikasi, dan pengaturan menjadi dialog/sheet.
- **Gerak:** naik halus `cubic-bezier(0.22, 1, 0.36, 1)`; dialog/sheet masuk 220–260 ms; kartu 220 ms berurutan; hover/press 100–150 ms; toast 180 ms. Reduced motion dihormati lewat preferensi sistem atau pilihan `Dikurangi` di Pengaturan.
- **Risiko kreatif:** seluruh UI duduk di atas beludru polos yang tenang dengan lembar kertas krem polos, bukan sekadar kartu gelap. Layak karena nama Kuroveil adalah tirai dan produk ini menyimpan lembar rahasia; latar polos membiarkan kertas dan segel menjadi bintang.
- **Alasan memilih:** arah ini menyatukan nama, fungsi, dan suasana; kontras kertas di atas beludru membuat daftar entri mudah dipindai untuk tugas Operate.

## 2. Warna

Strategi: restrained, dua tema. Tema `malam` aktif lewat `html[data-theme="malam"]` (default), `fajar` lewat `html[data-theme="fajar"]`. Aksen aktif lewat `html[data-accent="emas|zamrud|nilam|delima"]`. Semua token didefinisikan di `src/index.css` (@theme static).

### Malam (beludru)

| Token | Nilai | Peran | Kontras |
|---|---|---|---|
| `--color-kv-obsidian` | `#0C1714` | latar halaman, sumur gelap | — |
| `--color-kv-graphite` | `#13231D` | panel gelap, isian tenang | — |
| `--color-kv-steel` | `#21362D` | garis rambut dekoratif | — |
| `--color-kv-line` | `#264036` | pemisah halus | — |
| `--color-kv-edge` | `#74907F` | batas kontrol interaktif | ≥3:1 di beludru |
| `--color-kv-aluminium` | `#F1E8D5` | teks utama di beludru | ≥12:1 di obsidian |
| `--color-kv-fog` | `#B9AE95` | teks sekunder di beludru | ≥5:1 di obsidian |
| `--color-kv-amber` | `#E8BF6A` (emas) | aksen, fokus, indikator | ≥8:1 di obsidian |
| `--color-kv-ember` | `#CFA24E` | hover aksen | — |
| `--color-kv-alert` | `#F59B8B` | bahaya dan galat | ≥5:1 di obsidian |

### Kertas (berlaku di kedua tema)

`.kv-panel`, `.kv-entry`, `.kv-inset`, dan `.kv-paper` mem-scope ulang variabel ke tinta kertas: `--color-kv-paper #F7F0E0` (lembar), `--color-kv-paper-raised #FDF8EC` (lembar terangkat), `--color-kv-paper-well #ECE1C9` (sumur/baris), `--color-kv-aluminium #261F16` (tinta utama), `--color-kv-fog #665944` (tinta sekunder), `--color-kv-edge #8A7A60` (batas kontrol), `--color-kv-amber` = `--color-kv-amber-paper`, `--color-kv-ember` = `--color-kv-ember-paper`, `--color-kv-alert` = `--color-kv-alert-paper`. Artinya util seperti `text-kv-aluminium` atau `border-kv-steel` otomatis benar di beludru maupun kertas.

| Aksen | `--color-kv-amber` (di beludru) | `--color-kv-amber-paper` (di kertas) | `--color-kv-accent-fill` |
|---|---|---|---|
| `emas` (default) | `#E8BF6A` | `#754F10` | `#E6BA61` |
| `zamrud` | `#77D9B0` | `#12624A` | `#6FD4A9` |
| `nilam` | `#AEC0FF` | `#33479E` | `#A8BCFF` |
| `delima` | `#F7A0B0` | `#96283F` | `#F598A9` |

Teks di atas isi aksen memakai `--color-kv-on-accent #10130F` (tema malam) atau `#FBF6E9` (fajar). Tema Fajar memetakan ulang peran permukaan gelap ke linen hangat: `--color-kv-obsidian #E6DBC5`, `--color-kv-graphite #D9CCB1`, `--color-kv-steel #C6B797`, `--color-kv-line #C2B18F`, `--color-kv-edge #7B705C`, `--color-kv-aluminium #1E2B24`, `--color-kv-fog #4B584E`, `--color-kv-alert #9E2B20`, `--color-kv-veil #12211C`.

Warna yang bekerja: aksen hanya untuk aksi utama, status terbuka, fokus, nilai yang baru terungkap, dan pilihan aktif; alert untuk hapus dan galat; fog untuk metadata. Tidak ada gradient teks.

Material & dekorasi: `.kv-panel` dan `.kv-entry` adalah kertas krem polos (`#F7F0E0`) tanpa garis latar, pola, atau gradien, dengan kilau atas 1 px, border steel, dan bayangan lembut; `.kv-brackets` kurung sudut; `.kv-scrim` tirai gelap untuk overlay. Tidak ada garis aksen menumpuk di tepi atas panel. Latar halaman `html`/`body` polos: `#0C1714` di Malam, `#E6DBC5` di Fajar; tidak ada lapisan beludru, garis latar, cahaya sudut, atau gradien.

## 3. Tipografi

| Peran | Family | Sumber | Weight/Style | Ukuran | Line-height | Tracking |
|---|---|---|---|---|---|---|
| Display/H1 | Fraunces Variable | lokal, OFL | 560 (judul), 480 italic untuk aksen | clamp(2,1rem, 4,6vw, 3,3rem) di layar utama | 1,04–1,06 | -0,015em |
| H2 / judul panel | Fraunces Variable | lokal, OFL | 560 | 1,25–1,5rem | 1,15–1,25 | -0,015em |
| Merek | Fraunces Variable | lokal, OFL | 600 | 1,25rem | 1 | -0,01em |
| Body | Instrument Sans Variable | lokal, OFL | 400/500/600 | 16px+ | 1,55–1,65 | 0 |
| Label field | Instrument Sans Variable | lokal, OFL | 600 | 14px | 1,4 | 0 |
| Label teknis/eyebrow | JetBrains Mono Variable | lokal, OFL | 500 | 12px | 1,4 | 0,18em, uppercase |
| Data/rahasia/username/URL | JetBrains Mono Variable | lokal, OFL | 400/500 | 13–14px | 1,55 | 0 |
| Lencana jenis, tag, indeks kartu | JetBrains Mono Variable | lokal, OFL | 400 | 12px | 1,4–1,6 | 0,06–0,1em |

- Fraunces hanya subset Latin yang dibundel (`@font-face` manual di `src/index.css` dari `@fontsource-variable/fraunces`, normal dan italic) agar muatan tetap ringan; Instrument Sans dan JetBrains Mono lewat `@fontsource-variable`.
- Body minimum 16 px; teks informatif minimum 12 px, termasuk lencana jenis, tag, indeks kartu, status, dan subjudul merek. Tidak ada teks informatif di bawah 12 px.
- **Rentang suara:** Fraunces hanya untuk judul, merek, dan penekanan; Instrument Sans untuk kerja; JetBrains Mono untuk label teknis, indeks kartu, username, URL, dan rahasia. Kontras peran terlihat dari serif vs sans vs mono.
- Display tidak memakai tracking lebih rapat dari -0,02em; italic hanya untuk penekanan aksen, bukan seluruh judul.

## 4. Material, spasi, radius, elevasi

- Skala spasi: 4, 8, 12, 16, 20, 24, 32, 48, 64.
- Density: nyaman. Padding halaman 16 px di ponsel, 28–32 px di desktop; padding panel 20–24 px; gap kartu 12 px.
- Radius & bentuk: kontrol 4 px, panel 6 px, kartu entri 5 px, pil status penuh, tombol ikon bulat penuh. Sudut tegas tetap terasa di garis dan kurung.
- Elevasi & material: `.kv-panel` dan `.kv-entry` memakai lembar kertas polos tanpa garis latar atau gradien, kilau atas tipis, border steel, dan bayangan beludru lembut. `.kv-inset` adalah sumur kertas untuk nilai rahasia dan panel generator. Latar halaman polos sesuai tema (lihat §2).
- Fokus: outline aksen 2 px, offset 2 px, di semua kontrol; pilihan tunggal memakai `:has(input:focus-visible)` agar seluruh kartu pilihan menandai fokus.
- Motion: lihat §6.

## 5. Komponen & state

- **BrandBar:** segel `K` (BrandMark: kotak beludru gelap dengan dua lengkung emas dan lubang kunci krem) + kata merek Fraunces + subjudul mono "Brankas rahasia"; di kanan pil status (titik + TERBUKA/TERKUNCI/…) dan tombol ikon Buku periksa + Pengaturan 44 px. Di bawah 380 px pil status disembunyikan agar merek tidak bertabrakan dengan tombol. Hadir di semua fase: buat, kunci, brankas.
- **BrandMark sebagai ikon aplikasi:** segel yang sama dipakai untuk launcher Android (adaptif: latar `#0C1714`, foreground BrandMark 72% di safe zone, monochrome putih untuk ikon bertema), ikon Tauri desktop/mobile, dan favicon. Semua dihasilkan dari satu sumber gambar agar tidak melenceng dari segel di dalam aplikasi.
- **Splash peluncuran:** jendela native memakai `#0C1714` dengan segel BrandMark di tengah, lalu lapisan `LaunchSplash` in-app menutupi muatan sebelum aplikasi siap. Segel digambar ulang: bingkai memudar (720 ms), dua lengkung emas tergambar dari atas ke bawah (1440 ms, lengkung kanan mulai 280 ms), lalu lubang kunci muncul (880 ms, mulai 1040 ms) dan kata merek + "BRANKAS RAHASIA" naik halus (840 ms, mulai 1040 ms). Setelah siap, splash bertahan minimal 2 detik lalu keluar 640 ms: latar splash melebur ke transparan sehingga latar beranda terkunci terbuka, kata merek memudar, dan segel terbang mengecil ke posisi segel BrandBar (`data-kv-mark-anchor`) tepat saat lapisan dilepas. Latar mengikuti tema aktif; di Fajar splash memakai linen hangat.
- **Button:** `.kv-btn` tinggi minimum 44 px; `.kv-btn-primary` mengisi warna aksen dengan tinta gelap; `.kv-btn-secondary` bergaris edge dengan teks aksen; `.kv-btn-quiet` netral; `.kv-btn-danger` bergaris alert; `.kv-btn-solid-danger` mengisi alert untuk konfirmasi hapus (teks kertas). `.kv-icon-btn` bulat 44 px. Press turun 1 px (kecuali reduced motion), hover 140 ms. Ikon selalu `aria-hidden`, teks tombol tetap.
- **Input:** `.kv-input` tinggi minimum 44 px, border field, fokus aksen dengan halo tipis, `aria-invalid` memakai border alert. Placeholder tidak dipakai untuk data palsu. Field URL memakai ikon tautan; checkbox favorit memakai kelas `.kv-option` dengan bintang.
- **Pilihan tunggal:** `.kv-option` kartu pilihan dengan `.kv-radio-dot` (tema, aksen, gerakan, status bawaan). `data-selected="true"` mengisi border dan titik aksen. Segmented control dua segmen (Kata sandi / Frasa sandi) memakai `aria-pressed`. Tab aktif generator/pengaturan bawaan dan chip saringan aktif memakai border dan teks aksen dengan latar `bg-kv-obsidian`, bukan latar aksen transparan, agar teks aksen tetap lolos AA di tema Fajar.
- **Card:** kartu entri `.kv-entry`: indeks serial mono 12 px di kolom kiri bergaris (disembunyikan di bawah 380 px agar judul entri mendapat ruang), judul entri 16 px semibold, nama pengguna dan domain URL mono 12 px dengan tinta sekunder penuh, lencana jenis 12 px di baris judul, tag 12 px dan ikon catatan/2FA di baris bawah, bintang favorit (`role="img" aria-label="Favorit"`), tombol salin nama pengguna dan salin URL 44 px (hanya bila URL ada). Border steel; hover border edge dan garis aksen kiri; bukan kartu bersarang.
- **Detail:** laci kanan di desktop, sheet bawah di ponsel. Menampilkan nama pengguna + tombol salin, URL (`nilai-url`) + tombol salin URL, lencana favorit (`lencana-favorit`), kata sandi dan catatan tersembunyi dengan tombol Tampilkan/Salin yang diikat verifikasi.
- **Formulir entri:** dialog di desktop dengan tombol tutup ikon 44 px di kanan atas header dan Batal di bawah; field Judul, Nama pengguna, Kata sandi (meter kekuatan 4 ruas + label Lemah/Cukup/Kuat/Sangat kuat, `aria-live="polite"`), URL (opsional), favorit, Catatan, tag, dan 2FA. Chip tag, tombol hapus tag, dan saran tag setinggi 44 px. Generator bawaan mengikuti prefs.
- **Pengaturan:** dialog/sheet "RUANG KENDALI" berisi tema (kartu pratinjau Malam/Fajar), aksen (Emas/Zamrud/Nilam/Delima), gerakan (Ikuti sistem/Penuh/Dikurangi), bahasa (Indonesia/English), dan bawaan generator (mode, panjang/jumlah kata, opsi karakter, preset). Tersimpan di `localStorage` (`kuroveil-prefs`). Pilihan bahasa mengganti seluruh teks UI dan pesan galat yang dikenal; atribut `<html lang>` ikut diperbarui.
- **Navigation:** satu baris BrandBar; tidak ada rail navigasi multi-halaman karena aplikasi satu layar per fase. Tombol back Android menutup overlay teratas lebih dulu (pengaturan, detail, formulir, verifikasi, konfirmasi) dan mengabaikannya saat aksi overlay sedang sibuk; tanpa overlay, back kembali ke perilaku keluar bawaan sistem.
- **List:** daftar kartu grid 1 kolom di ponsel, 2 kolom di layar lebar; keadaan kosong berupa panel putus-putus dengan ikon dan teks yang sudah ditentukan.
- **Feedback:** toast kertas dengan ikon centang dan garis aksen; status memuat dengan spinner; galat inline alert dengan ikon; sukses diumumkan lewat `role="status"`.
- **Signature moves:** bidang polos di belakang seluruh aplikasi; kertas polos di setiap panel dan kartu; segel `K` di BrandBar, favicon, ikon aplikasi, dan splash; kurung sudut pada overlay.

## 6. Motion

- Durasi: feedback 100–150 ms, transisi state 150–240 ms, dialog/sheet 220–260 ms, masuk kartu 220 ms berurutan 24 ms, laci detail 240 ms. Splash: gambar lengkung 1440 ms, lubang kunci 880 ms, tahan minimal 2 detik, keluar 640 ms sambil segel mendarat ke segel BrandBar.
- Easing: `cubic-bezier(0.22, 1, 0.36, 1)` (`--ease-kv`) untuk masuk; ease-out untuk hover.
- Prinsip: Operate — fungsional, tanpa loop dekoratif, tanpa koreografi entrance yang berlebihan. Pembukaan brankas, laci detail, dan penggambaran segel saat peluncuran adalah momen gerak utama.
- Reduced motion: `html[data-motion="reduced"]` (dari preferensi sistem saat pilihan "Ikuti sistem", atau pilihan "Dikurangi") mematikan animasi/transisi CSS dan membuat komponen Motion hanya berubah opacity tanpa geser. Splash langsung ditutup tanpa animasi gambar saat konten siap. Store `usePrefs` menyediakan `useMotionReduced()`; komponen memakai hook ini, bukan `useReducedMotion` langsung.
- Properti yang dianimasikan: transform, opacity, color, background-color, border-color, box-shadow, serta `stroke-dashoffset` khusus animasi gambar segel di splash.

## 7. Voice & copy

- Bahasa: Indonesia; sapaan netral (tanpa "Anda" di tombol), kalimat pendek, kata kerja spesifik.
- Copy lama dipertahankan apa adanya; tambahan hanya label ringkas yang menjelaskan keadaan (jumlah entri, status terbuka/terkunci, strip keamanan, label pengaturan) dan bersumber dari data nyata.
- Tombol 2–4 kata. Galat: masalah + cara pulih, dari Rust. Pesan salin: "Nama pengguna disalin", "URL disalin", "Kata sandi disalin".
- Label pengaturan memakai bahasa sehari-hari: "Tema", "Aksen", "Gerakan", "Bawaan generator", "Ikuti sistem", "Penuh", "Dikurangi".

## 8. Do / Don't

**Do**
- Pertahankan tanah polos sesuai tema (beludru hijau gelap di Malam, linen hangat di Fajar), kertas krem polos, dan satu aksen permata yang bisa dipilih pemilik.
- Pertahankan Fraunces untuk display, Instrument Sans untuk UI, JetBrains Mono untuk data.
- Jaga kontras AA di kedua tema dan keempat aksen; uji elemen kertas dan elemen beludru.
- Jaga target sentuh 44 px, fokus terlihat, dan reduced motion di kedua jalur (sistem dan preferensi aplikasi).
- Pakai ikon lucide satu set dengan peran yang konsisten.

**Don't**
- Garis latar, garis buku, pola, atau gradien pada kertas; kertas harus tetap polos.
- Gradient teks, kaca buram berlapis, ungu-biru neon, emoji sebagai ikon, atau glow berlebih.
- Kartu bersarang tanpa fungsi, trio kartu ikon seragam, atau loop dekoratif.
- Menyebut proses atau alat bantu di kode atau DOM.

## 9. Verifikasi

- [x] Dirender dan dilihat di 1440px, 390px, plus 320px tanpa overflow horizontal
- [x] Director check lolos
- [x] Kontras teks dan batas kontrol lolos AA di Malam dan Fajar
- [x] Fokus keyboard terlihat; target 44px
- [x] Reduced motion bermakna (sistem dan pilihan aplikasi)
- [x] Semua state: hover, fokus, aktif, nonaktif, memuat, galat, kosong, terverifikasi, pengaturan di semua fase
- [x] Tidak ada error konsol atau permintaan gagal
- [ ] Catatan sisa: perubahan audit UI ini belum diuji di perangkat Android sampai build rilis berikutnya dipasang dan diperiksa.
