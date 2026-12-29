# 01_design — desain produk & sistem Kuroveil

One job: menulis design doc fase alur harian, isi brankas, dan cadangan yang siap diubah jadi rencana tanpa pertanyaan besar tersisa.

## Inputs
- Working (this run): `brief.md` (permintaan dan batasan pengguna, 28–29 Des 2026)
- Reference (every run): `../../_shared/stack.md`
- Reference (every run): `../../GLOSSARY.md`

Do NOT load: kode proyek `pemula/` lain, berkas panduan alat bantu, tahap lain, percakapan lama.

## Process
1. Jika input kerja hilang atau kosong, berhenti dan sebut yang hilang.
2. Tulis design doc bertanggal dengan frontmatter `status: review` langsung ke `docs/superpowers/specs/`; jangan menyalinnya ke `output/` (lihat [docs/CONTEXT.md](../../docs/CONTEXT.md)).
3. Perbarui `GLOSSARY.md` bila ada istilah yang mengeras; fakta versi dan konvensi tinggal di `_shared/stack.md`.
4. Minta persetujuan pengguna; setelah disetujui ubah frontmatter `status` menjadi `approved`.

## Outputs
- `2026-12-29-kuroveil-alur-harian-design.md` -> `docs/superpowers/specs/`

## Check
Pengguna membaca dan menyetujui dokumen; frontmatter `status` di `docs/superpowers/specs/2026-12-29-kuroveil-alur-harian-design.md` berubah dari `review` ke `approved`. Check oleh manusia, jadi tidak perlu `check.md`. Sebelum design doc disetujui, tahap 02 tidak boleh menandai rencananya `approved`.
