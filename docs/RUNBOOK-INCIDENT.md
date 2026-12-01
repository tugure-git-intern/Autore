# Runbook — Insiden operasional

> **Status: Draft untuk langkah live.** Diagnosis di halaman ini bersifat read-only.
> Restart, rollback, dan rotasi credential bertanda **Draft**: prosedurnya belum diuji
> pada host live dan hanya boleh dijalankan admin pemilik host. Jangan menjalankan
> langkah Draft tanpa persetujuan dan tanpa mencatat ID build/release lebih dulu.

Halaman ini dipakai saat layanan Autore tidak sehat: dashboard/API mati, Jenkins macet,
Nexus gagal, scanner gagal, health production gagal, watchdog aktif, atau credential bocor.
Tujuannya bukan memperbaiki secepat mungkin, tetapi menghentikan kerusakan, mengumpulkan
bukti yang cukup, lalu menyerahkan tindakan berisiko ke pemilik yang berwenang.

## Peran dan batas tindakan

| Peran | Boleh melakukan | Tidak boleh melakukan |
|---|---|---|
| Operator dashboard | Membaca status, mencatat gejala, ID build, waktu, dan tautan bukti; menjalankan perintah diagnosis read-only di host yang diizinkan | Restart layanan, rollback, rotasi credential, mengubah ledger, menghapus container/volume |
| Admin rilis | Role `admin`: promote dan rollback production lewat UI/API. Role `qa`: rollback staging lewat API. Memverifikasi hasil | Restart unit host, mengubah konfigurasi server, menghapus data, atau mengganti rollback dengan `docker`/restart manual |
| Admin host (Tim IT/infrastruktur) | Restart unit/container dan memulihkan layanan host; menjalankan prosedur Draft yang disetujui | Memicu rollback rilis (itu aksi Admin rilis ber-role `admin`/`qa`), menghapus volume, ledger, backup, atau riwayat Jenkins |
| Tim IT/infrastruktur | Menangani kegagalan infrastruktur, credential bocor, dan keputusan pemulihan data | Menghapus bukti insiden sebelum insiden ditutup |

Pemilik credential dan kontak eskalasi: **Tim IT/infrastruktur — kontak belum disediakan**.
Jangan mengarang nomor telepon, kanal chat, atau nama petugas.

## Wajib dicatat sebelum tindakan

Isi tabel ini di tiket insiden. Tanpa data ini, eskalasi akan menebak.

| Field | Isi |
|---|---|
| Waktu deteksi | Tanggal dan jam WIB |
| Pelapor | Nama/kanal, bukan credential |
| Gejala | Pesan error persis, halaman/endpoint yang gagal |
| Aplikasi dan environment | Nama app, `staging` atau `production` |
| ID build | Nomor build Jenkins dan tautan console |
| Commit dan image | Commit SHA dan digest image bila sudah ada |
| Release | ID release dan status terakhir di ledger |
| Perubahan terakhir | Deploy, restart, perubahan konfigurasi, atau tidak ada |
| Tindakan | Perintah/aksi, pelaksana, waktu, hasil |
| Selesai | Waktu dan bukti health terakhir |

Aturan umum:

1. Catat ID build/commit dan waktu **sebelum** menjalankan tindakan apa pun.
2. Satu tindakan, satu catatan. Jangan menjalankan beberapa restart/rollback sekaligus.
3. Jangan menyalin token, password, cookie sesi, isi `.env`, atau nilai secret ke tiket,
   chat, commit, atau log. Tulis nama credential saja.
4. Berhenti dan eskalasi bila penyebab belum jelas, bila tindakan akan menyentuh data,
   atau bila sudah satu kali restart tanpa pemulihan.
5. Jangan menutup insiden hanya karena dashboard terlihat normal; verifikasi health,
   build, dan ledger.

## Larangan keras

!!! danger "Jangan pernah"
    - Menghapus volume Docker, terutama `jenkins_home`, `nexus_data`, `sonar_data`,
      `sonar_extensions`, atau `sonar_logs`.
    - Menghapus atau menimpa `release-state.json` dan isi `<workspace>/backup/`.
    - Menjalankan `docker compose down -v`, `docker volume prune`,
      `docker system prune --volumes`, atau `rm -rf` pada direktori data.
    - Mematikan timer watchdog atau mengubah mode watchdog menjadi `off` saat insiden.
    - Membatalkan stage deploy/publish Jenkins yang sedang berjalan tanpa persetujuan.
    - Melewati gate scanner atau mengubah `Jenkinsfile` yang digenerate.
    - Menjalankan dua deploy/rollback untuk app yang sama secara bersamaan.

Volume dan ledger adalah sumber bukti dan satu-satunya riwayat rilis. Menghapusnya
mengubah insiden yang bisa dipulihkan menjadi kehilangan data permanen.

## Triage gejala ke bukti, tindakan aman, dan eskalasi

