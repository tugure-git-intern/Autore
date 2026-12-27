# Perintah CLI

Binary: `autore`. Semua subcommand punya `--help`.

## Setup & diagnosa

| Perintah | Guna |
|---|---|
| `autore doctor` | periksa Runner, Docker, Java, Jenkins, dan port |
| `autore update` | naikkan ke rilis stabil terbaru dari GitHub Releases |
| `autore rilis` | terbitkan rilis CLI dari awal sampai terpasang: versi, gerbang, build, unggah, verifikasi |
| `autore hook` | pasang/copot git pre-commit hook |

Hook pre-commit menjalankan biner yang memasangnya: `AUTORE_BIN` kalau diisi, lalu
build rilis di dalam repo, lalu instalasi sistem. Build yang tertinggal di
`cli/target/release` bisa beberapa versi lebih tua, jadi biner pemasanglah yang
didahulukan. Kalau biner terpilih melaporkan versi berbeda dari yang menulis hook,
gate mencetak `PERINGATAN` dan tetap memindai — kebijakan yang sama dengan
peringatan versi Gitleaks. Pasang ulang hook sesudah upgrade supaya versinya tercatat —
atau biarkan `autore update` yang melakukannya.

`autore update` merapikan turunannya sendiri sesudah biner berhasil diganti: hook Autore
yang **sudah** terpasang di repo dipasang ulang dengan versi baru, dan berkas unit di
`deploy/` disalin ke `~/.config/systemd/user/` (yang lama dicadangkan `.bak-<versi>`).
Keduanya best-effort — gagal satu langkah hanya mencetak `PERINGATAN`, update binernya
tetap sukses. Repo tanpa hook tidak disentuh, unit yang tidak ada di repo tidak dihapus,
dan dashboard belum ikut dibangun ulang. Setel `AUTORE_UPDATE_TANPA_RAPIK=1` untuk
melewati seluruh perapian.

### Yang diperiksa `doctor` soal port

Tiga baris tambahan, semuanya bisa diperbaiki tanpa menebak:

| Baris | Arti kalau merah |
|---|---|
| `Port Ledger` | satu nomor dipakai dua app, atau port kandidat (`port + 100`) bertabrakan |
| `Port vs Jenkinsfile` | `deployPort` di repo app beda dengan ledger — `connect` berikutnya akan menyelaraskannya |
| `Port Nyata (Docker)` | port tercatat untuk app A, tapi dipegang container lain |

Semua baris hanya membaca; `doctor` tidak pernah mengubah port atau container.

### Yang diperiksa `doctor` soal kebersihan

Enam baris `Kebersihan:` melaporkan sampah yang menumpuk sendiri, lengkap dengan
ukurannya: cadangan biner di `/usr/local/lib/autore-ci` (hanya tiga terbaru yang
disimpan), aset rilis di `~/autore-aset` untuk versi selain yang terpasang, cache web
lama (`.next-e2e`, `.next-lama`), folder sisa tes di `/tmp`, berkas `.bak` yang
ter-track di git, dan image Docker dangling. Baris disk gagal di 90% terpakai, bukan
selalu lulus.

`autore doctor --bersihkan` menghapus hanya sampah yang masuk daftar putih, dan hanya
kalau Anda yang minta: aset rilis versi lain, cache web lama, folder sisa tes di `/tmp`
yang lebih tua dari sepuluh menit, cadangan biner di luar tiga terbaru, dan image
dangling (`docker image prune -f`). Berkas milik root dicoba lewat `sudo -n` dan
mencetak perintah manualnya kalau tidak bisa; berkas `.bak` yang ter-track hanya
dilaporkan, karena menghapusnya butuh `git rm` lalu commit. Tidak ada yang dihapus
otomatis, dan ledger, container, serta volume tidak pernah disentuh.

## Membuat & menyambungkan project

```bash
autore init      [--app-name NAME] [--stack STACK] [--app-port PORT] [--deploy-port PORT] [--manual] [--force] [--kode contoh|kosong]
autore dev       [--app-name NAME] [--stack STACK] [--app-port PORT] [--port PORT] [--no-watch] [--health-path PATH]
autore quick-start --app-name NAME --stack STACK [--kode contoh|kosong] [--org ORG] [--health-path PATH]
autore connect   --repo OWNER/REPO [--branch BR] [--resume]
```

