# Menyambungkan repo yang ada

Untuk repo GitHub yang sudah berisi kode dan sudah punya riwayat commit. Kalau
repo-nya belum ada sama sekali, pakai [Mulai Cepat](../get-started.md).

## Yang dilakukan `connect`

Lima langkah, berurutan, dan berhenti di kegagalan pertama:

1. `clone` repo ke direktori induk pilihan
2. tambahkan `Dockerfile` + `Jenkinsfile` **hanya kalau belum ada** (file yang
   sudah ada tidak ditimpa)
3. `push` commit pipeline
4. daftarkan project ke Jenkins
5. picu build pertama

!!! note "Port diselaraskan, bukan disalin mentah"
    `Jenkinsfile` hasil `autore init` di mesin lain membawa `deployPort` mesin
    itu. Kalau angkanya beda dengan port staging yang dipesan server ini,
    `connect` menulis ulang satu angka itu dan memberi tahu — container, ledger,
    dan repo selalu sepakat.

!!! warning "Belum ada `/health`? Tambahkan sebelum build pertama"
    `connect` tetap mendaftarkan repo, tapi pipeline berhenti di tahap deploy
    (gate 10) sampai aplikasi menjawab `GET /health` dengan JSON `{"status":"ok"}`
    di port internalnya. Salin dulu contoh sesuai stack —
    [Health check](../concepts/health.md#tambahkan-ke-repo-yang-sudah-ada).

## Perintah

```bash
autore connect --repo tugure-reasuransi/nama-repo
```

Bentuk `--repo` yang diterima: `<owner>/<repo>`, `github.com/<owner>/<repo>`, atau
URL penuh.

### Flag penting

| Flag | Arti | Default |
|---|---|---|
| `--repo` | repo sumber | wajib |
| `--path` | direktori induk tempat clone | direktori sekarang |
| `--app-name` | nama aplikasi di server | nama repo |
| `--stack` | `python`, `nodejs`, `java`, `go`, `dotnet`, `php` | ditebak dari isi repo |
| `--app-port` | port aplikasi di dalam container | port standar stack |
| `--deploy-port` | port host | port bebas pertama |
| `--branch` | branch yang dipakai pipeline | branch default repo |
| `--kunci` | `ringan` atau `penuh` | dari `~/.config/autore/kebijakan.conf` |
| `--wajib-review` | review wajib di mode `penuh` (0–6) | dari kebijakan, 1 |
| `--resume` | lanjutkan checkout yang sudah dipush dan cocok repo/branch | mati |

## Kalau clone-nya sudah ada di laptop

`connect` membuat checkout sendiri. Kalau direktori tujuan sudah ada dan isinya
cocok, `--resume` melanjutkan dari push alih-alih mengulang dari clone — berguna
saat langkah 4 atau 5 gagal dan Anda tidak mau mengulang semuanya.

Dari dashboard Anda tidak perlu memilih apa pun: kalau folder itu sisa percobaan
yang gagal dan repo-nya sama, Autore melanjutkan sendiri dengan `--resume`.
Folder yang ternyata berisi repo lain tidak pernah ditimpa — Autore meminta nama
aplikasi lain.

## Satu aplikasi, satu proses

`connect` dan `deploy` mengunci nama aplikasinya lewat berkas
`.kunci/<nama>.lock` di workspace. Kuncinya dibaca semua proses, jadi perintah
`autore` di terminal dan tombol di dashboard tidak bisa memproses aplikasi yang
sama bersamaan. Kalau Anda melihat pesan "sedang diproses oleh ...", tunggu
sampai aksi itu selesai. Kunci yang tertinggal karena prosesnya mati (mis. VPS
reboot) diambil alih otomatis setelah dua jam, atau bisa dihapus manual berkas
`.kunci/<nama>.lock`-nya.

## Kalau push ditolak `403` (akun bot belum jadi collaborator)

`connect` push ke repo Anda sebagai akun bot. Selama akun itu belum diundang,
GitHub menolak di tahap `kirim` dan pesannya menyebut akun mana yang perlu
diundang:

```
Push ditolak GitHub (403): akun `tugure-git-intern` tidak punya izin tulis ke
https://github.com/<owner>/<repo>. Perbaikan: buka <repo>/settings/access, ...
lalu jalankan ulang dengan --resume supaya tidak clone dari nol.
```

1. Buka `https://github.com/<owner>/<repo>/settings/access`.
2. Tambahkan akun bot dengan akses **Write**.
3. Terima undangannya dari akun bot itu.
4. Ulangi `autore connect --repo <owner>/<repo> --resume`.

Percobaan yang gagal di tahap `kirim` tidak meninggalkan aplikasi di daftar
aplikasi dashboard; foldernya tetap ada supaya bisa dilanjutkan.

## Kalau repo sudah punya Dockerfile sendiri

File Anda dipertahankan. Konsekuensinya: pipeline menjalankan gate terhadap image
hasil Dockerfile **Anda**, jadi pastikan:

- proses berjalan sebagai non-root (gate post-build memeriksa UID)
- aplikasi listen di `--app-port` yang Anda berikan
- ada `/health` yang menjawab `{"status":"ok"}` — lihat
  [Health check](../concepts/health.md)

## Kalau `connect` berhenti di tahap Jenkins (`401`)

Penyebab tersering bukan salah username, melainkan token API Jenkins yang sudah
kedaluwarsa. Buat token baru di `<url-jenkins>/user/<user-anda>/configure`, lalu
simpan ulang: jalankan `autore` (menu) dan isi ulang akses Jenkins, atau ganti
baris `token=` di `~/.config/autore/jenkins.conf`. Pesan errornya menyebut kedua
jalur itu.

## Kalau repo-nya cuma mau dikunci

Tidak perlu `connect`. Pakai `autore kunci-repo` — tidak clone, tidak menyentuh
Jenkins:

```bash
autore kunci-repo --repo tugure-reasuransi/nama-repo --kunci penuh --wajib-review 1
```
