# Peran & izin

Siapa boleh melakukan apa di Autore, dan bagaimana menghasilkan bukti tertulis
untuk audit. Pakai halaman ini saat audit, onboarding, atau review bertanya "siapa
yang boleh approve, siapa yang boleh promote, dan bolehkah satu orang melakukan
keduanya?".

## Tiga peran

Peran berasal dari berkas allowlist (`web/allowed-users.json` di host API) dan
berurutan:

| Peran | Boleh deploy ke staging | Boleh approve / reject rilis | Boleh promote ke production | Boleh mengubah pengguna, role, dan environment |
|---|---|---|---|---|
| `dev` | ya | tidak | tidak | tidak |
| `qa` | ya | ya | tidak | tidak |
| `admin` | ya | ya | ya | ya |

Urutannya `dev` < `qa` < `admin` dan setiap pemeriksaan berbunyi "minimal peran
ini" (`roleAtLeast`). Artinya peran mewarisi semua yang boleh dilakukan peran di
bawahnya. Allowlist dibaca **ulang setiap request**, jadi perubahan role berlaku
pada klik berikutnya — tidak ada salinan sesi yang harus kedaluwarsa.

## Rute dan peran minimalnya

| Rute | Peran minimal |
|---|---|
| `/api/runs`, `/api/active`, `/api/releases`, `/api/status`, `/api/version`, `/api/actions/*`, `/api/sbom/:app`, `/api/audit/log`, `/api/notifikasi`, `/api/peran`, `/api/peran.docx`, `/api/releases/:id/bukti` | `dev` |
| `/api/releases/:id/approve`, `/api/releases/:id/reject`, `/api/releases/:id/rollback` | `qa` |
| `/api/actions/remove`, `/api/settings/users`, `/api/settings/environments` | `admin` |

Semua kecuali `GET /` menuntut sesi: tanpa cookie `401`, akun yang login tapi
tidak ada di allowlist `403`.

## Celah yang diakui: admin mencakup qa

Karena `admin` berarti "minimal `qa`", satu akun `admin` bisa menyetujui rilis
**dan mempromosikannya ke production sendiri**. Pemisahan tugas di kantor ini
hari ini bertahan karena perannya dipegang orang yang berbeda — approver akun
`qa`, promotor akun `admin` — **bukan** karena sistem melarang satu admin
melakukan keduanya.

Karena itu dokumen peran menandai setiap akun yang bisa approve sekaligus promote
(`kuasa ganda`) dan menyatakan celahnya di bagian catatan, bukan menyiratkan
kontrol yang belum ada. Menjadikan "approver ≠ promoter" sebagai aturan keras
(token yang mencatat *siapa* menyetujui, diperiksa ulang saat promosi) adalah usul
kontrol untuk audit tahun depan, bukan sesuatu yang sudah ditegakkan.

## Menghasilkan dokumennya

1. Buka dashboard lalu masuk ke **Audit**.
2. Klik **Dokumen peran (cetak)**. Halaman `/peran` terbuka.
3. Pilih **Cetak** lalu simpan sebagai PDF dari browser, atau **Unduh Word** untuk
   mendapat berkas `.docx` asli (`GET /api/peran.docx`).

Keduanya berasal dari data yang sama, jadi berkas Word dan PDF cetak tidak bisa
berbeda isi. Berkas dibuat saat diminta — tidak ada yang disimpan di server dan
tidak ada baris audit baru yang ditulis oleh kunjungan ini.

## Isi dokumen

| Bagian | Isi |
|---|---|
| Akun & peran | Setiap akun allowlist dengan perannya, boleh approve, boleh promote, dan apakah memegang keduanya |
| Rekap keputusan | Jumlah `approve`, `reject`, `promote`, dan `rollback` di dalam jendela |
| Jejak keputusan | Satu baris per keputusan rilis: waktu (WIB), pelaku, aksi, aplikasi target, environment, exit code — termasuk keputusan yang gagal |
| Perubahan akun & peran | Baris dari aksi pengaturan pengguna/role (siapa mengubah role siapa) |
| Catatan | Temuan kuasa ganda, batas jendela, pemotongan baris, dan pengingat bahwa tabel menunjukkan peran hari ini sementara jejak menuliskan pelaku apa adanya seperti tercatat |

Jendela: **90 hari** terakhir catatan audit, dibaca paling banyak **500** baris
terbaru. Baris yang lebih tua dibuang, dan dokumen menyebutkannya daripada diam
diam menampilkan gambaran yang tidak lengkap. Aksi tanpa pelaku tertulis sebagai
"tidak tercatat", bukan dilekatkan ke nama orang.

## Yang bukan cakupan dokumen ini

Dokumen ini adalah pernyataan konfigurasi yang sedang berlaku dan jejak yang
tercatat — bukan bukti bahwa persetujuannya bermakna. Ia tidak bisa menunjukkan
niat, tidak mencakup aksi yang dijalankan langsung di UI Jenkins atau manual di
host, dan jejaknya bergantung pada catatan audit yang ada (ledger rilis tetap
menjadi bukti utama keputusan rilis; lihat [Bukti rilis](release-evidence.md)).
