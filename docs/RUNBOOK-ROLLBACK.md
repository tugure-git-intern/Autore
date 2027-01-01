# Runbook Rollback Release

Satu halaman. Dipakai saat rilis di staging/production bermasalah dan harus dikembalikan ke deployment sebelumnya.

> **Draft — prosedur live belum diverifikasi.** Jangan jalankan rollback live berdasarkan runbook ini sampai pemilik infrastruktur meninjau dan menyetujui prosedur, target, jendela perubahan, serta jalur pemulihan.

## Apa arti rollback di Autore

Rollback = **deploy ulang deployment sehat terakhir** di environment itu (yang bukan deployment aktif), memakai **digest image** yang tercatat di ledger — bukan rebuild, bukan tag. Setiap rollback dicatat sebagai event baru di
`~/autore-workspace/release-state.json` dan mengubah pointer `active_deployment_id` environment tersebut.

Target yang dipilih sistem: deployment sehat terakhir di environment itu, id-nya bukan yang sedang aktif.

## Siapa yang boleh

Role dibaca server dari `web/allowed-users.json`, bukan dari token browser.

| Aksi | Role minimum | Syarat status release |
|---|---|---|
| Setujui / Tolak staging | `qa` | `menunggu_persetujuan` |
| Promosikan ke production | `admin` | `disetujui` |
| Rollback production (UI atau API) | `admin` | release aktif dengan deployment sehat sebelumnya |
| Rollback staging (UI atau API) | `qa` | rilis memegang deployment aktif staging, status mengizinkan rollback, dan ada deployment sehat sebelumnya |

Penolakan wajib menyertakan alasan (tombol **Tolak** → isi alasan → kirim).

## Jalur 1 — UI (staging atau production)

Gunakan label UI Inggris berikut: **Rollback Staging** dan **Rollback Production**. Dashboard menampilkan tombol sesuai role: **Rollback Production** hanya untuk `admin`, **Rollback Staging** untuk `qa` ke atas.

1. Login dashboard.
2. Buka `/pipeline?app=<app>`.
3. Pada kartu rilis, pilih **Rollback Staging** (`qa` ke atas) untuk rilis yang sedang memegang deployment aktif staging, atau **Rollback Production** (`admin`) untuk rilis berstatus **Aktif** di production.
4. Konfirmasi. `202` berarti job `<app>-rollback` sudah dipicu, bukan bahwa deployment selesai; pantau build Jenkins dan verifikasi health serta ledger.

Dashboard bukan kontrol otorisasi. API menegakkan role-nya sendiri: `qa` untuk staging, `admin` untuk production. Rilis yang bukan deployment aktif staging tidak menampilkan **Rollback Staging**; di sana tidak ada yang bisa dibalik.

## Jalur 2 — API (staging atau production)

```bash
curl -sS -X POST "http://127.0.0.1:9121/api/releases/<release-id>/rollback" \
  -H 'content-type: application/json' \
  --data '{"environment":"staging"}' \
  -b <cookie-sesi-dashboard>
```

Aturan body (ditegakkan 400):

- `environment` **wajib**, hanya `staging` atau `production` — persis, huruf kecil.
- `Production`, `prod`, `""`, `null`, atau kunci tambahan lain ditolak.
- Tidak ada nilai default: rollback tanpa environment tidak pernah jalan.

| Respons | Arti |
|---|---|
| `202` | Job dipicu; pantau Jenkins untuk hasil akhir |
| `400` | Body/ID salah |
| `403` | Role kurang (production perlu `admin`) |
| `404` | Release tidak ditemukan |
| `409` | State/target/environment tidak valid, belum dikonfigurasi, atau rollback lain sedang jalan |
| `502` | CLI gagal memicu job Jenkins atau kegagalan upstream |

## Yang dijalankan di belakang

1. API menjalankan `autore release trigger-rollback` untuk job Jenkins `<app>-rollback` (`Jenkinsfile.rollback`), agent `vps-runner-1`. CLI menyegarkan XML job dari repo Autore `main` (membuat job kalau belum ada) lalu memicu rollback dalam request yang sama, dengan `ROLLBACK_APPROVAL_TOKEN` bertanda tangan.
2. Stage 2 job memverifikasi token itu lewat `autore release verify-rollback` (helper root `autore-verify-rollback`) sebelum menyentuh docker: token mengikat release, pelaku, environment, deployment target, digest, port, dan path health. Memicu job langsung ke Jenkins tanpa token ditolak.
3. Job memakai binary kanonik `/usr/local/lib/autore-ci/autore` + `ci-deploy-by-digest.sh` mode rollback.
4. Skrip menarik image **by digest**, mengganti container, lalu health check.
5. Hasil ditulis sebagai event `deploy_result` (tidak ada kind `rollback`) dengan `outcome` `rolled_back`, `rollback_failed`, atau `failed_no_active`, dan `health` `ok`/`gagal`.

Satu job per commit; tidak ada retry otomatis dan tidak ada rollback berantai.

## Verifikasi setelah rollback

Verifikasi berikut menjelaskan pemeriksaan yang tersedia; prosedur live tetap Draft sampai divalidasi dan disetujui pemilik infrastruktur.

```bash
curl -s "http://127.0.0.1:9121/api/releases?app=<app>" | jq '.data.releases[0], .data.environments'
docker inspect -f '{{index .Config.Image}}' <app>-<environment>     # harus @sha256:...
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<health-port>/
```

Lulus kalau:

- release target berstatus `rolled_back`, `health` = `ok`;
- `environments[].active_deployment_id` menunjuk deployment target (bukan yang lama);
- image container = digest target;
- health endpoint balas `200`.

Dashboard akan menampilkan badge **Rolled Back** pada kartu release tersebut.

## Kalau gagal

1. Baca `health`/`outcome` event terakhir: `rollback_failed` + `gagal` berarti container sudah diganti tapi tidak sehat atau pull gagal.
2. Buka console job `<app>-rollback` di Jenkins (build terakhir) — di situ tertulis digest yang dipakai dan error-nya.
3. Jangan mengulang berkali-kali: perbaiki penyebabnya dulu (registry 429, digest salah, port bentrok).
4. Ledger perlu dikoreksi → ini bukan prosedur live yang disetujui. Hentikan semua penulis ke ledger terlebih dahulu dan koordinasikan jendela perubahan; kerjakan serta validasi salinan offline/fixture terlebih dahulu, termasuk integritas format dan pembacaan seluruh event, sebelum menyentuh file live. Satu event rusak membuat `/api/releases` gagal dibaca (502). Jangan mengedit ledger live jika penulis tidak dapat dikuieskan atau fixture belum tervalidasi; minta pemilik infrastruktur menyetujui prosedur. Tidak ada perintah edit manual yang diberikan.

## Larangan

- Rollback memakai tag (`:latest`, `build-N`) — hanya digest.
- Mengedit `release-state.json` tanpa backup.
- Rollback aplikasi lain sebagai "percobaan" di production.
- Menjalankan dua rollback bersamaan untuk app yang sama.
