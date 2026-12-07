# Runbook — backup dan restore ledger

> **Draft untuk pemulihan live.** Bukti restore hanya dari fixture terisolasi; restore ledger atau komponen live belum diverifikasi. Dapatkan persetujuan tertulis pemilik data dan admin infrastruktur sebelum tindakan pemulihan live.

## Cakupan yang terbukti

`scripts/backup-ledger.py` mengarsipkan seluruh segmen `release-state/*.jsonl` menjadi `release-state-YYYYMMDD.tar.gz` setelah memvalidasi setiap baris, dan tetap menyalin `release-state.json` bila berkas lama itu masih ada. Script tidak menulis ke ledger sumber. Script juga merotasi `image-retention.log`; ini **bukan** backup penuh atau disaster recovery.

Script tidak mencadangkan `environments.json`, Jenkins/Jenkins home, Nexus, database aplikasi, GitHub, host, Docker volume, atau konfigurasi/secret layanan. Backup berada di workspace yang sama; kehilangan workspace atau host dapat menghilangkan sumber dan salinannya.

## Lokasi dan retensi

- Default workspace: `~/autore-workspace`; override `AUTORE_WORKSPACE`.
- Default segmen: `<workspace>/release-state/*.jsonl`; override `AUTORE_SEGMEN_DIR`.
- Default ledger lama: `<workspace>/release-state.json`; override `AUTORE_LEDGER` (dilewati kalau tidak ada).
- Default salinan: `<workspace>/backup/release-state-YYYYMMDD.tar.gz` (segmen) dan `release-state-YYYYMMDD.json` (ledger lama); override `AUTORE_BACKUP_DIR`.
- Retensi backup default 30 hari (`AUTORE_BACKUP_DAYS`); script menghapus backup berpola tanggal yang lebih lama.
- Default log: `<workspace>/image-retention.log`; override `AUTORE_RETENTION_LOG`. Jika log melebihi 1 MiB, script mengompresnya ke gzip, mengosongkan log aktif, lalu memangkas log terkompresi yang lebih lama dari 90 hari (`AUTORE_LOG_KEEP_DAYS`).

Kode mendeskripsikan backup harian, tetapi timer/jadwal dan keberhasilan eksekusi pada host live **belum diverifikasi**. Nilai env live, lokasi aktual, izin akses, ACL, enkripsi, salinan off-host, dan pemantauan kegagalan juga **belum diverifikasi**. Jangan anggap default sebagai konfigurasi host aktif.

## Bukti latihan fixture

Dari root repo, jalankan:

```bash
python3 docs/site/scripts/test-restore-drill.py
```

Latihan membuat fixture ledger valid dan `environments.json` di `TemporaryDirectory`, lalu menjalankan `scripts/backup-ledger.py --apply` dengan `AUTORE_WORKSPACE`, `AUTORE_LEDGER`, `AUTORE_BACKUP_DIR`, dan `AUTORE_RETENTION_LOG` menunjuk ke direktori sementara. Kasus kedua menguji workspace yang hanya punya segmen: arsip `tar.gz` dibuat, diekstrak kembali ke target restore, dan isi tiap segmen dibandingkan dengan sumbernya. Tes memastikan hash sumber tidak berubah setelah backup; merusakkan ledger fixture; menyalin backup dengan `shutil.copy2` ke target restore sementara; lalu membandingkan SHA-256 dan mem-parse JSON hasil restore. Semua path berada di direktori sementara; workspace nyata tidak dibaca atau diubah.

SHA-256 pada latihan membuktikan kesamaan sumber fixture dan salinan. Script backup tidak membuat manifest checksum; checksum live yang tepercaya dan terverifikasi **belum tersedia**.

## Restore ledger live — Draft, jangan eksekusi dari halaman ini

Restore live belum diuji. Bagian ini hanya gerbang persiapan; jangan menyalin, menimpa, menghapus, atau mengganti nama ledger, backup, atau volume live berdasarkan runbook ini.

Sebelum prosedur live disetujui, pemilik data dan admin infrastruktur harus:

1. Memastikan host, workspace, ledger, direktori backup, dan sumber backup yang berlaku dari konfigurasi live; jangan menebak dari default.
2. Menetapkan insiden dan target pemulihan, lalu memastikan backup terpilih lengkap, berasal dari waktu yang sesuai, dapat dibaca, dan cocok dengan checksum tepercaya. Script tidak menyediakan checksum live.
3. Membuat dan memverifikasi salinan pengaman ledger live saat ini di lokasi terpisah sebelum perubahan apa pun.
4. Menyetujui rencana tertulis, pemilik tindakan, jendela pemeliharaan, dampak layanan, verifikasi setelah restore, dan rencana pembatalan.
5. Memastikan prosedur tidak menghapus ledger, backup, Docker volume, Jenkins home, atau data lain. Jika ada langkah yang memerlukan tindakan tersebut, berhenti dan minta persetujuan eksplisit serta rencana khusus.

Sampai semua gerbang diverifikasi, status restore ledger live tetap **Draft / belum diverifikasi**.

## Jenkins, Nexus, database aplikasi, dan host — belum diverifikasi

Runbook ini tidak membuktikan backup atau restore untuk Jenkins/Jenkins home, Nexus, database aplikasi, Docker volume, atau host. Jangan menyimpulkan komponen tersebut dapat dipulihkan dari latihan ledger. Pemilik tiap komponen dan admin infrastruktur harus menyediakan serta menguji prosedur dan backup khusus sebelum status berubah dari **Draft**.

## Akses dan integritas live belum diverifikasi

Script tidak mengatur atau memverifikasi pemilik file, mode akses, ACL, enkripsi, atau akses operator. Backup dibuat di direktori yang dikonfigurasi dengan aturan file system yang berlaku. Script tidak membuat manifest checksum. Verifikasi kontrol akses dan integritas live dari host sebelum restore yang disetujui; fixture tidak membuktikan keduanya. Jangan mengklaim akses backup live terbatas atau integritas backup live diverifikasi secara independen.

## Eskalasi bila backup tidak ada atau tidak sah

Hentikan pemulihan; jangan membuat ledger kosong, mengubah atau menghapus ledger, menghapus backup, maupun menghapus volume. Pertahankan bukti yang ada, catat host/path/waktu/error tanpa secret, lalu eskalasi ke pemilik data dan admin infrastruktur untuk mencari snapshot atau sumber pemulihan yang disetujui. Lanjut hanya setelah sumber, integritas, dampak, dan persetujuan tertulis dikonfirmasi.
