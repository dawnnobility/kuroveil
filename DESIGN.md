---
mode: operate
surface: adaptive
theme: dark
color-strategy: restrained
world: "Tirai Baja"
version: 2
updated: 2026-12-29
---

# DESIGN — Kuroveil

Sumber kebenaran visual proyek ini. Semua layar, komponen, dan perubahan berikutnya mengikuti file ini. Ubah hanya untuk keputusan visual yang bertahan lama.

## 1. Arah

- **Produk:** password manager lokal-first untuk orang yang menyimpan kata sandi di perangkat sendiri; kini Android lewat Tauri, web menyusul.
- **Karakter:** presisi, sejuk, sedikit hangat.
- **Dunia:** brankas baja di balik tirai mekanis. Pelat anodisasi gelap, louver vertikal, takik sudut, dan satu sumber cahaya amber yang menandai akses terverifikasi.
- **Momen:** tirai terangkat saat brankas dibuka, dan laci rahasia saat verifikasi membuka akses ke kata sandi.
- **Tanda tangan:** louver/garis tirai + takik sudut pelat + tipografi serial mono.
- **Anti-contoh:** dasbor password manager gelap yang datar, gradient ungu-biru, kaca buram bertumpuk, atau kartu neon dengan glow di mana-mana.

**Thesis:** brankas di balik tirai mekanis — pelat gelap bertakik dengan satu cahaya amber; menolak dasbor password manager generik dan glassmorphism ungu-biru.

## 1b. Direktif direktur

- **Pasangan tipografi & alasan:** Unbounded 600 untuk display; Instrument Sans 400–600 untuk UI; JetBrains Mono 400–500 untuk label teknis, indeks, nama pengguna, dan rahasia. Unbounded sudah jadi suara merek; mono memberi kontras peran yang jelas tanpa menambah keluarga font.
- **Strategi warna & material:** restrained gelap. Obsidian sebagai tanah, graphite sebagai pelat, steel sebagai garis rambut, fog untuk teks sekunder, aluminium untuk teks utama, amber untuk aksi dan indikator, ember untuk hover, alert untuk bahaya. Material dari CSS: pelat dengan kilau atas, takik sudut, louver, grid halus.
- **Komposisi hero:** layar kunci dan buat memakai dua kolom di desktop (judul + fakta keamanan di kiri, panel formulir bertakik di kanan). Brankas memakai top bar merek + status, rel kontrol di kiri, daftar kartu berindeks di kanan. Di ponsel semua menumpuk.
- **Ritme section & bidang:** top bar tipis → rel kontrol → daftar kartu atau keadaan kosong → overlay. Semua di tanah gelap; variasi dari pelat graphite, sumur obsidian, dan garis amber.
- **Alur CTA & form:** aksi utama amber; sekunder bergaris; salin nama pengguna langsung; reveal/salin rahasia lewat verifikasi; detail menjadi laci kanan di desktop dan sheet bawah di ponsel; formulir dan verifikasi menjadi dialog di desktop.
- **Gerak:** tirai naik 0,7 dtk dengan stagger 0,04 dtk; kartu masuk 240 ms; dialog/sheet naik 24 px dalam 260 ms; hover/press 120–150 ms; toast 180 ms; reduced motion hanya opacity.
- **Risiko kreatif:** latar dibangun dari louver berlapis dan detail menjadi laci samping di desktop. Layak karena tirai adalah nama dan mekanisme produk.
- **Alasan memilih:** arah ini paling dekat dengan mekanisme produk dan tetap mudah dipindai untuk tugas Operate.

## 2. Warna

Strategi: restrained, gelap. Dipakai di ponsel saat cahaya rendah dan di desktop; amber hanya untuk hal yang penting.

