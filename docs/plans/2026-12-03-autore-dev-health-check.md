# `autore dev` memeriksa pintu kesehatan aplikasi — Implementation Plan

**Goal:** setelah container naik, `autore dev` memeriksa endpoint health aplikasi
**sekali** dan melaporkan hasilnya, supaya developer tahu di laptop bahwa pintu
kesehatannya belum siap — bukan baru tahu saat pipeline menolak di gate 10.

**Bukan** perintah baru, bukan pengganti `init`, bukan pengganti gate deploy.

## Kondisi nyata (bukan asumsi)

- `cli/src/dev.rs` (1764 baris) sama sekali tidak menyebut `health`. `autore dev`
  hanya menyalakan Compose Watch dan mencetak URL.
- `autore init` sudah menulis `healthPath: '<path>'` ke `Jenkinsfile`
  (`templates.rs:244`) dan sudah mendeteksi path dari kode
  (`tentukan_path_health`, `main.rs:283`), tetapi hanya **menebak**; tidak pernah
  menembak endpoint-nya.
- Peringatan `PERINGATAN_HEALTH` (`main.rs:125`) muncul saat `init`/`connect`
  dan hanya menyebut path yang dikenal Autore, bukan hasil pemeriksaan.
- Akibat yang dikeluhkan: developer menulis app manual, `dev` terlihat hidup,
  push, lalu ditolak Jenkins. Penyebabnya tidak terlihat di laptop.

## Perilaku yang diinginkan

Setelah `autore dev` mencetak URL dan container mulai naik, jalankan probe di
latar belakang:

1. Path yang diperiksa, berurutan: `healthPath` di `Jenkinsfile` repo itu →
   deteksi dari kode (`tentukan_path_health`) → `/health`.
2. Tembak `http://127.0.0.1:<host_port><path>` tiap 1 detik, maksimal 30 detik
   (container butuh waktu boot; Java lebih lama dari Python). Pesan penutup
   menyebut hasil ini dari pemeriksaan saat `dev` dinyalakan, supaya tidak ada
   harapan palsu bahwa hasilnya ikut berubah setelah kode diedit.
3. Cetak **satu** hasil, sekali saja, tanpa mengulang-ulang:

```text
✔ Pintu kesehatan menjawab: /actuator/health → {"status":"UP"}
```

```text
✘ Pintu kesehatan belum menjawab: /health (HTTP 404)
  Ini peringatan, bukan error: aplikasi tetap jalan di http://localhost:8300.
  Perbaiki salah satu:
    • tambahkan route health (contoh per stack: docs → Health check)
    • kalau path-mu lain: autore dev --health-path /status/live
  Uji manual: curl -i http://127.0.0.1:8300/health
```

4. **Tidak** mengubah exit code `autore dev`, **tidak** mematikan container,
   **tidak** memblokir apa pun. Dev tetap alat bantu lokal.

## Arsitektur

- Probe berjalan di **thread terpisah** yang dimulai tepat sebelum
  `run(&up_args, ...)` di `run_compose_watch_with` (`dev.rs:711-790`), karena
  panggilan itu memblokir (Compose Watch foreground). Thread selesai sendiri
  setelah lulus/gagal/timeout; tidak menahan proses saat Ctrl+C.
- Klien HTTP **tanpa crate baru**: `std::net::TcpStream` + `Connection: close`,
  baca status line dan body maksimal 8 KiB. Pola ini sudah dipakai tes
  `jenkins.rs:1373`. Menambah `reqwest`/`ureq` ditolak: CLI sengaja kecil dan
  sudah punya 9 dependency.
- Path health dibaca dari `Jenkinsfile` dengan regex sederhana
  (`healthPath:\s*'([^']+)'`), lalu fallback ke `tentukan_path_health`.
- Hasil dipetakan ke tiga keadaan: `Sehat { path, body }`,
  `BodyTidakSah { path, status, body }` (status 200 tapi body bukan JSON
  `status: ok`/`UP`), `TidakMenjawab { path, alasan }`.

