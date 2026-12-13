# Runbook — Watchdog production

> **Draft — instalasi dan uji live belum diverifikasi.** Jangan pasang atau jalankan watchdog di production berdasarkan dokumen ini. Pemilik infrastruktur harus memeriksa konfigurasi host aktual, file unit, environment, target app, dan jalur pemulihan yang disetujui sebelum prosedur apa pun dapat digunakan.

## Perilaku yang tercatat di source

Timer systemd memanggil `web/apps/api/scripts/watchdog.ts` tiap menit untuk satu app. Script mem-probe `health_check_url` deployment production aktif; setelah `AUTORE_WATCHDOG_AMBANG` gagal beruntun (default 3) ia dapat memicu rollback ke deployment sehat terakhir lewat job `<app>-rollback`.

- Script default ke `dry-run` bila `AUTORE_WATCHDOG_MODE` tidak disetel. Dry-run mencatat `akan_rollback`, menyatakan rollback tidak dijalankan, lalu keluar dengan status 0. Itu hanya mencatat rencana; bukan bukti rollback atau pemulihan berhasil.
- Unit systemd template menetapkan `on`; nilai default ambang 3 dan konfigurasi template adalah fakta source repo, bukan verifikasi bahwa unit atau konfigurasi tersebut terpasang di host live.
- `/etc/autore/watchdog-<app>.env` dimuat setelah environment global dan dapat menimpa mode per app. Lokasi, kepemilikan, isi, izin, dan pemakaian aktual file-file tersebut pada host live belum diverifikasi.
- URL health berasal dari deployment production aktif di ledger kecuali ditimpa oleh `AUTORE_WATCHDOG_URL`.
- Port host rollback diambil dari `production.deploy_port` di `environments.json` dan dikirim ke job sebagai `ROLLBACK_DEPLOY_PORT`. Tanpa itu container yang sudah hilang tidak dapat dipulihkan karena port tidak dapat disimpulkan dari container.

## Berkas dan env (lokasi dari repo, belum diverifikasi di host)