| Token | Nilai | Peran | Kontras |
|---|---|---|---|
| `--color-kv-obsidian` | `#0A0C0E` | latar halaman, sumur input | — |
| `--color-kv-graphite` | `#14181C` | pelat, kartu, dialog | — |
| `--color-kv-steel` | `#232A31` | garis rambut dekoratif, batas kartu | — |
| `--color-kv-line` | `#2B343C` | pemisah halus, garis dalam | — |
| `--color-kv-edge` | `#5E6975` | batas kontrol interaktif | 3,2:1 di graphite; 3,5:1 di obsidian |
| `--color-kv-aluminium` | `#D5DBE0` | teks utama | 12,8:1 di graphite; 14,0:1 di obsidian |
| `--color-kv-fog` | `#8A949E` | teks sekunder | 5,8:1 di graphite; 6,4:1 di obsidian |
| `--color-kv-amber` | `#F2A33A` | aksi utama, indikator, fokus | 8,6:1 di graphite; teks obsidian di atasnya 9,4:1 |
| `--color-kv-ember` | `#C97B1E` | hover aksi utama | teks obsidian di atasnya 5,9:1 |
| `--color-kv-alert` | `#E0645A` | bahaya dan galat | 5,2:1 di graphite; 5,7:1 di obsidian |

Warna yang bekerja: amber untuk aksi utama, status terbuka, fokus, dan nilai yang baru terungkap; alert untuk hapus dan galat; fog untuk metadata. Bidang warna dunia: latar louver, garis tepi tirai, dan garis kunci di tepi atas panel.

Material & dekorasi: kilau atas 1 px, bayangan pelat lembut, takik sudut 2 px, louver berulang, grid blueprint di latar, dan glow amber tipis hanya di tombol utama. Tidak ada gradient teks.

## 3. Tipografi

| Peran | Family | Sumber | Weight/Style | Ukuran | Line-height | Tracking |
|---|---|---|---|---|---|---|
| Display/H1 | Unbounded Variable | lokal, OFL | 600 | clamp(2rem, 5vw, 3.5rem) | 1,05 | -0,02em |
| H2 | Unbounded Variable | lokal, OFL | 600 | 1,5–1,875rem | 1,15 | -0,015em |
| Body | Instrument Sans Variable | lokal, OFL | 400/500/600 | 16px+ | 1,55–1,65 | 0 |
| Label field | Instrument Sans Variable | lokal, OFL | 500 | 14px | 1,4 | 0 |
| Label teknis/eyebrow | JetBrains Mono Variable | lokal, OFL | 500 | 12px | 1,4 | 0,16–0,22em, uppercase |
| Data/rahasia | JetBrains Mono Variable | lokal, OFL | 400/500 | 14px | 1,55 | 0 |

- Body minimum 16 px; teks informatif minimum 12 px. Tidak ada teks informatif di bawah 12 px.
- **Rentang suara:** Unbounded hanya untuk judul dan merek; Instrument Sans untuk kerja; JetBrains Mono untuk serial, username, dan rahasia. Kontras peran terlihat dari uppercase bertracking dan angka indeks.
- Display tidak memakai tracking lebih rapat dari -0,02em.

## 4. Material, spasi, radius, elevasi

- Skala spasi: 4, 8, 12, 16, 20, 24, 32, 48, 64.
- Density: nyaman. Padding halaman 16 px di ponsel, 24–32 px di desktop; padding panel 20–24 px; gap kartu 12 px.
- Radius & bentuk: kontrol 4 px, panel 6 px, pil status penuh. Sudut tajam tetap terasa di takik dan garis.
- Elevasi & material: `.kv-panel` memakai pelat gradient tipis, inset highlight atas, border steel, dan bayangan bawah lembut. `.kv-brackets` menambah takik amber di kiri atas dan fog di kanan bawah. `.kv-inset` adalah sumur obsidian bergaris steel untuk nilai rahasia dan panel generator.
- Fokus: outline amber 2 px, offset 2 px, di semua kontrol.
- Motion: lihat §6.

## 5. Komponen & state

