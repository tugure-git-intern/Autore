# Pemecahan Masalah

Urutan yang selalu berhasil: `autore doctor` dulu, baru lihat gate mana yang
merah. Menambal Jenkinsfile biasanya memperburuk — file itu digenerate.

## `doctor` merah

| Yang merah | Perbaikan |
|---|---|
| Docker | daemon harus hidup: `systemctl status docker`. Scanner berjalan di container, jadi tanpa daemon gate gagal. |
| Java | pasang JDK yang diminta; Jenkins agent lokal butuh Java. |
| Jenkins | `autore deploy` bukan perintah rotasi credential: secara default perintah ini memakai ulang credential tersimpan, bisa commit perubahan proyek, melakukan push ke `main` (dengan percobaan force-push jika push biasa gagal), lalu memicu Jenkins. Jangan jalankan untuk diagnosis atau hanya untuk mengubah credential. Ikuti [runbook credential](runbooks/RUNBOOK-CREDENTIALS.id.md) bersama admin infrastruktur; `--reconfigure` tetap meneruskan alur deploy. |
| Runner | binary Autore tidak di `PATH` atau tidak bisa dieksekusi. |

## Gate 2 — Gitleaks menangkap sesuatu

Yang ditangkap biasanya bukan kunci asli tapi file yang seharusnya tidak masuk
repo. Hapus dari riwayat, jangan hanya dari commit terakhir — nilai yang pernah
dipush dianggap bocor dan harus dirotasi di sumbernya.

`AUTORE_HOOK_SKIP=1 git commit` hanya untuk darurat lokal. Gate Gitleaks di
Jenkins tetap berjalan dan tetap akan menolak.

## Gate 3 / 7 — Trivy menemukan CVE

Naikkan versi dependency atau image dasar. Memblokir severity lewat
`--severity CRITICAL` hanya mempersempit gate resmi; kalau memang perlu
pengecualian, itu keputusan admin dan harus tercatat — bukan flag yang ditempel
di pipeline satu app.

## Gate 4 — Clippy / SonarQube

Clippy: `cargo clippy --fix` lokal dulu. SonarQube: lihat temuan yang ditandai
`BLOCKER`/`CRITICAL`; ambang gate tidak dinegosiasikan per app.

## Gate 5 / 5.5 — web & E2E

`vitest`, `tsc`, dan `build` harus hijau lokal sebelum push. E2E gagal karena
environment-nya (browser tidak ada, base URL salah) bukan alasan melewati gate —
perbaiki setup-nya.

## Gate 9 — push ke Nexus / digest tidak cocok

Image sudah dibuild tapi tidak ditemukan di registry, atau digest yang terbaca
berbeda dari yang dicatat. Penyebab umum: kredensial Nexus kedaluwarsa, tag
ditimpa proses lain, atau push terpotong. Jangan retry membabi buta — digest
berbeda berarti artefak berbeda, dan gate 10 menolak memakai yang tidak
terverifikasi.

## Gate 10 — deploy gagal

Hampir selalu health check. Cek berurutan:

```bash
curl -i http://127.0.0.1:<app-port>/health     # harus {"status":"ok"} 200
docker ps --filter name=<app>                  # container hidup?
docker logs <container> --tail 50              # aplikasi listen di port yang benar?
```

Kalau `/health` tidak ada sama sekali, pipeline sudah memperingatkan sejak
`init`/`connect`: lihat [Health check](concepts/health.md).

## Deploy berhenti: "Port bentrok"

Penjaga port menolak sebelum container dibuat. Pesannya menyebut pemilik port,
misalnya `port 8305 milik 'tes-initt' (staging), bukan 'app-lain'`. App lama tetap
hidup; tidak ada yang rusak.

Pilihan:

1. **Pindah nomor** (disarankan): `autore connect --resume --app-name NAMA`, lalu
   build ulang. Nomor baru dipilih dari yang kosong dan ditulis ulang ke
   `Jenkinsfile`.
2. **Catatan yang salah**: perbaiki `environments.json`/`registry.tsv` agar cocok
   dengan kenyataan, lalu build ulang.
3. **Darurat**: `AUTORE_PORT_GUARD=off` pada build itu. Log akan mencatat bahwa
   penjaga dimatikan.

Pesan `port N sedang dipakai container lain: X` berarti port itu benar-benar
dipegang container yang tidak dikenal ledger — hentikan/rename container `X`
lebih dulu.

