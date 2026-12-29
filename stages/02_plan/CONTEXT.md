# 02_plan — rencana implementasi dari desain

One job: mengubah design doc fase alur harian, isi brankas, dan cadangan menjadi rencana implementasi bertugas kecil yang bisa dieksekusi tanpa menebak.

## Inputs
- Working (this run): `../../docs/superpowers/specs/2026-12-29-kuroveil-alur-harian-design.md`
- Reference (every run): `../../_shared/stack.md`
- Reference (every run): `../../GLOSSARY.md`

Do NOT load: kode proyek `pemula/` lain, keluaran tahap lain, percakapan lama.

## Process
1. Baca frontmatter design doc. Bila `status` belum `approved`, rencana hanya boleh ditulis sebagai draf `review` untuk ditinjau bersama; jangan mulai eksekusi dan jangan tandai `approved`.
2. Tulis rencana bertugas berurutan dengan path berkas tepat, antarmuka, dan tes di tiap tugas, langsung ke `docs/superpowers/plans/` (lihat [docs/CONTEXT.md](../../docs/CONTEXT.md)).
3. Jangan mengubah aturan main, batas keamanan, atau keputusan kunci design doc secara diam-diam; catat perbedaan sebagai pertanyaan untuk pengguna.
4. Minta pengguna meninjau rencana dan memilih cara eksekusi; setelah design doc dan rencana `approved`, `03_build` dan `04_release` sudah tersedia.

## Outputs
- `2026-12-29-kuroveil-alur-harian.md` -> `docs/superpowers/plans/`

## Check
Pengguna membaca dan menyetujui rencana; frontmatter `status` di `docs/superpowers/plans/2026-12-29-kuroveil-alur-harian.md` berubah menjadi `approved`, dan `python -I _tools/links.py` hijau. Check oleh manusia, jadi tidak perlu `check.md`.
