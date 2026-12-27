# Dashboard dan API

Dashboard adalah wajah web dari gate yang sama dengan CLI: aplikasi, kemajuan
pipeline, riwayat build, bukti rilis, dan SBOM. API di belakangnya yang dipanggil
halaman-halaman itu.

Ia layanan **internal**. Instance kantor mendengarkan di
`http://192.168.0.89:9120` dan dijangkau lewat LAN kantor; API mendengarkan di
`127.0.0.1:9121` dan diproksikan dashboard, jadi Anda jarang memanggilnya langsung.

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
| Rekap kerja | build per penulis commit, plus pull request terbuka per app: sedang dikerjakan apa dan di mana |
| Notifikasi | kejadian yang perlu perhatian: build gagal atau berjalan, perubahan versi, promosi; aktivitas rutin dikelompokkan per aplikasi dan jenis |
| SBOM | dependensi image hasil build |
| Pengaturan → Pengguna & Role | daftar izin dan peran, hanya admin; halaman yang sama juga memuat baris status infrastruktur (Jenkins, Nexus, SonarQube, agen Jenkins) yang hanya bisa dibaca, diambil dari polling status yang sudah berjalan sehingga tidak ada permintaan tambahan |

## Pull request terbuka di halaman Rekap kerja

Halaman Rekap kerja juga mendaftar pull request terbuka per app, supaya QA bisa
melihat apa yang sedang dikerjakan developer sebelum ada build. App-nya diketahui
dari URL repo yang sudah direkam ledger rilis, jadi tidak ada pemetaan kedua yang
harus dirawat. Datanya dari GitHub API, di-cache satu menit, dan butuh token baca di
`~/.config/autore/github.token` (mode `0600`), bukan di `web/.env` — pohon
repo dipindai cari secret sebelum tiap commit. `GITHUB_TOKEN` di environment
service menimpa berkas itu. Tanpa token blok itu
mengatakan belum terhubung; kalau GitHub tidak bisa dibaca, halaman mengatakannya
alih-alih menampilkan daftar kosong. Ini visibilitas saja: pull request tidak
pernah memicu build.

## Tombol Sinkronkan

Tombol di topbar menarik ulang **apa pun yang sedang terbuka**: status sistem,
riwayat build, pipeline aktif, dan data halaman itu sendiri (mis. tabel Audit atau
daftar SBOM). Ikon berputar selama proses dan tombol dikunci supaya tidak diklik
dobel; hasilnya muncul sebagai notifikasi kecil berisi berhasil atau gagal.

Notifikasi **gagal** tidak hilang sendiri: ia bertahan sampai Anda menutupnya
lewat tombol silang atau tombol Escape, supaya pesan panjang (mis. sebab push
ditolak GitHub beserta langkah perbaikannya) sempat dibaca utuh. Notifikasi
berhasil tetap hilang sendiri setelah 4 detik.

Dashboard juga menyegarkan sendiri: tiap 5 detik saat ada pipeline berjalan, tiap
15 detik saat sepi, dan berhenti total ketika tab browser disembunyikan. Data yang
gagal ditarik tidak pernah menggantikan data lama di layar; layar tetap menampilkan
yang terakhir berhasil sambil memberi tahu kegagalannya.

## Notifikasi

Lonceng di topbar (grup kanan, di kiri tombol Sinkronkan) membuka **Notifikasi**:
kotak masuk untuk kejadian yang perlu perhatianmu — build gagal atau sedang
berjalan, perubahan versi, dan promosi. Build dan deploy sukses yang rutin
dikelompokkan per aplikasi dan jenis; klik kelompoknya untuk membuka rinciannya.
Pencarian dan saringan lengkap tetap ada di **Catatan Audit**.

Badge menghitung kejadian perlu perhatian yang lebih baru dari kunjungan terakhir
Anda. Tanda baca disimpan di server per akun, bukan di peramban, jadi konsisten
di semua perangkat dan tidak hilang saat data situs dibersihkan.