`init` menulis `Dockerfile`, `Jenkinsfile`, `.dockerignore`, dan `VERSION`: tanpa
repo GitHub dan tanpa job Jenkins. `VERSION` berisi versi awal (`0.1.0`) yang dibaca
gerbang versi aplikasi. Mode bawaan tidak bertanya: nama aplikasi diambil dari nama
folder, stack dideteksi dari isi project, port app dibaca dari `Jenkinsfile`/
`Dockerfile` lama lalu jatuh ke port bawaan stack, dan port deploy dipesan dari
ledger lokal. Folder kosong perlu `--stack` di mode otomatis. `--manual` menanyakan
nama, stack, port app, port deploy, dan konfirmasi timpa. Berkas pipeline yang sudah
ada ditolak tanpa `--force` di mode otomatis; mode manual bertanya dulu sebelum
menimpa `Dockerfile`/`Jenkinsfile`. Saat dijalankan dari menu interaktif, `init` juga
menjalankan `git init -b main` dan memasang hook pre-commit. `--kode contoh` menulis
aplikasi contoh yang route `/health`-nya sudah menjawab; `--kode kosong` melewatinya.
Mode manual bertanya soal kode contoh hanya kalau folder belum berisi kode aplikasi;
mode otomatis melewatinya kecuali diberi `--kode contoh`. `init` juga mencetak satu
baris bila ada rilis Autore lebih baru; saat offline pemeriksaan diam.

Kode contoh juga menulis `test_app.py`. Tes itu menjalankan `python app.py` lalu
mengetuk `/health` lewat HTTP, bukan mengimpor isi kode aplikasi — jadi tetap hijau
walau aplikasinya kamu tulis ulang, karena yang diuji sama dengan yang diperiksa
gate deploy. Hapus saja kalau kamu mau tes sendiri: build lalu hanya memastikan
kodenya bisa dikompilasi.

`--no-watch` melewati Compose Watch dan pemeriksaan versi 2.23.0: build + `up` biasa,
tanpa hot reload. Compose berhenti non-zero → Autore mencetak kode keluar dan perintah tes
lokal; Autore tidak menjalankan `down`, jadi cek `docker ps` dulu sebelum menganggap app mati.

Kalau Compose Watch mati sendiri (kode keluar 0 tanpa Ctrl+C — di Windows Docker Desktop
kerap menjawab `context canceled` setelah `app-1 exited with code 137`), `dev` memberi tahu
dan lanjut **sekali** tanpa pemantau, bukan meninggalkanmu dengan container mati. Angka
`137` itu container lama yang dimatikan untuk restart, bukan aplikasimu crash. Sesi
berikutnya mulai dengan `--no-watch`.

Setelah container naik, `dev` memeriksa endpoint health dan mencetak **satu**
baris: lulus, body salah, atau tidak menjawab. Path diambil dari `healthPath` di
`Jenkinsfile` dulu, lalu deteksi dari kode, lalu `/health`; `--health-path`
mengalahkan ketiganya. Aturannya sama dengan gate deploy — `2xx` dengan body yang
bukan JSON `status: ok`/`UP` dihitung **tidak sehat** — jadi baris hijau di `dev`
berarti hal yang sama dengan gate hijau di Jenkins. Pemeriksaan ini tidak pernah
menggagalkan `dev` dan tidak menghentikan container.

Semua perintah di atas menerima `--deploy-port`, `--kunci ringan|penuh`, dan
`--wajib-review N`. `init` menambah `--output-dir`, `--force`, dan `--manual`;
`init`, `dev`, dan `quick-start` menambah `--health-path` (default: dideteksi dari
kode, fallback `/health`).

| Perintah | Menyentuh apa |
|---|---|
| `init` | file lokal (`Dockerfile`, `Jenkinsfile`, `.dockerignore`, `VERSION`), ledger port lokal; dari menu interaktif juga `git init` + hook pre-commit |
| `dev` | lokal + container di laptop; GitHub & Jenkins tetap manual |
| `quick-start` | file, repo GitHub, push, job Jenkins (belum build sampai Anda push) |
| `connect` | clone repo yang sudah ada, lalu sama seperti `quick-start` |