- **Button:** `.kv-btn` tinggi minimum 44 px; primer amber dengan glow tipis; sekunder bergaris `kv-edge`; tenang untuk aksi sampingan; bahaya bergaris alert. Press turun 1 px, hover 140 ms. Ikon selalu `aria-hidden`, teks tombol tetap.
- **Input:** `.kv-input` dengan label terlihat, ikon kiri opsional, border `kv-edge`, fokus amber, `aria-invalid` memakai border alert. Placeholder tidak dipakai untuk data palsu.
- **Pilihan tunggal:** segmented control dua segmen (Kata sandi / Frasa sandi) dengan `aria-pressed`.
- **Card:** kartu entri berindeks: nomor serial mono, judul, nama pengguna mono, ikon catatan, tombol salin 44 px. Border steel; hover border fog dan sorot kiri amber; bukan kartu bersarang.
- **Navigation:** top bar merek + indikator status. Tidak ada rail navigasi multi-halaman karena aplikasi satu layar per fase.
- **List:** daftar kartu grid 1 kolom di ponsel, 2 kolom di layar lebar; keadaan kosong berupa panel putus-putus dengan ikon dan teks yang sudah ditentukan.
- **Feedback:** toast dengan ikon centang dan garis amber; status memuat dengan spinner; galat inline alert dengan ikon; sukses diumumkan lewat `role="status"`.
- **Signature moves:** louver di latar tirai; takik sudut di panel formulir, detail, dan verifikasi; strip status mono berisi fakta keamanan di rel brankas.

## 6. Motion

- Durasi: feedback 120–150 ms, transisi state 150–240 ms, dialog/sheet 260 ms, tirai 450–700 ms (sudah ada).
- Easing: `cubic-bezier(0.22, 1, 0.36, 1)` untuk masuk; CSS ease-out untuk hover.
- Prinsip: Operate — fungsional, tanpa loop dekoratif, tanpa koreografi entrance. Tirai naik saat unlock adalah satu-satunya momen besar dan sudah menjadi perilaku produk.
- `prefers-reduced-motion`: tirai memakai opacity; CSS keyframes (spinner, toast, pop, fade) dimatikan; motion React memakai opacity tanpa geser.
- Properti yang dianimasikan: transform, opacity, color, background-color, border-color, box-shadow.

## 7. Voice & copy

- Bahasa: Indonesia; sapaan netral (tanpa "Anda" di tombol), kalimat pendek, kata kerja spesifik.
- Semua copy lama dipertahankan apa adanya; tambahan hanya label ringkas yang menjelaskan keadaan (jumlah entri, status terbuka/terkunci, strip keamanan) dan bersumber dari data nyata.
- Tombol 2–4 kata. Galat: masalah + cara pulih, dari Rust.

## 8. Do / Don't

**Do**
- Pertahankan tanah gelap, amber sebagai satu-satunya aksen, dan tipografi yang sudah ditetapkan.
- Pertahankan tirai louver, takik sudut, dan label mono di layar utama dan overlay.
- Jaga target sentuh 44 px, fokus terlihat, dan kontras teks AA.
- Pakai ikon lucide satu set dengan peran yang konsisten.

**Don't**
- Gradient teks, kaca buram berlapis, ungu-biru neon, emoji sebagai ikon, atau glow berlebih.
- Kartu bersarang tanpa fungsi, trio kartu ikon seragam, atau loop dekoratif.
- Menyebut proses atau alat bantu di kode atau DOM.

## 9. Verifikasi

- [ ] Dirender dan dilihat di 1440px, 390px, plus 320px overflow
- [ ] Director check lolos
- [ ] Kontras teks dan batas kontrol lolos AA
- [ ] Fokus keyboard terlihat; target 44px
- [ ] Reduced motion bermakna
- [ ] Semua state: hover, fokus, aktif, nonaktif, memuat, galat, kosong, terverifikasi
- [ ] Tidak ada error konsol atau permintaan gagal
- [ ] Catatan sisa: uji perangkat Android fisik belum dilakukan untuk perubahan UI ini.
