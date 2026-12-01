# Runbook — credential dan secret

> **Draft — belum diuji live; admin infrastruktur wajib meninjau sebelum eksekusi**
>
> Inventaris nama di bawah diverifikasi terhadap source repo. Dokumen ini tidak memuat nilai secret. Jangan menyalin nilai secret ke tiket, chat, terminal history, log, atau commit. Tidak ada credential yang diubah sebagai bagian penulisan dokumentasi ini.

## Verified name inventory

- Login GitHub OAuth dashboard: `GITHUB_ID` dan `GITHUB_SECRET`; alias kompatibel yang dibaca kode: `AUTH_GITHUB_ID` dan `AUTH_GITHUB_SECRET`.
- Secret sesi Auth.js: `AUTH_SECRET`, dengan fallback `NEXTAUTH_SECRET`.
- Token API GitHub untuk CLI: `AUTORE_GITHUB_TOKEN`, `GH_TOKEN`, atau `GITHUB_TOKEN`. CLI juga dapat membaca `~/.config/autore/github.token` atau token GitHub dari `~/.git-credentials`; CLI meminta mode `0600` untuk file token Autore di Unix, tetapi mengabaikan error saat mengatur permission, jadi perlindungan mode ini bersifat best-effort dan tidak dijamin.
- Kredensial koneksi Jenkins CLI disimpan di `~/.config/autore/jenkins.conf` dengan field `url`, `user`, dan `token`; CLI meminta mode `0600` di Unix, tetapi mengabaikan error saat mengatur permission, jadi perlindungan mode ini bersifat best-effort dan tidak dijamin. Opsi CLI `autore deploy --reconfigure` membuka konfigurasi ulang.
- Secret Jenkins Shared Library: credential ID `nexus-credentials` dipetakan ke `NEXUS_USER`/`NEXUS_PASS`; `sonarqube-token` ke `SONAR_TOKEN`; `telegram-bot-token` ke `TELEGRAM_BOT_TOKEN`. `TELEGRAM_CHAT_ID` juga digunakan pipeline untuk tujuan notifikasi.

Nama `JENKINS_USERNAME`, `JENKINS_TOKEN`, `NEXUS_USERNAME`, `NEXUS_PASSWORD`, dan `SONARQUBE_TOKEN` tidak ditemukan sebagai nama yang dipakai implementasi repo; jangan menganggapnya sebagai nama konfigurasi yang berlaku. Gunakan field atau nama yang benar-benar terdaftar di atas, lalu minta admin infrastruktur mengonfirmasi pemetaan pada secret store live sebelum perubahan.

## Prosedur rotasi — hanya setelah persetujuan admin infrastruktur

Runbook ini draft dan belum diuji live. Admin infrastruktur wajib mengidentifikasi pemilik, cakupan layanan, lokasi secret store, prosedur pemulihan, dan jendela perubahan sebelum eksekusi. Jangan menjalankan rotasi sebagai bagian dokumentasi ini.

1. Identifikasi credential yang akan dirotasi dan pemiliknya. Cocokkan nama dengan inventaris repo serta secret store aktif; jangan mencetak atau membagikan nilainya.
2. Buat credential pengganti pada issuer yang berwenang. Batasi aksesnya sesuai kebutuhan dan jangan menaruh nilainya di command-line arguments, source control, tiket, atau log.
3. Uji credential pengganti di lingkungan nonproduksi dengan aksi minimum yang diperlukan. Pastikan jalur dan pemiliknya sama dengan target perubahan.
4. Perbarui secret store asal yang benar—misalnya konfigurasi Auth.js, file konfigurasi CLI, atau Jenkins Credentials Store—setelah pemetaan live dikonfirmasi. Jangan membuat environment variable atau ID credential baru berdasarkan dugaan.
5. Restart hanya layanan yang terdampak dan hanya jika diperlukan agar konfigurasi baru dibaca. Admin infrastruktur memilih prosedur layanan sesuai deployment aktual; runbook ini tidak mengasumsikan perintah restart.
6. Verifikasi health layanan dan satu aksi Jenkins yang aman serta relevan. Simpan ID release/build dan waktu verifikasi; jangan masukkan nilai secret atau email pengguna ke laporan publik.
7. Setelah penggantian terverifikasi, cabut credential lama pada issuer atau secret store asal. Catat pemilik, waktu, cakupan, dan hasil tanpa mencatat nilai secret.

Jika salah satu tahap gagal, hentikan urutan, pulihkan memakai prosedur yang disetujui admin infrastruktur, dan catat dampak. Jangan mencabut credential lama sebelum pengganti terbukti berfungsi.
