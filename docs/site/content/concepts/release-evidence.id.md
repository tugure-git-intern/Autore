# Bukti rilis

Di mana setiap bukti rilis disimpan dan cara membacanya. Pakai halaman ini saat
review, insiden, atau audit meminta "tunjukkan buktinya" — kumpulkan dari sumber
di bawah, bukan dari ingatan atau tangkapan layar chat.

## Peta bukti

| Bukti | Sumber utama | Juga terlihat di |
|---|---|---|
| Hasil gate (semua gate pipeline, termasuk 5.5) | Konsol build Jenkins untuk job aplikasi | Status kartu rilis di dashboard |
| ID rilis `<app>:<commit>:<build>` | Segmen ledger rilis `release-state/YYYY-MM.jsonl` | Kartu rilis di dashboard hanya menampilkan commit SHA 7 karakter dan nomor build — baca ID lengkap dari ledger |
| Digest image (`sha256:…`) | Field `digest` pada event ledger rilis | Kartu rilis di dashboard, registry Nexus |
| Persetujuan (`approved`) beserta login penyetuju | Event `approved` di ledger rilis (`actor`, `ts`) | Kartu rilis di dashboard (`disetujui {nama}`) |
| Penolakan (`rejected`) beserta alasan | Event `rejected` di ledger rilis (`error` = alasan) | Kartu rilis di dashboard (`Alasan penolakan: {alasan}`) |
| Hasil deployment per environment | Event `deploy_result` di ledger rilis (`outcome`, `health`, `deployment_id`) | Papan environment di dashboard |
| Rollback | Event `deploy_result` di ledger (`outcome` = `rolled_back`, `rollback_failed`, atau `failed_no_active`; beserta `health`/`error`) | Konsol Jenkins `<app>-rollback` |
| Aksi CLI dari dashboard (deploy, scan, quick-start, connect, remove), keputusan rilis (approve, reject, promote, rollback), dan perubahan pengguna/role | Halaman **Catatan Audit** di dashboard | Catatan audit API |
| Kegagalan build | Event `build_failed` di ledger rilis | Konsol Jenkins |

Keputusan rilis (approve, reject, promote, rollback) **tidak** dicatat di Catatan
Audit: semuanya berada di ledger rilis sebagai event `approved`, `rejected`, dan
`deploy_result`. Catatan Audit merekam aksi CLI dashboard dan perubahan pengguna/role.

Catatan Audit adalah file JSONL lokal yang bisa ditulis oleh host API dan bersifat
best-effort: kegagalan penulisan dicatat di log tetapi tidak membatalkan aksi.
Catatan ini melengkapi ledger rilis, bukan bukti independen yang tahan lama.

## Ledger rilis

Ledger ada di workspace Autore dan **hanya ditambah**. Riwayatnya dipisah per
bulan (`~/autore-workspace/release-state/YYYY-MM.jsonl` secara default), satu
event JSON per baris:

- fakta baru ditambahkan sebagai satu baris ke segmen bulan berjalan, dan ID
  event yang berulang hanya ditulis sekali (idempoten); segmen tidak pernah
  ditulis ulang, jadi biaya menulis tetap sama setelah tiga tahun;
- **tidak ada yang memangkas ledger secara otomatis.** Menghapus event lama
  adalah tindakan manual yang harus dikonfirmasi:
  `autore ledger bersihkan --sebelum YYYY-MM-DD` menyalin dulu event terkait ke
  `<workspace>/arsip/`, baru menulis ulang segmen, dan menolak jalan kalau Anda
  tidak mengetik `hapus`;
- satu baris rusak hanya menghilangkan baris itu; sisa segmen tetap terbaca;
- ledger lama satu berkas `release-state.json` tetap dibaca selama ada, lalu
  diarsipkan sebagai `release-state.json.lama`; penulisan baru tidak menyentuhnya.

Perintah harian: `autore ledger periksa` (jumlah event, segmen, baris rusak,
rentang tanggal), `autore ledger riwayat --app <nama>`, `autore ledger cari
--login <nama>` (siapa yang menyetujui atau menolak), dan `autore ledger ekspor`
kalau alat lain butuh satu dokumen JSON.

Jenis event tepatnya: `requested`, `build_started`, `digest_verified`,
`deploy_result`, `build_failed`, `approved`, `rejected`. Tidak ada jenis event
`rollback` terpisah: rollback adalah `deploy_result` dengan `outcome` bernilai
`rolled_back`, `rollback_failed`, atau `failed_no_active`.

ID rilis berbentuk `<app>:<commit>:<build>`. Kombinasi ini mengikat event ledger,
build Jenkins, dan kartu dashboard; selalu kutip ketiganya saat meminta bantuan
atau melaporkan temuan.

## Apa yang bukan sifat ledger

Ledger adalah catatan operasional, **bukan penyimpanan tahan modifikasi**. Admin
host (atau siapa pun dengan akses tulis ke workspace) dapat mengubah atau
menghapus file ini, dan journal lokal dapat diubah dengan cara yang sama.
Jangan menganggap append-only berarti tidak bisa diubah:

- jangan mengedit ledger tanpa backup — satu event rusak membuat API rilis gagal
  membaca seluruh riwayat;
- perlakukan ledger sebagai satu dari beberapa sumber: silangkan dengan konsol
  Jenkins, digest registry, dan Catatan Audit sebelum menyimpulkan sesuatu terjadi
  atau tidak;
- untuk bukti yang harus bertahan dari kehilangan host atau sengketa, simpan
  hasil ekstraksinya (ID, digest, timestamp, output konsol) di catatan insiden
  atau review tim.

## Membacanya saat review

Urutan pemeriksaan bukti untuk satu rilis:

1. Buka kartu rilis di dashboard: catat commit SHA pendek, nomor build, pembuat,
   penyetuju, dan digest, lalu baca ID rilis lengkap dari ledger.
2. Di Jenkins, buka build yang cocok dan pastikan setiap gate wajib berjalan dan
   lulus — kartu hijau saja bukan bukti scanner berjalan.
3. Pastikan digest pada kartu sama dengan image deployment staging aktif (bukti
   gate 9/10), bukan tag.
4. Untuk persetujuan dan penolakan, baca event `approved`/`rejected`: `actor`
   adalah pengambil keputusan, `ts` waktunya, dan field `error` pada penolakan
   memuat alasan wajibnya.
5. Untuk perubahan production, gunakan event `deploy_result` untuk environment
   `production` dan konsol job promosi; untuk rollback, event `deploy_result`
   dengan `outcome` `rolled_back` dan konsol `<app>-rollback`.

Prosedur untuk bertindak atas rilis (setujui → promosikan, atau rollback) ada di
[Runbook Promote](../runbooks/RUNBOOK-PROMOTE.md) dan
[Runbook Rollback](../runbooks/RUNBOOK-ROLLBACK.md). Alur harian yang
menghasilkan bukti ini ada di [Alur kerja harian](../howto/daily-workflow.md).


Event dari pipeline juga bisa membawa bidang `versi` opsional: versi aplikasi yang dibaca di
stage 1b. Event lama tidak memilikinya, jadi "versi belum tercatat" tidak sama dengan "versi
berubah" — jangan membaca bidang yang tidak ada sebagai perubahan.
