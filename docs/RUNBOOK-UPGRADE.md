# Runbook — Upgrade Autore

> **Status: Draft untuk setiap upgrade live, rollback, dan pemulihan backup.** Ini urutan review/preflight berbasis repo, bukan otorisasi perubahan produksi. Prosedur live, owner, jadwal, kapasitas host, akses, dan pemulihan belum diverifikasi. Tim infrastruktur harus menyetujui langkah dan jendela perubahan sebelum eksekusi. Tidak ada deploy/restart dijalankan saat menyusun dokumen ini.

## Prinsip perubahan

1. Upgrade satu komponen pada satu waktu: CLI, web, Jenkins Shared Library, atau runner.
2. Jangan gabungkan upgrade, migrasi data, rotasi credential, deploy, dan cleanup menjadi satu perintah atau perubahan tak terhentikan.
3. Setiap langkah tulis perlu prasyarat, pemilik, bukti, kondisi berhenti, dan rencana pemulihan yang disetujui.
4. Jangan menghapus Docker volume, ledger, backup ledger, atau riwayat Jenkins. Upgrade tidak perlu menghapus data ini.
5. Jangan upgrade saat insiden, watchdog rollback/restart, atau build deploy/publish masih berjalan.

## Preflight — wajib sebelum setiap komponen

### Persetujuan dan scope

- [ ] Ada change record dengan pemilik teknis, approver, jendela, komponen, versi sumber/target, app dan environment terdampak.
- [ ] Tidak ada insiden, deploy, promote, rollback, atau backup yang sedang berjalan.
- [ ] Changelog/release note versi target sudah dibaca; incompatibility, migrasi, perubahan config/data, dan batas dukungan dicatat.
- [ ] Admin memverifikasi konfigurasi live. Nama unit pada repo bukan bukti unit tersebut terpasang di server.
- [ ] Kriteria sukses, observasi, dan titik berhenti disetujui sebelum perubahan.

### Status source dan versi

Pada checkout yang disiapkan untuk upgrade, baca status sebelum menyentuh file:

```sh
git status --short --branch
git rev-parse HEAD
git diff --check
```

Pohon kerja harus bersih untuk menjalankan `scripts/deploy-web.sh`. Gerbang skrip memakai `git status --porcelain --ignore-submodules`: perubahan belum di-stage, perubahan sudah di-stage, dan berkas untracked semuanya membuat skrip berhenti; hanya keadaan submodule dan berkas yang diabaikan `.gitignore` yang tidak dihitung. Skrip kemudian menjalankan `git pull --ff-only`, membangun dashboard, menukar direktori `.next`, lalu me-restart unit dashboard. Jangan jalankan sebelum memverifikasi pemilik, branch, host, remote, dan versi skrip. Deploy script tidak dijalankan saat menyusun dokumen ini.

Simpan di change record sebelum upgrade:

- commit SHA penuh dan branch;
- versi CLI dari `cli/Cargo.toml` dan versi binary host (bila bisa dibaca tanpa mengubahnya);
- versi serta digest image aktif dan target;
- versi web dari package metadata/lockfile yang relevan;
- revision Jenkins Shared Library controller;
- versi Java, Node, Docker/Compose, Playwright dan agent runner;
- checksum artefak build atau digest image serta waktu pengambilan.

Versi repo adalah **source target**, bukan jaminan versi live. Versi/digest live belum diverifikasi; jangan anggap `main` sama dengan production.

### Backup ledger dan data

`release-state.json` adalah satu-satunya riwayat rilis. Sebelum perubahan yang dapat mempengaruhi app, rilis, atau ledger:

1. Pastikan lokasi `AUTORE_WORKSPACE`, `AUTORE_LEDGER`, dan `AUTORE_BACKUP_DIR` pada host yang disetujui. Default script memakai `~/autore-workspace`; nilai live belum diverifikasi.
2. Pastikan media backup, akses, timestamp, ruang, dan retensinya diketahui. Prosedur snapshot/pemulihan volume production belum diverifikasi.
3. Periksa ledger sebagai JSON sah dengan array `events`; jangan memperbaiki atau menimpa ledger saat backup.
4. Periksa rencana backup dengan mode default **dry-run**. Backup nyata memakai `--apply` hanya oleh admin sesuai prosedur live yang diverifikasi.
5. Verifikasi salinan read-only, ukuran, SHA-256, dan catat bukti. Jangan mengandalkan pesan `salin ok` saja.
6. Jangan upgrade bila ledger tidak ada/tidak sah, backup gagal, atau pemulihannya belum disetujui dan diverifikasi.

