# Runbook — akses pengguna dan audit

Status: **Operasional** untuk alur yang diverifikasi di kode. Tidak melakukan uji pada layanan live.

## Kelola pengguna dan role

1. Login memakai akun GitHub yang benar. Pastikan login GitHub yang akan dikelola sudah diverifikasi dengan pemiliknya.
2. Buka **Pengaturan → Pengguna & Role**. Halaman ini tersedia untuk role `admin`; pembatasan juga ditegakkan API, bukan hanya dengan menyembunyikan menu.
3. Gunakan **Tambah** untuk menambahkan login GitHub lalu pilih role `dev`, `qa`, atau `admin`. Ubah role melalui pilihan pada baris pengguna; gunakan **Hapus** untuk menghapus akses Autore pengguna itu.
4. Sebelum menyimpan, pastikan sedikitnya satu pengguna tetap ber-role `admin`. Sistem menolak daftar tanpa admin terakhir dengan HTTP `400` dan pesan `Minimal satu admin harus tersisa`.
5. Tekan **Simpan**. Saat penyimpanan berkas berhasil, notifikasi menampilkan nama cadangan yang dibuat (`allowed-users.json.bak-*`). Simpan informasi perubahan bersama ID release/build dan waktu; jangan menaruh email pengguna pada laporan publik.
6. Bila ada perubahan bersamaan, penyimpanan menolak revisi basi dengan HTTP `409` dan pesan `Daftar berubah sejak dibuka`. Muat ulang daftar dengan **Muat ulang**, periksa ulang perubahan terbaru, lalu terapkan ulang hanya perubahan yang masih disetujui.

Jika `AUTORE_ALLOWED_USERS` mengatur daftar, halaman menampilkan banner read-only dan tidak dapat menyimpan. API menolak PUT dengan HTTP `409`; daftar harus dikelola pada konfigurasi environment unit API oleh admin infrastruktur, bukan dengan mengubah berkas dari dashboard.

Role dibaca ulang dari allowlist pada setiap request API. Pencabutan atau perubahan role berlaku mulai request API berikutnya; login ulang tidak diperlukan. Perubahan role Autore tidak menghapus data aplikasi dan tidak mencabut seluruh credential GitHub pengguna.

## Semua route `/api/*` butuh sesi

Setiap route `/api/*` memerlukan cookie sesi dashboard dengan role minimum `dev`, termasuk route baca `runs`, `active`, `releases`, `status`, dan `version`. Tanpa cookie, API menjawab HTTP `401` berisi JSON `{"ok": false, "status": 401, ...}`, jadi `curl` tanpa sesi tidak lagi bisa membaca riwayat build, pipeline aktif, daftar release, status, maupun versi. Satu-satunya endpoint tanpa sesi ialah `GET /healthz`, dipakai pemeriksa unit.

Bila dashboard tiba-tiba menampilkan halaman login saat sedang dipakai, sesi 8 jam-nya berakhir: login ulang lewat GitHub, bukan mengulang permintaan API.

## Tinjau audit

1. Buka halaman **Audit Log** dan filter aksi yang relevan, termasuk `settings-users` untuk perubahan Pengguna & Role.
2. Catat ID release/build dan waktu kejadian pada catatan operasional privat. Hindari menyalin email pengguna ke laporan publik.
3. Jika tampilan tidak memuat data, ingat bahwa API `GET /api/audit/log` memerlukan sesi dengan role minimum `dev` dan hanya mengembalikan 100 baris terbaru.

API menyimpan audit sebagai JSONL di `$XDG_STATE_HOME/autore/audit.log`; tanpa `XDG_STATE_HOME`, lokasi default ialah `~/.local/state/autore/audit.log`. `AUTORE_AUDIT_LOG` dapat mengganti lokasi. Berkas dibuat dengan mode `0600`, setiap entri ditambahkan sebagai satu baris, dan layanan juga mengirim ringkasan ke `journalctl --user -u autore-web-api`.

Entri memuat `ts`, `login`, `email`, `action`, `target`, dan `exit`. Audit bersifat best-effort: kegagalan menulis tidak membatalkan aksi, dan log bukan bukti yang tamper-proof. Perlakukan log serta email sebagai data sensitif; jangan kirim isinya ke kanal publik.
