# Bukti rilis

Di mana setiap bukti rilis disimpan dan cara membacanya. Pakai halaman ini saat
review, insiden, atau audit meminta "tunjukkan buktinya" — kumpulkan dari sumber
di bawah, bukan dari ingatan atau tangkapan layar chat.

## Peta bukti

| Bukti | Sumber utama | Juga terlihat di |
|---|---|---|
| Hasil gate (10 gate pipeline) | Konsol build Jenkins untuk job aplikasi | Status kartu rilis di dashboard |
| ID rilis `<app>:<commit>:<build>` | Ledger rilis `release-state.json` | Kartu rilis di dashboard |
| Digest image (`sha256:…`) | Field `digest` pada event ledger rilis | Kartu rilis di dashboard, registry Nexus |
| Persetujuan (`approved`) beserta login penyetuju | Event `approved` di ledger rilis (`actor`, `ts`) | Kartu rilis di dashboard ("disetujui …") |
| Penolakan (`rejected`) beserta alasan | Event `rejected` di ledger rilis (`error` = alasan) | Kartu rilis di dashboard ("Alasan penolakan") |
| Hasil deployment per environment | Event `deploy_result` di ledger rilis (`outcome`, `health`, `deployment_id`) | Papan environment di dashboard |
| Rollback | Event `rollback` di ledger rilis (`outcome`, `health`) | Konsol Jenkins `<app>-rollback` |
| Aksi dashboard dan API | Halaman **Audit Log** di dashboard | Catatan audit API |
| Kegagalan build | Event `build_failed` di ledger rilis | Konsol Jenkins |

## Ledger rilis

`release-state.json` ada di workspace Autore
(default `~/autore-workspace/release-state.json`). Isinya **riwayat event yang
hanya ditambah** dalam satu dokumen JSON (`version: 1`, `events: [...]`):

- fakta baru ditambahkan sebagai event; CLI dan API tidak menulis ulang riwayat
  di tempat, dan ID event yang berulang hanya ditulis sekali (idempoten);
- penulisan bersifat atomik (file sementara + rename) sehingga pembaca tidak
  pernah melihat ledger setengah tertulis;
- riwayat **dibatasi 500 event** — event tertua dibuang, jadi ledger bukan arsip
  jangka panjang. Salin ID rilis/build, digest, dan timestamp yang Anda butuhkan
  ke catatan review atau insiden selagi masih ada.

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
  Jenkins, digest registry, dan Audit Log sebelum menyimpulkan sesuatu terjadi
  atau tidak;
- untuk bukti yang harus bertahan dari kehilangan host atau sengketa, simpan
  hasil ekstraksinya (ID, digest, timestamp, output konsol) di catatan insiden
  atau review tim.

## Membacanya saat review

Urutan pemeriksaan bukti untuk satu rilis:

1. Buka kartu rilis di dashboard: catat ID rilis, pembuat, penyetuju, dan digest.
2. Di Jenkins, buka build yang cocok dan pastikan setiap gate wajib berjalan dan
   lulus — kartu hijau saja bukan bukti scanner berjalan.
3. Pastikan digest pada kartu sama dengan image deployment staging aktif (bukti
   gate 9/10), bukan tag.
4. Untuk persetujuan dan penolakan, baca event `approved`/`rejected`: `actor`
   adalah pengambil keputusan, `ts` waktunya, dan field `error` pada penolakan
   memuat alasan wajibnya.
5. Untuk perubahan production, gunakan event `deploy_result` untuk environment
   `production` dan konsol job promosi; untuk rollback, event `rollback` dan
   konsol `<app>-rollback`.

Prosedur untuk bertindak atas rilis (setujui → promosikan, atau rollback) ada di
[Runbook Promote](../runbooks/RUNBOOK-PROMOTE.md) dan
[Runbook Rollback](../runbooks/RUNBOOK-ROLLBACK.md). Alur harian yang
menghasilkan bukti ini ada di [Alur kerja harian](../howto/daily-workflow.md).