`scripts/backup-ledger.py` hanya menyalin ledger valid; default dry-run, `--apply` menulis, dan script memangkas backup sesuai retensi. Periksa dampak retensi sebelum `--apply`. Pemulihan backup adalah **Draft**: belum ada langkah restore ledger/volume yang diverifikasi untuk live. Jangan restore, menimpa ledger, menghapus backup, atau menghapus volume tanpa rencana pemulihan tertulis, backup kedua, persetujuan pemilik data, dan pemeriksaan integritas.

### Disk dan kapasitas

- [ ] Admin host memeriksa ruang bebas filesystem untuk source, build sementara, log, dan data service memakai alat read-only yang disetujui host.
- [ ] Ruang cukup untuk mempertahankan artefak/versi sebelumnya dan backup selama observasi.
- [ ] Bila kapasitas, mount, atau lokasi volume tidak diketahui, catat **belum diverifikasi** dan hentikan perubahan sampai admin mengonfirmasi.
- [ ] Jangan membebaskan ruang dengan menghapus Docker volumes, ledger, backup, atau Jenkins home. Hindari `docker system prune --volumes` dan `docker compose down -v`.

### Build dan test lokal/CI

- [ ] Checkout commit tercatat; pastikan pohon bersih lagi sebelum build.
- [ ] Ikuti build/test project dan pipeline CI. Untuk `web/`, `web/README.md` mendokumentasikan `npm test`; Jenkins menjalankan web quality gate jika `web/package.json` ada. Jangan melewati security gate atau test gagal.
- [ ] Catat log, commit, artefak, checksum/digest, dan hasil seluruh gate.
- [ ] Pastikan artefak promosi identik dengan yang lulus gate; digest mismatch menghentikan perubahan.
- [ ] Jika build/test gagal, jangan deploy; simpan bukti dan eskalasi.

## Urutan upgrade per komponen

Semua prosedur berikut **Draft untuk live** sampai pemilik host memeriksa konfigurasi aktual dan menyetujui change. Upgrade satu komponen, verifikasi, baru mulai komponen berikutnya.

### CLI Rust

1. Konfirmasi `cli/Cargo.toml`, Cargo lockfile, target platform, versi binary live, dan proses pemanggil CLI pada host.
2. Build dan uji artefak di runner/build host disetujui; catat SHA-256 binary dan commit. Build tidak boleh mengubah ledger/config live.
3. Bandingkan kontrak CLI/API yang dipakai web dan Jenkins. Perubahan format ledger atau opsi CLI memerlukan rencana kompatibilitas/pemulihan yang disetujui.
4. Deploy binary hanya melalui mekanisme host yang diverifikasi admin. Cara upgrade CLI live, instalasi binary, dan rollback versi belum diverifikasi (**Draft**).
5. Verifikasi versi binary dari metadata yang disetujui; bila menjalankan `autore doctor`, tangani output sebagai informasi operasional dan pastikan perintah tidak menampilkan secret. Uji alur nonproduction saja; jangan memicu deploy production untuk menguji binary.

### Web (API dan dashboard)

Web terdiri atas API Hono dan dashboard Next.js; repo mendefinisikan API di `127.0.0.1:9121`, dashboard di `0.0.0.0:9120`, dan dashboard membutuhkan API. Ini konfigurasi repo, bukan konfirmasi port/route live.

1. Build dan jalankan seluruh test web serta CI gate sebelum deploy.
2. Baca `scripts/deploy-web.sh` dari commit disetujui. Skrip dijalankan tanpa argumen sebagai pemilik pohon (bukan root/jenkins), memeriksa pohon bersih (`git status --porcelain --ignore-submodules` — staged, unstaged, dan untracked semuanya ditolak), membangun direktori `.next-baru`, menukar `.next`, dan me-restart unit dashboard. Skrip menjalankan `git pull --ff-only`; verifikasi branch/remote lebih dulu agar commit terpasang tidak berubah tanpa sengaja.
3. Pakai skrip hanya bila admin mengonfirmasi `AUTORE_REPO`, pemilik pohon, unit, port, hak systemd user, ruang disk, state API/dashboard, prosedur backout, dan maintenance window. Jangan jalankan dari workstation atau checkout yang salah.
4. Setelah deploy disetujui, cek API `/healthz` dan `/api/status`, dashboard `/`, log, status unit, dan API aksi aman. Catat commit, versi, checksum/digest, serta waktu.
5. Bila health gagal, hentikan upgrade lain. Skrip mencoba kembali ke `.next-lama`, tetapi rollback live, kondisi kehilangan `.next-lama`, API rollout, migrasi, dan backout versi **belum diverifikasi (Draft)**. Jangan bersihkan direktori atau restart lagi tanpa persetujuan admin host.

