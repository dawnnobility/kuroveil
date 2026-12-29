# 03_build — bangun aplikasi Android dari rencana

One job: membangun aplikasi Android dari rencana yang sudah disetujui, tugas demi tugas, sampai verifikasi dan audit APK lulus.

## Inputs
- Working (this run): `../../docs/superpowers/plans/2026-12-29-kuroveil-alur-harian.md`
- Reference (every run): `../../docs/superpowers/specs/2026-12-29-kuroveil-alur-harian-design.md`
- Reference (every run): `../../_shared/stack.md`
- Reference (every run): `../../GLOSSARY.md`

Do NOT load: kode proyek `pemula/` lain, tahap lain, percakapan lama, berkas keystore atau sandi lokal.

## Process
1. Jika salah satu input hilang atau kosong, berhenti dan sebut yang hilang.
2. Periksa frontmatter `status` rencana dan design doc. Bila salah satunya belum `approved`, berhenti dan sebut statusnya.
3. Jalankan tugas rencana berurutan, mulai dari Tugas 1. Setiap tugas berakhir dengan tes hijau dan commit di branch `main` lalu `git push origin main`; perbarui kotak centang tugas di rencana saat benar-benar selesai.
4. Jalankan tiap tugas sesuai teksnya: jangan mengubah aturan keamanan, teks UI yang dikunci, atau keputusan kunci design doc tanpa memperbarui spec lebih dulu.
5. Jangan commit keystore, `keystore.properties`, atau berkas `.jks`; jangan push `docs/superpowers/`, laporan (`stages/*/output/`), atau catatan kerja `.superpowers/`.
6. Setelah semua tugas rencana selesai, jalankan semua perintah verifikasi Tugas 17 dan audit APK rilis. Tulis hasilnya di `laporan.md` lalu tetapkan hasil check.

## Outputs
- `laporan.md` -> `output/`

## Check
Semua perintah verifikasi Tugas 17 dan audit APK lulus. Agen menulis `stages/03_build/output/check.md` dengan baris pertama `pass` atau `fail: <alasan>`; bila gagal, perbaiki di tempat dan ulangi check.
