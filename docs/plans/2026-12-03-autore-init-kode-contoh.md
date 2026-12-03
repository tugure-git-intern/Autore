# Rencana: `autore init` menawarkan kode contoh

## Masalah

`autore init` menulis `Dockerfile`, `Jenkinsfile`, dan `.dockerignore`, lalu berhenti.
Folder tetap tanpa kode aplikasi, jadi `autore dev` tidak bisa menjalankan apa pun dan
deploy selalu ditolak di tahap health. Developer harus tahu sendiri bahwa aplikasinya
wajib menjawab `/health` dengan `{"status":"ok"}` — pengetahuan yang seharusnya tidak
perlu dihafal untuk sekadar memulai project.

Peringatan `PERINGATAN_HEALTH` sudah menjelaskan masalahnya, tapi hanya memberi tahu
setelah masalahnya terjadi.

## Keputusan

1. **Tidak ada perintah baru.** Perilaku ini masuk ke `autore init` yang sudah ada.
2. **Flag `--kode contoh|kosong`** — istilah yang sama dengan `quick-start`, supaya
   hanya ada satu kosakata. Flag ini untuk sesi non-interaktif (skrip/CI).
3. **Tanpa flag, bertanya sekali** — hanya kalau folder belum berisi kode aplikasi
   dan sesi boleh bertanya (TTY). Default **ya**, karena folder kosong berarti tidak
   ada yang bisa tertimpa.
4. **Folder yang sudah berisi kode tidak ditanya sama sekali.** Developer yang sudah
   punya aplikasi tidak boleh diganggu, dan `tulis_kode_contoh` tidak pernah menimpa
   berkas yang sudah ada.
5. **Satu sumber template.** Kode contoh memakai `templates::tulis_kode_contoh` yang
   sama dengan `quick-start --kode contoh`.
6. **Pesan penutup jujur.** Setelah menulis, dicetak nama berkas yang dibuat dan path
   health-nya, supaya `✔ sehat` di `autore dev` tidak disalahartikan sebagai aplikasi
   yang sudah jadi.

## Perubahan

- `cli/src/main.rs`: flag `--kode` pada `Commands::Init`; `KeputusanKode` +
  `putuskan_kode_contoh` (aturan murni, mudah diuji) + `tawarkan_kode_contoh`
  (menulis kalau dipilih/dijawab ya); dipakai di jalur subcommand dan jalur menu.
- `docs/site/content/reference/cli.md` + `cli.id.md`: flag baru dan perilakunya.
- `cli/Cargo.toml`: `0.6.15`.

## Bukti yang harus ada sebelum selesai

- `cargo test --bin autore` hijau, termasuk 5 tes baru: flag menentukan tanpa tanya;
  tanpa flag hanya bertanya kalau folder kosong dan TTY; kode contoh membuat folder
  tidak lagi kosong; berkas yang sudah ada tidak ditimpa; `--kode kosong` tidak
  menulis apa pun.
- Uji manual: folder kosong + `--kode contoh` → `app.py` ada route `/health`, dan
  `curl /health` menjawab `{"status": "ok"}`; folder berisi kode → checksum `app.py`
  tidak berubah; sesi tanpa TTY tidak menggantung; sesi TTY menampilkan pertanyaan
  dan menghormati jawaban.
- `cargo clippy --all-targets -- -D warnings` dan `cargo fmt --all --check` bersih.

## Di luar cakupan

Java belum punya kode contoh yang ringan (butuh `pom.xml` + struktur Maven); ditunda
sampai ada yang memakainya.
