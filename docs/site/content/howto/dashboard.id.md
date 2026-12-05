# Dashboard dan API

Dashboard adalah wajah web dari gate yang sama dengan CLI: aplikasi, kemajuan
pipeline, riwayat build, bukti rilis, dan SBOM. API di belakangnya yang dipanggil
halaman-halaman itu.

Ia layanan **internal**. Instance kantor mendengarkan di
`http://100.80.3.14:9120` dan hanya bisa dijangkau lewat Tailscale; API
mendengarkan di `127.0.0.1:9121` dan diproksikan dashboard, jadi Anda jarang
memanggilnya langsung.

## Masuk

Login memakai GitHub OAuth. Tidak ada kata sandi, tidak ada basis data user, tidak
ada akun terpisah: username GitHub adalah identitasnya.

Siapa yang boleh masuk diatur daftar izin `web/allowed-users.json`, memetakan
`login` ke peran (`dev` < `qa` < `admin`). `AUTORE_ALLOWED_USERS` di `web/.env`
menimpa berkas itu kalau diisi. Login GitHub yang sah tapi di luar daftar berakhir
di `/403`; yang tidak dikenal berakhir di `/login`.

Sesi berupa cookie bertanda tangan berlaku 8 jam. Mencabut seseorang berlaku
setelah layanan di-restart, jadi pasangkan pencabutan dengan `autore restart`.

## Untuk apa halaman-halamannya

| Halaman | Dipakai untuk |
|---|---|
| Applications | status tiap app, pipeline terakhir, aksi cepat |
| Runs | riwayat build 7 hari terakhir |
| Release evidence | ledger digest yang dipromosikan, persetujuan, deployment |
| SBOM | dependensi image hasil build |
| Pengaturan → Pengguna & Role | daftar izin dan peran, hanya admin |

## Tombol Sinkronkan

Tombol di topbar menarik ulang **apa pun yang sedang terbuka**: status sistem,
riwayat build, pipeline aktif, dan data halaman itu sendiri (mis. tabel Audit atau
daftar SBOM). Ikon berputar selama proses dan tombol dikunci supaya tidak diklik
dobel; hasilnya muncul sebagai notifikasi kecil berisi berhasil atau gagal.

Di sebelah tombol ada jam tarikan terakhir yang berhasil, mis. `Diperbarui 14:07`
(format 24 jam). Kalau angkanya sudah lama, tekan Sinkronkan — bukan menunggu.

Dashboard juga menyegarkan sendiri: tiap 5 detik saat ada pipeline berjalan, tiap
15 detik saat sepi, dan berhenti total ketika tab browser disembunyikan. Data yang
gagal ditarik tidak pernah menggantikan data lama di layar; layar tetap menampilkan
yang terakhir berhasil sambil memberi tahu kegagalannya.

## Peran

`dev` bisa build, scan, dan deploy ke staging. Promosi ke production butuh `qa`
atau `admin` — tombolnya terlihat untuk semua peran dan server yang menolak aksi
di luar peran, dengan pesan yang menyebut peran Anda. `403` berarti "sudah login,
tidak boleh"; `401` berarti "sesi hilang" dan mengantar ke `/login`.

## Menyunting daftar izin

Hanya `admin` yang melihat Pengaturan. Menyimpan menulis berkas JSON yang sama
secara atomik, menyisakan `allowed-users.json.bak-<timestamp>` di sebelahnya, dan
menolak simpanan berbasis revisi basi supaya dua admin tidak saling menimpa diam-diam.
Isi berkas wajib selalu menyisakan sedikitnya satu admin.

## API hanya-baca

`GET /healthz`, `/api/status`, `/api/runs` menjawab tanpa sesi, sedangkan rute aksi
(`POST /api/actions/deploy`, `/api/actions/scan`) menjawab `401` tanpa sesi. Daftar
rute lengkap, variabel lingkungan, dan perilaku 503 saat `AUTH_SECRET` kosong ada di
`web/README.md`.

## Menyalakan dan mematikan

`autore start`, `autore stop`, `autore restart`, `autore logs` menggerakkan dua
layanan systemd. Keduanya unit user, jadi jalankan sebagai user pemilik, bukan
lewat `sudo`.