Feed-nya disusun dari ledger dan audit log yang sudah ada — tanpa basis data baru
dan tanpa stage pipeline tambahan. API-nya menyimpan jawabannya selama 30 detik,
jadi lonceng dan halamannya boleh sering menyegarkan tanpa membebani Jenkins.

## Dokumen bukti rilis

Tiap baris rilis di **Pipeline → detail aplikasi** punya tombol **Bukti** yang membuka
`/bukti-rilis?app=...&release=...`: dokumen satu halaman untuk rilis itu, siap dicetak atau
disimpan sebagai PDF langsung dari peramban (Ctrl+P). Sidebar, topbar, dan bar bawah mobile
disembunyikan saat cetak, jadi yang tercetak hanya dokumennya.

Dokumennya memuat identitas rilis (aplikasi, versi, id rilis, status, lingkungan), commit
dan build (SHA, pesan, branch, nomor build, digest image, repositori), keputusan empat mata
(persetujuan, penolakan, promosi, rollback beserta pelaku dan waktunya), deployment (id,
hasil, health check, digest), dan seluruh timeline kejadian rilis itu.

Pelaku dibaca dari ledger lebih dulu; audit log hanya dipakai bila ledger meninggalkan
`actor` kosong, dicocokkan lewat aksi, lingkungan, dan jendela sepuluh menit. Bila keduanya
tidak merekam, dokumennya menulis "tidak tercatat" — tidak pernah menebak. Catatan di bawah
menandai timeline yang dipotong, rilis yang belum punya event deploy, dan keputusan tanpa
pelaku.

Halamannya read-only: tidak menyimpan berkas di server, tidak menulis baris audit, dan tanpa
cache — waktu cetaknya adalah saat Anda membukanya.

## Tampilan

Navigasinya mengikuti pola Google Cloud Console: item terpilih berupa pita selebar
panel yang menyentuh kedua tepi sidebar, bukan chip mengambang dengan margin, dan
membawa strip aksen 4 px di tepi kirinya. Warna teks saja tidak pernah menjadi
penanda halaman aktif.

| Bagian | Terang | Gelap |
|---|---|---|
| Latar panel dan topbar | `#F0F5FE` | `#282c32` |
| Baris terpilih dan hover | `#DBEDFC` | `#2A3F5E` |
| Teks dan ikon sidebar, termasuk baris aktif | `#2E406B` | `#DDE0E5` |
| Strip aksen di baris aktif | `#2E406B` | `#DDE0E5` |
| Kartu konten | `#FFFFFF` | `#353b43` |

Bar bawah di ponsel memakai palet yang sama, jadi satu halaman terlihat sama
sebelah mana pun navigasinya yang tampil. Kontrasnya diukur, bukan dikira: teks di
baris terpilih 8,5:1 pada mode terang dan 8,0:1 pada mode gelap, keduanya di atas
ambang WCAG AA 4,5:1 untuk teks normal.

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

## Autentikasi API

Setiap rute `/api/*` butuh cookie sesi dashboard, termasuk rute baca (`/api/status`,
`/api/runs`, `/api/active`, `/api/releases`, `/api/version`). Tanpa cookie, API
menjawab `401` berisi JSON, bukan data, jadi `curl` tidak bisa membaca riwayat build
atau status tanpa sesi. Satu-satunya endpoint yang menjawab tanpa sesi adalah
`GET /healthz`, dipakai pemeriksaan kesehatan.

`401` berarti sesi hilang: peramban diantar ke `/login` satu kali. Di `/login` dan
`/403` sendiri tidak ada data yang ditarik dan pengalihan tidak diulang, jadi sesi
kedaluwarsa tidak bisa mengurung tab dalam lingkaran muat-ulang.

Daftar rute lengkap, variabel lingkungan, dan perilaku 503 saat `AUTH_SECRET` kosong
ada di `web/README.md`.

## Menyalakan dan mematikan

`autore start`, `autore stop`, `autore restart`, `autore logs` menggerakkan dua
layanan systemd. Keduanya unit user, jadi jalankan sebagai user pemilik, bukan
lewat `sudo`.