| Gejala | Bukti read-only | Tindakan aman | Eskalasi dan kriteria berhenti |
|---|---|---|---|
| Dashboard tidak terbuka atau API tidak menjawab | Perintah berikut cocok dengan definisi repo `web/deploy/autore-web-api.service` dan `autore-web-dashboard.service` (unit systemd **user**; health probe/port di `web/README.md`). Mereka belum membuktikan unit atau bind address pada host live: runtime production **belum diverifikasi**. Jalankan hanya di host/akun layanan yang disetujui: `systemctl --user status autore-web-api.service autore-web-dashboard.service`<br>`curl -fsS http://127.0.0.1:9121/healthz`<br>`curl -fsS http://127.0.0.1:9121/api/status`<br>`ss -ltnH 'sport = :9120'`<br>`journalctl --user -u autore-web-api.service -n 80 --no-pager`<br>`journalctl --user -u autore-web-dashboard.service -n 80 --no-pager` | Catat apakah kegagalan muncul setelah deploy web. Dashboard `Requires=autore-web-api.service`, jadi pulihkan API lebih dulu. **Draft:** admin host boleh restart API satu kali, verifikasi `/healthz`, lalu restart dashboard. Jangan rebuild untuk memperbaiki service yang mati. | Berhenti setelah satu restart tanpa pemulihan, bila `.next` hilang/rusak, atau bila `.env`/auth dicurigai. Eskalasi ke Tim IT/infrastruktur — kontak belum disediakan. Bila muncul setelah deploy, lihat [Runbook rollback](RUNBOOK-ROLLBACK.md) dan catat log deploy. |
| Build Jenkins macet atau menunggu executor | Catat ID build, console, stage terakhir, dan waktu. `jenkins-agent.service` adalah nama unit dari `runner/jenkins-agent.service`; status pemasangan live **belum diverifikasi**. Untuk runner yang memakai unit repo, probe read-only: `systemctl status jenkins-agent.service --no-pager` dan `journalctl -u jenkins-agent.service -n 80 --no-pager`. Controller production tidak punya nama unit/container yang terverifikasi di repo ini; `autore-jenkins`, `127.0.0.1:8080`, dan volume `jenkins_home` berasal dari `sandbox/jenkins/docker-compose.yml` dan **hanya untuk sandbox**. | Pastikan macet di antrean/agent, bukan stage deploy yang sedang menulis. Jangan hapus `jenkins_home` atau batalkan stage deploy/publish yang sedang berjalan. **Draft:** restart agent hanya oleh admin host setelah pemilik memverifikasi unit live dan menyetujui tindakan; controller jangan di-restart berdasarkan nama sandbox. | Berhenti bila build sedang di stage deploy/publish, controller tidak sehat, atau pemilik unit live tidak diketahui. Eskalasi ke Tim IT/infrastruktur dengan ID build dan stage terakhir. |
| Nexus gagal, push image gagal, atau digest tidak cocok | Catat console stage `9. Push to Nexus & Verify Remote Digest`, ID build, commit, digest, dan waktu. `autore-nexus`, endpoint `8082` dan registry `5000` ada pada `sandbox/services/docker-compose.yml` (**sandbox saja; bukan endpoint production**). Probe read-only berikut hanya setelah host dikonfirmasi sebagai sandbox: `docker inspect --format '{{.State.Health.Status}}' autore-nexus`; `docker logs --tail 80 autore-nexus`; `curl -fsS http://127.0.0.1:8082/service/rest/v1/status`; `curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:5000/v2/`. Nama service/port Nexus production **belum diverifikasi**. | Jangan promote atau retry push membabi buta; digest berbeda berarti artefak belum terverifikasi. Ambang 3 gagal dan maksimal 2 restart per container yang disebut di `docs/RUNBOOK-WATCHDOG.md` berlaku pada watchdog infrastruktur untuk service sandbox; watchdog Nexus production **belum diverifikasi**. Jangan hapus volume `nexus_data` (volume sandbox bernama itu; volume production **belum diverifikasi**). **Draft:** tindakan pemulihan manual hanya setelah admin host memverifikasi target dan menyetujui satu langkah. | Berhenti bila digest berbeda, storage/volume dicurigai, atau endpoint production belum diketahui. Eskalasi ke Tim IT/infrastruktur; jangan promote sampai digest terverifikasi. |
| Scanner atau security gate gagal | Catat ID build dan `FAILED_STAGE` dari console. Stage `Security Gate` memakai `/usr/local/bin/autore` root-owned (didefinisikan pipeline, runner live belum diverifikasi). Stage `3. Trivy Source & Config Scan`, `4. Clippy & SonarQube SAST Gate`, dan `5. Web Quality Gate` dari Shared Library. `autore-sonarqube`, port `9000`, endpoint `127.0.0.1:9000` hanya ada pada `sandbox/services/docker-compose.yml` (**sandbox saja**); probe hanya setelah mengonfirmasi host sandbox. SonarQube/URL/port production **belum diverifikasi**. | Gate tetap fail-closed. Jangan melewati gate, mengubah `Jenkinsfile`, atau memakai script scanner dari repo. **Draft:** pemasangan ulang binary tepercaya di runner dan pengulangan build memerlukan persetujuan admin runner; jangan memasang atau mengganti binary sendiri. | Berhenti bila binary hilang/tidak tepercaya, service scanner tak terjangkau, atau gate menolak temuan nyata. Eskalasi ke Tim IT/infrastruktur; pengecualian kebijakan harus diputuskan admin dan dicatat. |
| Health production gagal setelah deploy | `health_check_url` pada deployment production aktif di ledger adalah target probe yang dipakai watchdog; URL, status, dan konteks autentikasi live **belum diverifikasi**. Gunakan URL persis dari deployment aktif hanya bila operator punya akses yang disetujui. State yang didokumentasikan: `$AUTORE_WORKSPACE/watchdog-<app>.json`; log: `journalctl -u autore-watchdog@<app>.service -n 80 --no-pager`. `autore-watchdog@<app>.service` adalah template repo, pemasangan live belum diverifikasi. Nama container, port health, dan volume production **belum diverifikasi**; jangan menebak `<app>-production`. | Watchdog production membaca URL health dari deployment aktif dan, dalam mode `on`, mengajukan rollback setelah ambang gagal beruntun (default unit repo 3). Status live/mode/ambang belum diverifikasi; lihat [Runbook watchdog](RUNBOOK-WATCHDOG.md). Jangan menumpuk deploy baru atau restart container. **Draft:** rollback manual dilakukan Admin rilis dengan role `admin` melalui UI/API sesuai [Runbook rollback](RUNBOOK-ROLLBACK.md); `202` berarti job terpicu, bukan selesai. Pantau build dan verifikasi health/ledger; jangan minta Admin host memicu rollback di luar API. | Berhenti bila state/URL/target tidak cocok, tidak ada deployment sehat sebelumnya, watchdog gagal, atau rollback tak sehat. Eskalasi ke Tim IT/infrastruktur. Jangan hapus container/volume atau ledger. |
| Watchdog aktif atau berulang | Untuk production: state per-app `$AUTORE_WORKSPACE/watchdog-<app>.json`, jurnal `journalctl -u autore-watchdog@<app>.service -n 80 --no-pager`, timer `systemctl list-timers 'autore-watchdog@<app>.timer' --no-pager`. Path berasal dari `docs/RUNBOOK-WATCHDOG.md`; `AUTORE_WORKSPACE` dan keberadaan unit/timer pada host live **belum diverifikasi**. Untuk watchdog infrastruktur: `watchdog-infra.json` / `autore-watchdog-infra.service` dan kuota 2 restart dicatat untuk service **sandbox** saja; bukan bukti atau prosedur untuk watchdog production. | Jangan mematikan timer atau mengubah `AUTORE_WATCHDOG_MODE`. Cocokkan per-app state, log, deployment aktif, dan health URL. Production unit repo menetapkan `MODE=on`, ambang 3, timer tiap menit; konfigurasi override dan instalasi live **belum diverifikasi**. Infrastruktur watchdog: ambang Nexus/Jenkins 3, SonarQube 5, maks 2 restart per container hanya untuk sandbox sesuai [Runbook watchdog](RUNBOOK-WATCHDOG.md). **Draft:** tidak ada restart manual sebelum Tim IT/infrastruktur memverifikasi target dan menyetujui satu tindakan. | Berhenti bila terjadi rollback berulang, tidak ada target sehat, state tak cocok, atau watchdog sendiri gagal. Eskalasi ke Tim IT/infrastruktur dan sertakan state JSON, jurnal, ID build/release, serta waktu. Jangan menghapus volume/ledger. |
| Credential atau secret bocor | Commit SHA, path, baris, dan aturan scanner yang menandai; visibilitas repo; waktu temuan. **Jangan** mencetak nilai secret, `git show` isi file, atau `cat` `.env`. | Anggap sudah bocor meskipun baru ada di commit lokal. Cabut/rotasi credential di sumbernya lebih dulu mengikuti [Runbook credential](RUNBOOK-CREDENTIALS.md); history rewrite hanya setelah rotasi. **Draft:** langkah rotasi belum diuji live. | Eskalasi segera ke Tim IT/infrastruktur — kontak belum disediakan. Bila credential production, hentikan deploy/promote. Jangan menganggap penghapusan commit sebagai perbaikan. |

## Setelah tindakan

1. Verifikasi health dari endpoint yang sama dengan yang dipakai pipeline, bukan hanya
   tampilan dashboard.
2. Catat hasil akhir: build sukses/gagal, digest yang aktif, status release, dan waktu.
3. Bila rollback terjadi, pastikan event `rolled_back` dan `health` `ok` ada di ledger;
   jangan mengedit ledger untuk "merapikan" hasil.
4. Bila insiden melibatkan credential, jangan tutup tiket sebelum credential lama dicabut
   dan penggantinya diuji.
5. Simpan state watchdog, jurnal, dan console build sebagai lampiran tiket. Jangan
   menghapus container/volume untuk "membersihkan" bukti.

## Runbook terkait

- [Runbook rollback](RUNBOOK-ROLLBACK.md) — rollback rilis aplikasi memakai digest.
- [Runbook watchdog](RUNBOOK-WATCHDOG.md) — ambang, mode, dan batas watchdog.
- [Runbook credential](RUNBOOK-CREDENTIALS.md) — rotasi credential dan secret.
