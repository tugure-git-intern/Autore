# Pindai Keamanan Melewati Folder Hasil Build Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans atau superpowers:subagent-driven-development untuk mengerjakan rencana ini tugas demi tugas. Langkah memakai kotak centang (`- [ ]`).

**Goal:** Gate keamanan berhenti memblokir commit karena artefak build yang sudah di-`.gitignore` (`build`, `.next-lama`, `.next-baru`), tanpa mengurangi pemeriksaan kode tulisan tangan.

**Architecture:** `should_skip_dir` di `cli/src/scanner.rs` sudah melewati 13 folder hasil build (`target`, `node_modules`, `.next`, `dist`, …). Daftar itu yang kurang tiga nama, bukan mekanismenya. Tambahkan ketiganya ke daftar; jangan mengubah jalur pemindaian, aturan `dangerous-code`, atau `--include-build-dirs`.

**Tech Stack:** Rust CLI (`cli/src/scanner.rs`), tes unit `#[cfg(test)]` yang sudah ada, dokumentasi `reference/cli.md` + `.id.md`.

**Spec:** Keputusan percakapan: `docs/site/build` memblokir commit `docs(site)` karena berisi JS tema mkdocs penuh `exec(`. `.next-lama` dulu menimbulkan 7.675 error palsu. Folder hasil generate tidak ditulis tangan, bisa dibangun ulang, dan sudah dikecualikan `.dockerignore` — jadi tidak perlu dipindai.

## Global Constraints

- Hanya menambah nama folder ke daftar lewat; tidak mengubah aturan deteksi, `SCAN` root, atau perilaku default `scan_directory`.
- `--include-build-dirs` tetap memaksa pemindaian penuh — perilaku gate saat ini harus bisa dipulihkan.
- Nama folder dicocokkan persis (`==`), bukan pola glob; `mybuild` tidak ikut terlewat.
- Gate pre-commit tidak boleh diubah caranya memanggil scanner (`scan --no-docker` tetap sama).

## Review Focus

- `build` di root repo dan `docs/site/build` sama-sama terlewat — uji keduanya di Task 1.
- `.next-lama` dan `.next-baru` terlewat, `.next` tidak berubah — satu tes di Task 1.
- Dengan `skip_build_dirs: false`, isi `build/` tetap terpindai dan tetap memblokir — uji di Task 1.
- Nama mirip (`builder/`, `buildtools/`) tidak boleh terlewat — uji di Task 1.
- Dokumen `reference/cli.md` dan `.id.md` menyebut `build` pada daftar folder yang dilewati; gate `check-content.py` lulus di Task 2.

---

### Task 1: Lewati folder hasil build pada pemindaian normal

**Files:**
- Modify: `cli/src/scanner.rs` (`should_skip_dir`, blok daftar `skip_build_dirs`)
- Test: modul `#[cfg(test)]` di `cli/src/scanner.rs`

**Interfaces:**
- `fn should_skip_dir(name: &str, opts: &ScanOptions) -> bool` — tanda tangan tetap.
- `ScanOptions { skip_build_dirs: bool }` — tetap; tidak ada opsi baru.

- [ ] Tambahkan `"build" | ".next-lama" | ".next-baru"` ke blok `matches!` di `should_skip_dir`, dengan komentar satu baris: artefak build statis/bundel berisi string `exec(` hasil generate, bukan sumber.
- [ ] Tulis tes `skip_build_dirs_covers_static_site_build`: buat `docs/site/build/app.js` berisi `exec(` dan `build/x.js`, lalu pastikan `scan_directory_with(..., skip_build_dirs: true)` bersih sementara `scan_directory` (default) kotor.
- [ ] Tulis tes `skip_build_dirs_covers_stale_next_dirs`: `.next-lama/` dan `.next-baru/` berisi bundel `exec(` → bersih dengan `skip_build_dirs: true`.
- [ ] Tulis tes `skip_build_dirs_keeps_similar_names`: folder `builder/` dan `buildtools/` berisi `exec(` → tetap kotor saat `skip_build_dirs: true` (pencocokan persis).
- [ ] Jalankan `cargo test --bin autore scanner::` — semua tes baru lulus, tes lama tetap lulus.
- [ ] Jalankan `cargo fmt --check` dan `cargo clippy --bin autore --all-features` — bersih.

### Task 2: Dokumentasikan folder yang dilewati

**Files:**
- Modify: `docs/site/content/reference/cli.md`, `docs/site/content/reference/cli.id.md`

**Interfaces:**
- Tidak ada perubahan kode; keduanya bagian `scan` di halaman yang sudah ada.

- [ ] Pada bagian `scan` di kedua berkas, sebut bahwa `build`, `dist`, `target`, `node_modules`, `.next*` dan sejenisnya dilewati secara default karena artefak generate.
- [ ] Sebut `--include-build-dirs` sebagai cara memaksa memindai semuanya, termasuk isi folder build.
- [ ] Jalankan `python3 docs/site/scripts/check-content.py docs/site` — `OK`.
- [ ] Jalankan `bash docs/site/deploy.sh --build` — build bersih (jalur container atau venv).

### Task 3: Buktikan pada kasus nyata yang memicu rencana ini

- [ ] Dari repo bersih, jalankan `bash docs/site/deploy.sh --build` sehingga `docs/site/build/` muncul.
- [ ] Jalankan `autore scan --no-docker` di root repo — harus `LULUS` tanpa menghapus `docs/site/build/`.
- [ ] Hapus `docs/site/build/`, ulangi `autore scan --no-docker` — tetap `LULUS` (tidak bergantung pada keberadaan folder).
- [ ] Commit + PR; tunggu CI Linux dan Windows hijau; squash merge.
