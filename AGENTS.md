# Kuroveil

Workspace ICM untuk Kuroveil: password manager lokal-first dengan core Rust dan UI React. Android dulu lewat Tauri 2, web WASM menyusul. Yang keluar: APK Android yang lolos verifikasi dan dokumen produk di `docs/superpowers/` (disimpan lokal, tidak di-push).

## Where things live

| Folder | What it holds |
|---|---|
| `stages/` | pipeline berurutan: desain → rencana → bangun → rilis |
| `docs/superpowers/` | artefak produk: `specs/` design doc, `plans/` rencana implementasi (lokal, tidak di-push); lihat [docs/CONTEXT.md](docs/CONTEXT.md) |
| `_shared/` | factory: stack, versi, konvensi untuk semua tahap |
| `_templates/` | starter `CONTEXT.md` untuk tahap baru |
| `_tools/` | skrip bersama; `links.py` memeriksa tautan dan input |
| `GLOSSARY.md` | kosakata domain: satu istilah untuk UI, kode, dokumen |

## Route by what just happened

| If | Go to | Then stop at |
|---|---|---|
| mulai atau mengubah desain | [01_design](stages/01_design/CONTEXT.md) | persetujuan pengguna atas design doc |
| mengubah rencana | [02_plan](stages/02_plan/CONTEXT.md) | persetujuan pengguna atas rencana |
| rencana sudah disetujui, mulai membangun | [03_build](stages/03_build/CONTEXT.md) | semua tugas rencana hijau, audit APK lulus, `stages/03_build/output/check.md` berisi `pass` |
| APK rilis siap diuji | [04_release](stages/04_release/CONTEXT.md) | APK rilis terpasang dan daftar uji Android lulus |
| ditanya status | `docs/superpowers/specs/`, `docs/superpowers/plans/`, frontmatter `status`, `stages/NN/output/check.md` | laporkan apa yang ada di disk |
| menambah tahap baru | salin `_templates/stage-CONTEXT.md` ke `stages/NN_nama/CONTEXT.md` | `python -I _tools/links.py` hijau |
| memeriksa tautan & input | jalankan `python -I _tools/links.py` dari root | 0 broken |

## Repo & aturan kerja

- Repo: `dawnnobility/kuroveil` (privat), branch `main`, root di workspace ini.
- Yang di-push: berkas aplikasi dan dokumen kerja ICM (`stages/` tanpa `output/`, `_shared/`, `_templates/`, `_tools/`, `CONTEXT.md`, `AGENTS.md`, `GLOSSARY.md`, `docs/CONTEXT.md`). `docs/superpowers/`, laporan (`stages/*/output/`), dan catatan kerja `.superpowers/` tetap lokal di mesin ini.
- Setiap perubahan atau berkas baru langsung commit lalu push. Pesan commit singkat, bahasa Indonesia.
- Semua teks ditulis lugas: tidak kaku, tanpa klise. Jangan sebut nama alat bantu atau skill di berkas yang masuk repo atau pesan commit.

## The one rule

Tidak ada yang maju ke tahap berikutnya sebelum check tahap sekarang lolos: artefak ada di `docs/superpowers/` pada folder yang ditulis kontrak tahap, check-nya `pass`, dan `python -I _tools/links.py` hijau. Tahap `03_build` dan `04_release` sudah tersedia sejak rencana disetujui.