## `autore update` gagal 403 dari GitHub API

GitHub memberi 60 permintaan API tanpa token per jam **per alamat IP**. Satu kantor
biasanya berbagi satu IP publik, jadi beberapa kali `autore update` oleh beberapa
orang sudah cukup menghabiskan kuota untuk semua:

```text
ERROR: Gagal menghubungi GitHub Releases (...): curl: (22) ... 403
```

Sekarang updater punya jalur cadangan: tag terbaru dibaca dari pengalihan
`github.com/<repo>/releases/latest`, yang tidak memakai kuota API, sehingga update
tetap jalan walau kuota habis. Untuk menaikkan batas dari 60 menjadi 5.000
permintaan per jam, setel token:

```bash
export GITHUB_TOKEN="$(gh auth token)"   # atau GH_TOKEN
```

Taruh baris itu di `~/.bashrc` supaya permanen. Token hanya dipakai jalur API;
biner yang diunduh tetap diverifikasi terhadap `SHA256SUMS`.

## `autore update` gagal 404 pada `SHA256SUMS`

Rilisnya ada, tapi salah satu asetnya hilang, jadi updater tidak punya pembanding
hash. Periksa rilisnya dari luar:

```bash
bash scripts/cek-rilis.sh v<versi>
```

Perintah itu menyebut aset mana yang hilang dan apakah hash cocok dengan berkas
yang benar-benar terbit. CI tidak pernah menulis aset rilis — penerbitan terjadi di
host rilis, dan cara biasanya satu perintah:

```bash
autore rilis
```

Perintah itu menentukan versi, menjalankan gerbang, build, unggah, verifikasi dari luar,
lalu memasang hasilnya; berhenti di kegagalan pertama. Padanan manualnya, urutan sama:

```bash
bash scripts/build-musl-release.sh
bash scripts/publish-release.sh dist
bash scripts/cek-rilis.sh v<versi>   # wajib lulus sebelum bilang "sudah rilis"
```

Kalau asetnya sudah telanjur hilang, unggah ulang `SHA256SUMS` yang dihitung dari
biner **remote** (bukan dari `dist/`, yang bisa berasal dari build berbeda).

`publish-release.sh` sekarang memasang kembali aset lama kalau unggahan pengganti
gagal, dan `ci-nexus-publish.sh` hanya *memeriksa* kelengkapan — tidak menerbitkan.

## `connect` berhenti: push ditolak `403`

Autore push ke repo Anda sebagai akun bot. Kalau akun itu belum jadi collaborator,
GitHub menolak di tahap `kirim`:

```
Push ditolak GitHub (403): akun `tugure-git-intern` tidak punya izin tulis ke
https://github.com/<owner>/<repo>.
```

Perbaikannya satu kali per repo:

1. Buka `https://github.com/<owner>/<repo>/settings/access`.
2. Tambahkan akun bot itu sebagai collaborator dengan akses **Write**.
3. Terima undangannya dari akun bot (undangan tidak diterima otomatis).
4. Ulangi dengan `--resume` supaya clone tidak diulang:
   `autore connect --repo <owner>/<repo> --resume`.

Di dashboard, pesan gagal menampilkan tautan undang dan tombol **Lanjutkan
Percobaan Sebelumnya**. Percobaan yang gagal tidak lagi meninggalkan aplikasi
hantu di daftar aplikasi.

## Build pertama lambat

Wajar. Image dasar belum ada di cache registry, dan 10 gate berjalan berurutan.
Build berikutnya jauh lebih cepat.

## Dashboard tidak terbuka

```bash
autore status
autore logs --lines 100
```

Port dashboard 9120, API 9121. Kalau `start` sukses tapi halaman kosong, cek API
dulu — dashboard membaca dari `/api/status`.

## Masih macet

Untuk insiden production, berhenti sebelum restart, retry push, atau mengubah gate. Catat ID build, stage, commit, release, dan waktu; gunakan [Penanganan insiden](runbooks/RUNBOOK-INCIDENT.id.md) untuk triage read-only dan eskalasi. Pekerjaan upgrade mengikuti [Upgrade Autore](runbooks/RUNBOOK-UPGRADE.id.md).

Kumpulkan tiga hal sebelum bertanya ke admin: keluaran `autore doctor`, nomor
gate yang merah, dan 50 baris log terakhir dari build itu. Tanpa ketiganya,
diagnosis akan menebak.
