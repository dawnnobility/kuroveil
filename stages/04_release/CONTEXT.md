# 04_release — memasang dan menguji APK rilis di perangkat

One job: memasang APK rilis hasil `03_build` dan mengujinya di perangkat.

## Inputs
- Working (this run): `../03_build/output/laporan.md`
- Reference (every run): `../../docs/superpowers/specs/2026-12-29-kuroveil-alur-harian-design.md`
- Reference (every run): `../../docs/superpowers/specs/2026-12-28-kuroveil-android-design.md` (daftar uji dasar Android)
- Reference (every run): `../../_shared/stack.md`

Do NOT load: kode proyek `pemula/` lain, tahap lain selain `laporan.md` dan design doc di atas, percakapan lama, berkas keystore atau sandi lokal.

## Process
1. Jika input kerja hilang atau kosong, berhenti dan sebut yang hilang.
2. Baca `laporan.md` tahap bangun. Pastikan `check.md`-nya `pass`, APK rilis bertanda tangan, audit APK lulus, dan path APK tercantum di laporan. Tahap ini tidak membuat atau menandatangani APK; itu pekerjaan `03_build`.
3. Pasang APK rilis dari path di laporan ke perangkat Android (atau emulator API 24 bila tidak ada perangkat fisik), lalu jalankan daftar uji Android di design doc dari awal sampai akhir, termasuk pemeriksaan papan klip, screenshot, recents, dan isi penyimpanan. Uji isi otomatis (Autofill) dan buka situs hanya untuk perangkat/emulator API 26+; di API 24–25 cukup periksa bahwa layanan Autofill tidak muncul dan aplikasi dasar tetap berjalan.
4. Catat tiap langkah uji, hasilnya, versi dan commit, path APK, serta catatan bila ada yang gagal ke `laporan-rilis.md`.
5. Jangan menandai rilis selesai bila ada langkah uji yang gagal atau belum dijalankan; tulis apa adanya dan sebut yang menghalangi.

## Outputs
- `laporan-rilis.md` -> `output/`

## Check
Oleh manusia: APK rilis terpasang di perangkat dan daftar uji Android di design doc lulus. Check oleh manusia, jadi tidak perlu `check.md`.