### Jenkins Shared Library

Shared Library menggunakan global step `autorePipeline()` pada `vars/autorePipeline.groovy`; repo memanggil library bernama `autore`. Revision live dan konfigurasi controller belum diketahui.

1. Catat revision library di controller dan commit `vars/`, `resources/`, serta konfigurasi target.
2. Jalankan test tersedia dan review seluruh stage/gate yang berubah; periksa script tepercaya `/usr/local/lib/autore-ci` yang dibutuhkan pipeline.
3. Tinjau kompatibilitas CLI, Jenkins plugins/controller, credential IDs, dan ledger. Jangan mengubah atau mencetak secret.
4. Cara pin revision, refresh cache library, dan rollback konfigurasi controller **belum diverifikasi (Draft)**. Admin Jenkins harus mengonfirmasi prosedur nonproduction dan pemulihan sebelum upgrade.
5. Uji job nonproduction tanpa deploy production. Catat build ID, revision library, stage, gate, commit, dan digest.

### Runner Jenkins

Repo setup memasang Java 21, Docker/Compose v2, Node.js minimal 22, dan Playwright Chromium. `runner/install-agent-service.sh` memasang `jenkins-agent.service`; agent berjalan sebagai user `jenkins`, memakai Java, `agent.jar`, `/etc/jenkins-agent/agent.env` dan secret file. Ini konfigurasi repo saja; versi/runtime live belum diverifikasi.

1. Catat versi Java, Node, npm, Docker/Compose, Playwright/browser, agent jar, CLI, `/usr/local/lib/autore-ci` scripts, dan `/usr/local/bin/autore` pada runner.
2. Bandingkan target dengan `runner/setup-agent.sh`, `runner/install-agent-service.sh`, `.nvmrc`, dan Jenkins gate. Periksa kompatibilitas Node/Playwright bersama.
3. Rencanakan runner drain/offline. **Draft:** drain, urutan instalasi live, downtime, dan pemulihan belum diverifikasi; admin Jenkins/host harus menyetujui prosedur perubahan.
4. Uji satu runner dan build nonproduction: checkout, scanner tepercaya, web test, publish ke sandbox disetujui, serta koneksi agent.
5. Jangan menghapus `/home/jenkins/agent`, Jenkins volume, atau cache/artefak yang sedang dipakai. Jangan pasang ulang agent atau rotasi secret tanpa change terpisah disetujui.

## Observasi, penghentian, pemulihan

- Amati satu komponen setelah satu perubahan. Durasi/ambang observasi live **belum diverifikasi**; tetapkan dengan pemilik sebelum eksekusi.
- Hentikan bila health turun, gate gagal, digest mismatch, ledger berubah di luar event wajar, watchdog aktif, disk kritis, atau bukti versi target tidak ada.
- Jangan mulai komponen berikutnya sampai pemilik meninjau bukti dan mengizinkan lanjut.
- Rollback versi binary, image, web/API, Shared Library, runner, serta restore backup adalah **Draft/belum diverifikasi untuk live**. Pilih rencana yang sesuai komponen dan approval terpisah; jangan gunakan perintah massal untuk menghentikan/menghapus layanan atau data.
- Tidak ada perintah rollback satu baris di runbook ini. Jangan menimpa ledger sebagai pengganti rollback aplikasi. Untuk rollback melalui mekanisme release, baca [Runbook rollback](RUNBOOK-ROLLBACK.md) dan ikuti role/approval-nya.

## Bukti penutupan change

Change ditutup setelah owner menyimpan status awal/akhir, commit SHA, versi source/target, checksum/digest, ID build, hasil gate, waktu/pelaksana/approver, bukti backup dan integritas, hasil health/uji komponen, keputusan backout, dan risiko/tindak lanjut.

## Sumber repository

- `scripts/deploy-web.sh` — batasan dan langkah deploy dashboard.
- `scripts/backup-ledger.py` — dry-run, backup ledger, retensi, dan `--apply`.
- `web/README.md` dan `web/deploy/*.service` — layout web, probe, unit, dan port repo.
- `runner/setup-agent.sh`, `runner/install-agent-service.sh`, `runner/jenkins-agent.service` — dependensi runner dan agent.
- `vars/autorePipeline.groovy` — urutan gate Jenkins Shared Library.
- `docs/RUNBOOK-ROLLBACK.md`, `docs/RUNBOOK-WATCHDOG.md`, `docs/RUNBOOK-CREDENTIALS.md` — rollback release, watchdog, dan secret.