| Hal | Lokasi |
|---|---|
| Unit | `/etc/systemd/system/autore-watchdog@.service`, `autore-watchdog@.timer` |
| Env global | `/etc/autore/watchdog.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) |
| Env per app | `/etc/autore/watchdog-<app>.env` (opsional, menimpa global) |
| Status | `$AUTORE_WORKSPACE/watchdog-<app>.json` (`gagal_beruntun`) |
| Jurnal | `journalctl -u autore-watchdog@<app>.service` |

Variabel yang dibaca script: `AUTORE_WATCHDOG_APP` (wajib), `AUTORE_WATCHDOG_MODE`, `AUTORE_WATCHDOG_AMBANG`, `AUTORE_WATCHDOG_TIMEOUT_MS`, `AUTORE_WATCHDOG_URL` (menimpa URL dari ledger), `AUTORE_NOTIFY_BIN`.

Jangan menaruh token atau nilai secret dalam dokumen, command history, log, atau tiket.

## Batas keselamatan — sebelum instalasi atau pengujian apa pun

Seluruh prosedur instalasi dan pengujian live masih Draft. Jangan menguji dengan menghentikan container/service production, memicu rollback production, mengulang start untuk melewati ambang, atau menimpa file environment yang sudah ada.

Pengujian hanya boleh memakai aplikasi uji **nonproduction yang terisolasi**, dengan persetujuan pemilik infrastruktur dan jalur pemulihan yang sudah disetujui serta dapat dipakai. Periksa dan cadangkan file environment per-app yang sudah ada sebelum perubahan apa pun; jangan menggantinya tanpa meninjau isi, pemilik, izin, serta konfigurasi yang ada. Tidak ada perintah overwrite atau simulasi yang disediakan di sini. Bila tidak ada target nonproduction aman, backup yang dapat diperiksa, atau jalur pemulihan yang disetujui, **jangan jalankan pengujian**.

Dry-run tidak membuktikan pemulihan. Sebelum status Draft dicabut, pemilik harus memvalidasi prosedur pada target nonproduction terisolasi, mencatat bukti bahwa aksi pemulihan benar-benar berjalan, dan menetapkan cara menghentikan serta memulihkan pengujian dengan aman. Tidak ada hasil live yang diklaim oleh dokumen ini.

## Instalasi (Draft — belum diverifikasi)

Langkah berikut berasal dari file unit di repo dan belum diuji pada host live. Jalankan hanya oleh pemilik host setelah memeriksa unit, environment, target app, dan jalur pemulihan:

1. Cadangkan unit lama dan environment yang ada; jangan menimpa tanpa meninjau isinya.
2. Pasang unit dan timer dari `deploy/systemd/`, jalankan `systemctl daemon-reload`, lalu enable timer untuk app yang disetujui.
3. Periksa jurnal dan state file setelah satu interval; hentikan bila unit gagal atau target tidak sesuai.
4. Unit lama `autore-watchdog.service` (satu app hardcoded) sudah digantikan template `@`; simpan salinannya di `/etc/autore/units-backup/` sebelum dihapus.

## Batas yang tercatat di source

- Satu port per container (aplikasi multiport belum didukung).
- Rollback staging belum mengirim port (entri `staging` di `environments.json` tidak dibaca `bacaLingkungan`); rollback staging manual tidak terpengaruh.
- Kalau tidak ada deployment sehat sebelumnya, watchdog hanya mengabari Telegram dan keluar 1 — production perlu tindakan manual.

## Watchdog infrastruktur

`scripts/watchdog-infra.sh` adalah mekanisme terpisah untuk service sandbox Nexus, SonarQube, dan Jenkins. Container dengan health `unhealthy` atau yang berhenti dihitung gagal; `starting` dan `none` tidak memicu restart. Setelah 3 pemeriksaan gagal untuk Nexus/Jenkins atau 5 untuk SonarQube, watchdog menjalankan satu restart lalu mengirim kabar Telegram. Maksimal 2 restart per container; setelah itu ia mengabari perlunya tindakan manual. Status disimpan atomik di `$AUTORE_WORKSPACE/watchdog-infra.json`; status sehat mereset counter dan kuota restart.

Selain kesehatan container, watchdog memeriksa pemakaian disk `/` tiap jalan: bila melewati 85% ia mengirim satu kabar Telegram (tidak berulang tiap menit), dan dianggap pulih setelah turun di bawah 80%. Disk penuh membuat build gagal total, jadi kabar ini penanda perlunya bersih-bersih Nexus/workspace.

Ambang, restart, unit, host, dan konfigurasi live tidak diverifikasi oleh halaman ini. Jangan menganggap perilaku sandbox sebagai prosedur production. Uji yang memakai stub/test fixture (`bash scripts/test-watchdog-infra.sh`) bukan bukti bahwa instalasi atau pemulihan live berhasil.

## Retensi image dan rotasi log

Dua barang tumbuh tanpa batas di host: image build di daemon Docker runner dan berkas log
Autore sendiri. Keduanya kini punya pemilik terjadwal.

| Bagian | Letak | Perilaku |
|---|---|---|
| Retensi image | `autore-retensi-image.timer` (Senin 03:30 WIB, `Persistent=true`) menjalankan `scripts/retensi-image.py` sebagai user `tugure` (grup `docker`) | menyimpan 10 build terakhir per app (`AUTORE_KEEP_BUILDS`), tidak pernah menghapus build yang dirujuk event `approved`/`rejected` atau deploy sukses terakhir staging/production, dan hanya menyentuh daemon Docker lokal — registry Nexus, ledger, dan log Jenkins tidak disentuh. Tanpa `--apply` ia hanya mencetak kandidat |
| Rotasi log | `/etc/logrotate.d/autore` | memutar `~/.local/state/autore/audit.log` dan `$AUTORE_WORKSPACE/image-retention.log` mingguan, menyimpan 8 berkas, `copytruncate` supaya penulis tidak perlu membuka ulang berkasnya |

Keduanya dipasang dari repo (`runner/autore-retensi-image.{service,timer}`,
`runner/autore-logrotate.conf`) oleh `runner/setup-agent.sh`, jadi agen baru ikut punya
tanpa langkah manual.

Batas: membersihkan image lokal **tidak** membebaskan registry Nexus, dan memang bukan
tujuan skrip itu. Volume Nexus adalah pemakai disk terbesar di host sandbox; menghapus tag
registry bisa memutus rollback by digest, jadi itu tindakan manual yang disengaja, bukan
retensi otomatis. Watchdog infrastruktur hanya mengabari pemakaian disk — ia tidak
membersihkan apa pun.
