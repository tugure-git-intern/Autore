# Gate Pre-Commit Memakai Biner yang Menjalankannya Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans atau superpowers:subagent-driven-development. Langkah memakai kotak centang (`- [ ]`).

**Goal:** Gate pre-commit tidak lagi diam-diam memakai biner `autore` lama dari folder kerja; biner yang menjalankan pemasangan hook selalu diutamakan, dan versi yang berbeda memunculkan peringatan.

**Architecture:** `install_pre_commit_hook` di `cli/src/hooks.rs` menulis skrip hook dengan urutan pencarian biner yang meng-hardcode `$HOME/Autore/cli/target/release/autore` **di depan**. Urutan itu diganti: `AUTORE_BIN` (biner yang memasang hook) dulu, baru build repo, baru instalasi sistem. Versi biner yang terpilih dibandingkan dengan versi yang dipanggang ke skrip; beda → `PERINGATAN`, gate tetap jalan (fail-open, sama seperti kebijakan versi gitleaks yang sudah ada).

**Tech Stack:** Rust (`cli/src/hooks.rs`), skrip bash yang dihasilkan hook, tes `#[cfg(unix)]` yang menjalankan hook sungguhan dengan biner palsu.

**Spec:** Kejadian nyata: commit dokumentasi ditolak dengan temuan `exec()` dari `docs/site/build/` walau perbaikan `build` sudah rilis di 0.6.18 — hook memakai `cli/target/release/autore` yang masih **0.6.14**. Sementara itu `autore scan` manual memakai 0.6.18 dan lulus. Gate jadi tidak bisa dipercaya diam-diam.

## Global Constraints

- Urutan baru: `AUTORE_BIN` → `$HOME/Autore/cli/target/release/autore` → `/usr/local/bin/autore` → `autore` dari PATH → `$HOME/.local/bin/autore` → `$USERPROFILE/.autore/bin/autore.exe`.
- Nama variabel tetap `AUTORE_BIN` (sudah dipakai API), tidak menambah variabel baru.
- Versi beda = **peringatan saja**, bukan blokir; gate tetap dijalankan. Sama seperti peringatan versi gitleaks.
- `SCAN_FLAGS`, jalur `--path .`, gate secret staged, pintu darurat `AUTORE_HOOK_SKIP`, dan pemanggilan hook lama (backup) tidak berubah.
- Tidak ada biner ditemukan → tetap `ERROR: binary autore tidak ditemukan di PATH.` + exit 1 (fail-closed).
- Versi yang dipanggang = versi crate (`env!("CARGO_PKG_VERSION")`), bukan konstanta yang harus diperbarui manual.

## Review Focus

- `AUTORE_BIN` menang walau build repo ada dan lebih baru — uji di Task 1.
- Biner terpilih ber-versi lain → stderr memuat `PERINGATAN`, exit tetap 0 dari scan — uji di Task 1.
- Tidak ada kandidat sama sekali → exit 1 dan pesan `tidak ditemukan` — uji di Task 1.
- Hook yang sudah terpasang di repo Autore harus **dipasang ulang** agar memakai urutan baru — Task 3.
- Dokumen `reference/cli.md` + `.id.md` menyebut urutan pemilihan biner dan peringatan versi — Task 2.

---

### Task 1: Ganti pemilihan biner + peringatan versi

**Files:**
- Modify: `cli/src/hooks.rs` (template skrip di `install_pre_commit_hook`)
- Test: modul `#[cfg(test)]` di `cli/src/hooks.rs`

**Interfaces:**
- `install_pre_commit_hook(repo_root: &Path) -> Result<PathBuf, String>` — tanda tangan tetap.
- Skrip hasil memasukkan `{versi}` dari `env!("CARGO_PKG_VERSION")`.

- [ ] Tulis tes RED `hook_memilih_biner_dari_autore_bin`: pasang hook di temp repo, buat biner palsu yang mencatat pemanggilan, jalankan berkas hook dengan `AUTORE_BIN` terisi + `cli/target/release/autore` palsu tersedia → log mencatat `AUTORE_BIN` yang dipanggil. Gagal pada kode sekarang.
- [ ] Tulis tes RED `hook_memperingatkan_biner_beda_versi`: biner kandidat menjawab `autore 0.0.1` untuk `--version` → stderr memuat `PERINGATAN` dan versi yang diharapkan.
- [ ] Tulis tes `hook_gagal_jelas_tanpa_biner`: semua kandidat tidak ada → exit 1, pesan `tidak ditemukan`.
- [ ] Ganti blok `if [ -x ... ] elif ...` dengan perulangan kandidat berurutan; ambil kandidat pertama yang executable; bandingkan `"$BIN" --version` dengan versi yang dipanggang; beda → `PERINGATAN` ke stderr (tanpa menghentikan skrip).
- [ ] Pertahankan tes `hook_terpasang_memuat_gate_secret_staged` hijau (masih mengharapkan `cli/target/release/autore` muncul di skrip).
- [ ] `cargo test --bin autore hooks::` — semua lulus; `cargo fmt --check`; `cargo clippy --bin autore --all-features` bersih.

### Task 2: Dokumentasikan urutan dan peringatan

**Files:**
- Modify: `docs/site/content/reference/cli.md`, `docs/site/content/reference/cli.id.md`

- [ ] Pada bagian `hook`, sebut urutan pemilihan biner (`AUTORE_BIN` lebih dulu) dan bahwa versi berbeda hanya memperingatkan, tidak memblokir.
- [ ] `python3 docs/site/scripts/check-content.py docs/site` — `OK`.
- [ ] `bash docs/site/deploy.sh --build` — build bersih.

### Task 3: Buktikan pada kasus yang memicu rencana ini

- [ ] Dari repo Autore: `autore hook install` (atau perintah ekuivalennya) sampai berkas `.git/hooks/pre-commit` memuat urutan baru.
- [ ] Buat `docs/site/build/` ada (hasil `deploy.sh --build`), lalu commit perubahan dokumentasi kecil — harus **lulus** tanpa menghapus folder build.
- [ ] Paksa kasus versi basi: jalankan hook dengan `AUTORE_BIN` menunjuk biner lama (`/usr/local/bin/autore.bak-0.6.17`) + build/ ada → commit **diblokir** dan stderr memuat `PERINGATAN` beserta kedua versi.
- [ ] Commit + PR; CI Linux & Windows hijau; squash merge; pasang ulang hook di repo sesudah merge.
