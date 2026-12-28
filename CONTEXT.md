# Kuroveil — pipeline

Alur dalam satu baris: desain → rencana → bangun → rilis; Android dulu, web WASM menyusul, tiap tahap berhenti di check.

| Stage | Job |
|---|---|
| [`01_design`](stages/01_design/CONTEXT.md) | Menulis dan menyepakati design doc fase Android — `approved` |
| [`02_plan`](stages/02_plan/CONTEXT.md) | Memecah desain jadi rencana implementasi — `approved` |
| [`03_build`](stages/03_build/CONTEXT.md) | Membangun aplikasi Android dari rencana yang disetujui — `check.md` di `output/` |
| [`04_release`](stages/04_release/CONTEXT.md) | Memasang dan menguji APK rilis dari `03_build` di perangkat — check manusia |

Setiap tahap punya `CONTEXT.md` sendiri: input, proses, output, check.

Factory (stabil, tiap tahap): [`_shared/stack.md`](_shared/stack.md), [`GLOSSARY.md`](GLOSSARY.md)

Product (baru tiap jalan): design doc di `docs/superpowers/specs/` dan rencana di `docs/superpowers/plans/` (lihat [docs/CONTEXT.md](docs/CONTEXT.md); disimpan lokal, tidak di-push). Itu satu-satunya pengecualian yang disengaja dari aturan `stages/NN/output/`: proyek `pemula/` menyimpan artefak produk di `docs/superpowers/`, jadi tahap 01 dan 02 menulis langsung ke sana dan tidak menyalin artefak. Satu rumah per fakta.

Status ada di yang nyata: frontmatter `status` di tiap artefak (`review` → `approved`), check tahap, dan `python -I _tools/links.py` hijau. Tahap `03_build` dan `04_release` sudah tersedia sejak rencana disetujui; keduanya lahir dari `_templates/stage-CONTEXT.md` dan menaruh hasil kerjanya di `stages/NN/output/`.