`connect` juga menyelaraskan port: kalau `Jenkinsfile` di repo membawa
`deployPort` dari mesin tempat `init` dijalankan (ledger mesin itu), connect
menulis ulang satu angka itu menjadi port staging yang dipesan server ini dan
memberi tahu — container, ledger, dan repo selalu sepakat.

## Keamanan

```bash
autore scan                    # Static Guard + Gitleaks + Trivy (Docker)
autore scan --severity HIGH,CRITICAL
autore scan --no-docker        # NON-AUTHORITATIVE, untuk pre-commit lokal
autore scan-image --image REF  # UID non-root + Trivy image + SBOM CycloneDX
autore sbom --app APP_ID       # dependensi dari SBOM hasil build
```

`scan --no-docker` dan `scan-image --mode-lunak` sengaja ditandai
non-authoritative: tidak boleh dipakai sebagai bukti gate di CI.

Opsi `scan`:

| Flag | Efek |
|---|---|
| `--path DIR` | direktori yang dipindai (default: direktori sekarang) |
| `--severity LIST` | tingkat Trivy yang diblokir (default `HIGH,CRITICAL`) |
| `--no-docker` | hanya static guard, non-authoritative |
| `--include-build-dirs` | ikut memindai folder hasil generate, lihat di bawah |

Static guard melewati artefak hasil generate: `build`, `dist`, `target`,
`node_modules`, `.next*`, cache. Bundel di dalamnya berisi string `exec(` hasil
generate, bukan sumber tulisan tangan. Pakai `--include-build-dirs` untuk tetap
memindai semuanya, termasuk folder-folder itu.

## Deploy & rilis

```bash
autore deploy --path DIR [--repo URL] [--author-name NAME --author-email EMAIL]
autore release ...
```

`deploy` mendaftarkan project ke Jenkins dan langsung memicu build. Perintah ini
bukan rutinitas tanpa efek samping. Sebelum menjalankannya, periksa
`git status --short` dan `git diff` dan pastikan hanya perubahan yang sudah
ditinjau yang ada. `deploy` dapat men-stage dan commit file project, push `main`
(mencoba force-push jika push biasa gagal), lalu memicu Jenkins. Jangan gunakan
untuk diagnosa atau rotasi credential; ikuti runbook credential. `--author-name`
mengisi identitas commit saat aksi datang dari sesi dashboard (audit trail);
tanpa itu dipakai bot `Autore CLI`.

### Menerbitkan rilis

```bash
autore rilis
```

Satu perintah menerbitkan CLI. Nomor versi ditentukan perintah sendiri — patch naik kalau tag
`v<versi>` untuk `cli/Cargo.toml` sudah terbit **dan** sudah terpasang — lalu gerbang dijalankan
(`cargo test`, `clippy --locked -D warnings`, `check-content.py`), versi ditulis ke
`cli/Cargo.toml` + `Cargo.lock`, di-commit dan di-push ke `main`, dibangun Linux musl + Windows ke
`~/autore-aset/v<versi>/` (binary macOS arm64 dibangun di Mac dengan `scripts/build-macos-release.sh`
lalu ditaruh di sana lebih dulu), aset dan `SHA256SUMS` diunggah ke GitHub Releases, diverifikasi
dari luar (ketiga binary platform plus `SHA256SUMS` ada, tag menunjuk commit yang `cli/Cargo.toml`-nya
memuat versi itu), catatan rilis diisi dari `git log`, lalu dipasang di mesin ini: `autore update`, salinan jalur CI di
`/usr/local/lib/autore-ci/autore` (yang lama dicadangkan `.bak-<stempel>`), dan hook pre-commit
repo.

Hasil build sengaja di luar repo: satpam pre-commit memindai seluruh pohon kerja, dan biner rilis
memicu aturan dangerous-code-nya sehingga commit berikutnya bisa diblokir. Versi di dashboard
mengikuti `/api/version` (dibaca dari biner terpasang), jadi build ulang hanya perlu kalau rilis
menyentuh `web/`.

