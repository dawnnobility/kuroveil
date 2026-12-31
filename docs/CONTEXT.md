# docs — rak produk Kuroveil

Satu rumah untuk artefak produk yang dibaca manusia dan agen saat membangun Kuroveil. Mengikuti konvensi `docs/superpowers/` di proyek `pemula/`.

| Folder | Isi |
|---|---|
| `superpowers/specs/` | design doc bertanggal, frontmatter `type: design-doc` dan `status` |
| `superpowers/plans/` | rencana implementasi bertanggal, frontmatter `type: implementation-plan` dan `status` |

## Aturan rak

- Tahap `01_design` menulis design doc langsung ke `superpowers/specs/`; tahap `02_plan` menulis rencana langsung ke `superpowers/plans/`. Tidak ada salinan di `stages/NN/output/`.
- Nama berkas: `YYYY-MM-DD-kuroveil-<fase>-design.md` dan `YYYY-MM-DD-kuroveil-<fase>.md`.
- Status disimpan di frontmatter: `review` selama menunggu persetujuan pengguna, `approved` setelah disetujui. Rencana tidak boleh dieksekusi sebelum design doc dan rencana berstatus `approved`.
- Fakta yang sudah mapan tinggal di satu tempat: istilah di [GLOSSARY.md](../GLOSSARY.md), versi dan konvensi di [_shared/stack.md](../_shared/stack.md). Dokumen produk menaut ke sana, tidak menyalin.

Isi `superpowers/` disimpan lokal dan tidak ikut repo.

## Isi sekarang

Aktif:

- `superpowers/specs/2026-12-29-kuroveil-alur-harian-design.md` — design doc fase alur harian, isi brankas, dan cadangan (`approved`)
- `superpowers/plans/2026-12-29-kuroveil-alur-harian.md` — rencana implementasi fase alur harian, isi brankas, dan cadangan (`approved`)

Sudah diimplementasikan:

- `superpowers/specs/2026-12-30-kuroveil-web-design.md` — design doc fase web, WASM, dan sinkronisasi Cloudflare (`approved`, sudah diimplementasikan)
- `superpowers/plans/2026-12-30-kuroveil-web-w1.md` — rencana W1: inti bersama dan web lokal (`approved`, sudah diimplementasikan)
- `superpowers/plans/2026-12-30-kuroveil-web-w2.md` — rencana W2: model sinkronisasi dan Cloudflare (`approved`, sudah diimplementasikan)
- `superpowers/plans/2026-12-30-kuroveil-web-w3.md` — rencana W3: pengerasan, rilis, dan verifikasi produksi (`approved`, sudah diimplementasikan)
- `superpowers/specs/2026-12-29-kuroveil-enam-fitur-design.md` — design doc enam fitur brankas (`approved`, sudah diimplementasikan)
- `superpowers/specs/2026-12-28-kuroveil-android-design.md` — design doc fase Android awal (`approved`, sudah diimplementasikan)
- `superpowers/plans/2026-12-28-kuroveil-android.md` — rencana implementasi fase Android awal (`approved`, sudah diimplementasikan)

Belum direncanakan:

- W4: sinkronisasi Android–web. Rencananya belum dibuat; Android `v0.1.0` tidak diubah pada fase web.
