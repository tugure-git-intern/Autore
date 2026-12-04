# `autore update` Memasang Ulang Hook & Unit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans atau superpowers:subagent-driven-development. Langkah memakai kotak centang (`- [ ]`).

**Goal:** Sesudah biner berhasil diganti, `autore update` memasang ulang hook git yang sudah dipasang Autore dan menyegarkan unit systemd dari repo. Keduanya *best-effort*: gagal satu langkah hanya memperingatkan, update biner tidak pernah dibatalkan.

**Architecture:** `run_self_update_with` (`cli/src/updater.rs`) mengganti biner lalu mengembalikan `Ok(true)`. Satu fungsi `rapikan_turunan(repo, versi) -> Vec<String>` dipanggil sesudah itu dan mengembalikan daftar kegagalan; `Commands::Update` (`cli/src/main.rs:2052`) mencetaknya sebagai peringatan.

**Tech Stack:** Rust, `hooks::is_hook_installed` + `hooks::install_pre_commit_hook` (sudah ada), penyalinan `deploy/*.service` dan `deploy/systemd/*` ke `~/.config/systemd/user/`, lalu `systemctl --user daemon-reload`.

**Spec:** Permintaan bos alif agar `autore update` ikut memperbarui turunan repo. Dashboard sengaja **ditunda** ke plan terpisah: butuh Node, bermenit-menit, dan butuh keputusan restart layanan sendiri.

## Global Constraints

- **Best-effort**: kegagalan dikumpulkan sebagai peringatan; `update` tetap `Ok(true)` bila binernya sudah terganti. Hanya biner yang boleh menggagalkan update.
- Perapian **hanya** berjalan bila biner benar-benar berubah (`did_update`), bukan saat sudah versi terbaru.
- Hook hanya dipasang ulang di repo yang hook Autore-nya **sudah** terpasang (`hooks::is_hook_installed`) — repo yang tidak pernah memakai hook tidak disentuh.
- Folder repo dicari dari `launcher::cari_web_dir()` (induknya); tidak ditemukan → langkah dilewati dengan satu baris keterangan.
- Unit disalin dari `deploy/` saja; berkas lama dicadangkan `.bak-<versi>` lebih dulu. Unit yang tidak ada di repo **tidak** dihapus.
- Tidak menyentuh `~/autore-workspace/*` maupun container yang jalan.
- `AUTORE_UPDATE_TANPA_RAPIK=1` melewati seluruh perapian (dipakai tes dan orang yang cuma mau binernya).

## Review Focus

- Repo dengan hook terpasang → hook ikut versi baru; repo tanpa hook → tetap tanpa hook — uji di Task 2.
- Update gagal (`Err`) → tidak ada perapian sama sekali — uji di Task 2.
- Salin unit gagal (folder tanpa izin tulis) → tetap `Ok(true)`, kegagalan muncul sebagai peringatan berisi nama unit — uji di Task 2.
- Sudah versi terbaru (`Ok(None)`) → tanpa perapian — uji di Task 2.
- `AUTORE_UPDATE_TANPA_RAPIK=1` → hook tetap versi lama walau update berhasil — uji di Task 2.

---

### Task 1: Kumpulkan langkah perapian

**Files:**
- Modify: `cli/src/updater.rs`

**Interfaces:**
- `pub fn rapikan_turunan(repo: Option<&Path>, versi: &str) -> Vec<String>` — daftar kegagalan berbahasa Indonesia; kosong berarti bersih.

- [ ] Tulis tes `rapikan_memasang_ulang_hook_terpasang`: repo temp dengan hook Autore versi lama → sesudah `rapikan_turunan`, berkas hook memuat versi baru.
- [ ] Tulis tes `rapikan_melewati_repo_tanpa_hook`: repo temp tanpa hook → tetap tanpa hook.
- [ ] Tulis tes `rapikan_mencadangkan_unit_lama`: HOME temp dengan `~/.config/systemd/user/a.service` berisi lama + repo temp berisi `deploy/a.service` → isi baru terpasang dan `a.service.bak-<versi>` ada.
- [ ] Tulis tes `rapikan_melaporkan_unit_yang_gagal_disalin`: folder unit dibuat tanpa izin tulis → daftar kegagalan memuat `a.service`, tidak panik.
- [ ] Implementasikan `rapikan_turunan`: (a) hook lewat `is_hook_installed` → `install_pre_commit_hook`; (b) salin `deploy/*.service` + `deploy/systemd/*` ke `~/.config/systemd/user/` dengan cadangan `.bak-<versi>` lalu `systemctl --user daemon-reload`. Setiap kegagalan jadi satu string; langkah lain tetap dijalankan.
- [ ] `cargo test --bin autore updater::` lulus; `cargo fmt --check`; `cargo clippy --bin autore --all-features` bersih.

### Task 2: Sambungkan ke `update`

**Files:**
- Modify: `cli/src/updater.rs`, `cli/src/main.rs`
- Test: `cli/src/updater.rs`

- [ ] Tulis tes `update_gagal_tidak_merapikan`: `api_base`/`dl_base` ke port mati, repo sudah berhook lama → hook tetap versi lama.
- [ ] Tulis tes `update_sukses_memasang_ulang_hook`: server HTTP palsu menyajikan biner + `SHA256SUMS`, repo berhook lama → hook berisi versi baru.
- [ ] Tulis tes `update_sukses_tanpa_rapik_saat_env_dipasang`: sama, dengan `AUTORE_UPDATE_TANPA_RAPIK=1` → hook tetap versi lama walau biner terganti.
- [ ] Panggil `rapikan_turunan` hanya bila `did_update` dan env tadi tidak bernilai `"1"`.
- [ ] Di `Commands::Update`, cetak tiap kegagalan sebagai `PERINGATAN: <pesan>`; exit code tidak berubah.
- [ ] `cargo test --bin autore` (seluruh suite) lulus; fmt & clippy bersih.

### Task 3: Dokumentasi

**Files:**
- Modify: `docs/site/content/reference/cli.md`, `docs/site/content/reference/cli.id.md`

- [ ] Sebut di bagian `update`: hook terpasang dipasang ulang, unit systemd disegarkan, sifat best-effort, dan `AUTORE_UPDATE_TANPA_RAPIK=1`.
- [ ] Sebut dashboard **belum** ikut dibangun ulang (masih terpisah).
- [ ] `python3 docs/site/scripts/check-content.py docs/site` — `OK`; `bash docs/site/deploy.sh --build` bersih.

### Task 4: Bukti di mesin nyata

- [ ] VPS: catat `VERSI_PIN` di `.git/hooks/pre-commit`, jalankan rilis baru, `autore update`, lalu pastikan angkanya berubah **tanpa** perintah tambahan.
- [ ] Unit di `~/.config/systemd/user/` ber-`.bak-<versi>`; `autore start` tetap membuat layanan `active`.
- [ ] Rusak satu langkah (`chmod a-w` pada folder unit) → update tetap sukses, muncul `PERINGATAN`.
- [ ] Commit + PR; CI hijau; squash merge; rilis.