Menjalankan ulang aman: langkah yang sudah beres dilewati, dan nomor versi hanya naik kalau rilis
sebelumnya sudah terbit sekaligus terpasang. Langkah yang gagal menghentikan perintah dan mencetak
perintah persisnya untuk diulang. `autore rilis` tidak menyentuh ledger rilis, job Jenkins, maupun
promosi staging/production.

### Penjaga port

```bash
autore port check --app NAMA --port 8305 [--port 8405] [--env staging]
```

Dijalankan otomatis oleh skrip deploy **sebelum** Docker disentuh, jadi bentrokan
port berhenti lebih awal dengan pesan yang menyebut pemiliknya. Yang diperiksa
tiga lapis: `environments.json` + `registry.tsv`, container yang sedang memegang
port itu di server, dan port kandidat (`port + 100`) yang dipakai uji kesehatan.

Kode keluar: `0` aman (port tak tercatat hanya diberi peringatan), `1` port milik
app lain, `2` ledger tidak terbaca sehingga port tidak bisa diverifikasi.

Mode rollback tidak diperiksa: mengembalikan app ke versi lama tidak boleh
dihalangi catatan port. Untuk keadaan darurat, `AUTORE_PORT_GUARD=off` melewati
pemeriksaan — dan selalu mengumumkannya di log.

## Status & data (dipakai dashboard)

| Perintah | Keluaran |
|---|---|
| `autore status [--json]` | status sistem, kesehatan infrastruktur (controller Jenkins, agen Jenkins, Nexus, SonarQube), & pipeline terakhir |
| `autore active [--json]` | pipeline yang sedang jalan/menunggu |
| `autore runs [--json] [--hari N] [--limit N]` | histori build 7 hari terakhir |
| `autore sbom --app ID [--json]` | dependensi app |
| `autore kemampuan` | kemampuan mesin sebagai data |
| `autore env` | siapkan `environments.json` (staging + production) |
| `autore console <build:<app>\|app:<app>\|layanan:<unit>\|sistem> [--follow] [--lines N] [--json]` | konsol baca-saja atas log build, container, layanan, dan sistem |

Flag `--json` mencetak satu objek sesuai kontrak `/api/*` — dipakai dashboard,
bukan untuk dibaca manusia.

## Layanan dashboard

```bash
autore start | stop | restart
autore logs [--lines N] [--no-follow]
```

`start` menyalakan `autore-web-api` dan `autore-web-dashboard` (systemd).
`logs` mengikuti `journalctl -f` kecuali `--no-follow`.

`console` adalah tampilan log baca-saja untuk dashboard (`GET /api/console`,
khusus admin). Tidak ada perintah dari pemanggil yang dieksekusi: sumbernya
salah satu dari `build:<app>`, `app:<app>`, `layanan:<unit>`, atau `sistem`,
dengan nama app wajib ada di `registry.tsv` dan unit dari daftar tetap. Log
build memakai `progressiveText` Jenkins dengan `--mulai <offset>` untuk
melanjutkan dari panggilan sebelumnya; sumber lain mengirim ekor terbaru.
`--follow` menyiarkan langsung ke terminal, dan tidak dipakai jalur HTTP.

## Administrasi

```bash
autore kunci-repo   --repo OWNER/REPO [--branch BR] [--kunci ringan|penuh]
autore hapus-app    --app APP [--konfirmasi APP]
autore delete-project
autore pipeline record ...
```

`hapus-app` menghapus container, job Jenkins, image registry, environments, dan
folder app — konfirmasi menuntut nama app diketik ulang. `kunci-repo` tidak clone
dan tidak menyentuh Jenkins.

`delete-project` menghapus **folder project lokal** tempat Anda berada, setelah
menolak direktori yang bukan project Autore. Ia bertanya dulu, memindahkan shell
ke folder induk, dan tidak menyentuh GitHub, Jenkins, maupun registry — pakai
`hapus-app` kalau sisi remote juga harus ikut hilang.

## Kode keluar

| Kode | Arti |
|---|---|
| `0` | sukses |
| `1` | gagal, termasuk "scanner tidak benar-benar berjalan" |

Pipeline memperlakukan apa pun selain `0` sebagai gate merah.