## Global Constraints

- Output bahasa Indonesia, gaya sama dengan pesan `dev.rs` yang ada
  (`➜`, `•`, `✔`/`✘`), tanpa emoji baru.
- Hanya menyentuh `127.0.0.1:<host_port>`; tidak ada koneksi ke jaringan luar,
  tidak ada panggilan Jenkins.
- Tidak menulis/mengubah file repo developer (read-only).
- Berlaku juga untuk `--no-watch`.
- Gate: `cargo test --bin autore`, `cargo clippy --all-targets -- -D warnings`,
  `cargo fmt --all --check`. Tidak menyentuh `web/`.
- Bump versi CLI (`0.6.13` → `0.6.14`) karena perilaku berubah.
- Docs bilingual: `docs/site/content/reference/cli.md` + `.id.md`, dan satu
  paragraf di `concepts/health.md` + `.id.md`.

## Yang TIDAK dikerjakan

- Tidak ada perintah `autore build` (usulan itu dibatalkan: `init` sudah
  menutupi pembuatan kerangka).
- Tidak mengubah `init`, `connect`, atau gate deploy.
- Tidak memeriksa production/Jenkins dari `dev`.
- Tidak menambahkan route health ke kode developer secara otomatis.

## Tugas

- [x] **T1 — tes dulu (merah).** Di `dev.rs`, tambah tes unit untuk:
  - parse respons `200 {"status":"ok"}` → `Sehat`;
  - `200 {"status":"DOWN"}` → `BodyTidakSah`;
  - `404` → `TidakMenjawab`;
  - server yang tidak pernah jawab → `TidakMenjawab` setelah timeout pendek
    (pakai timeout yang bisa di-inject supaya tes tidak lambat);
  - `healthPath` dibaca dari `Jenkinsfile` contoh, dan fallback ke `/health`
    saat `Jenkinsfile` tidak ada.
  Pakai `TcpListener` stub seperti `jenkins.rs:1373`, bukan server sungguhan.
- [x] **T2 — implementasi klien + probe.** `cek_health(port, path, timeout)`
  mengembalikan enum di atas; tanpa crate baru.
- [x] **T3 — path health.** `path_health_repo(dir)` baca `Jenkinsfile`, fallback
  `tentukan_path_health(None, dir)`, fallback `/health`; tambah flag
  `--health-path` pada `Dev` (opsional, menang atas keduanya).
- [x] **T4 — sambungkan ke `dev`.** Mulai thread sebelum `run`, cetak satu hasil
  saat selesai; pastikan Ctrl+C tetap keluar bersih (tes: thread tidak
  memperpanjang proses).
- [x] **T5 — docs.** `reference/cli` (EN+ID): jelaskan pemeriksaan ini dan flag
  `--health-path`; `concepts/health` (EN+ID): satu paragraf "dev memeriksa
  lebih awal".
- [x] **T6 — verifikasi.** Semua gate hijau; uji manual pada dua app nyata:
  Spring (`/actuator/health`, root 404) harus lulus, dan app tanpa health harus
  gagal dengan pesan yang bisa ditindaklanjuti.

## Fokus review

1. **Tidak ada spam.** Satu hasil, bukan satu baris per detik.
2. **Tidak menyesatkan.** `200` dengan body `{"status":"DOWN"}` **bukan** lulus —
   ini kesalahan yang paling mahal kalau salah lapor.
3. **Tidak memperlambat dev.** Probe di latar belakang; URL tetap tercetak
   seketika seperti sekarang.
4. **Tidak menahan Ctrl+C.** Thread probe tidak boleh membuat proses menggantung.
5. **Path tidak ditebak dua kali.** Kalau `Jenkinsfile` sudah menyebut
   `healthPath`, pakai itu — jangan mendeteksi ulang dan menghasilkan path lain
   dari yang dipakai gate.
