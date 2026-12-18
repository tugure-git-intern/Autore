# Alur kerja harian

Jalur normal dari "saya punya akses" sampai "perubahan saya terverifikasi di
staging dan siap untuk keputusan rilis". Ikuti langkahnya berurutan; berhenti di
hasil merah pertama, jangan memaksa lanjut.

Halaman ini untuk pekerjaan harian developer dan QA. Prosedur insiden dan rilis
ada di runbook dan hanya ditautkan, bukan disalin, di bawah.

## 1. Dapatkan akses lewat admin

Minta ke admin:

- akses ke organisasi GitHub kantor dan repositori tempat Anda bekerja;
- credential kantor (Jenkins dan layanan terkait) lewat kanal yang ditentukan
  admin Anda;
- role dashboard sesuai pekerjaan Anda: `dev`, `qa`, atau `admin`.

Jangan meminta atau menempel credential di kanal chat publik. Kalau credential
bocor, anggap sudah terekspos dan eskalasikan ke admin infrastruktur — bukan
cukup menghapus pesan lalu lanjut bekerja.

## 2. Periksa mesin dan siapkan aplikasi

```bash
autore doctor
```

**Sebelum `autore deploy`:** periksa `git status --short` dan `git diff`; jalankan hanya setelah meninjau semua perubahan dan memastikan `git diff` bersih. Perintah ini dapat men-stage dan commit file project, push `main` (mencoba force-push jika push biasa gagal), lalu memicu Jenkins. Jangan gunakan untuk diagnosa atau rotasi credential; ikuti runbook credential.

Perbaiki semua yang merah sebelum lanjut. Lalu siapkan aplikasi sesuai kondisi:

- **Aplikasi baru** — lihat [Mulai Cepat](../get-started.md):
  `autore quick-start --app-name <app> --stack <stack>`. Perintah ini mendaftarkan
  job Jenkins tetapi tidak membangun apa pun: build pertama jalan setelah push
  berikutnya.
- **Repositori yang sudah ada** — lihat
  [Menyambungkan repo yang ada](connect.md):
  `autore connect --repo <owner>/<repo>`

Periksa `autore <command> --help` atau [Referensi CLI](../reference/cli.md)
sebelum memakai flag yang belum pernah Anda gunakan.

## 3. Pahami kedua environment

| Environment | Fungsinya |
|---|---|
| staging | Pemeriksaan: pipeline membuktikan image sehat di sini sebelum boleh dipromosikan. |
| production | Dipakai pengguna: perubahan di sini berdampak ke pengguna, jadi promosi adalah langkah terpisah yang disetujui. |

Aplikasi wajib menjawab `GET /health` dengan `{"status":"ok"}` pada port
internalnya. Gate deploy gagal tanpa itu — lihat
[Health check](../concepts/health.md).

## 4. Jalankan pemeriksaan lokal yang relevan dulu

Jalankan pemeriksaan yang sesuai perubahan Anda sebelum memicu deploy, misalnya:

```bash
autore scan
```

`autore scan --no-docker` hanya alat bantu pre-commit lokal. Sifatnya
**non-authoritative** dan tidak pernah bisa jadi bukti gate CI: pipeline
menjalankan scannernya sendiri dan gagal bila scanner tidak bisa berjalan.
Scan lokal yang hijau tidak menggantikan gate pipeline mana pun — lihat
[Tahap pipeline](../concepts/pipeline.md).

## 5. Picu deploy dan pantau gatenya

```bash
autore deploy --path <dir>
```

Tinjau peringatan preflight di langkah 2 lebih dulu: perintah ini dapat men-stage
dan commit file project, push `main` (dengan retry force-push), lalu memicu Jenkins.

`deploy` mendaftarkan proyek di Jenkins dan **langsung memicu build**. Memicu
bukan berarti selesai deploy:

- respons HTTP `202` (dari dashboard atau API) berarti job Jenkins sudah
  **dipicu/masuk antrean**, bukan berarti deployment selesai atau sehat;
- job baru selesai ketika build Jenkins selesai dan gate staging hijau,
  termasuk deploy by digest yang diverifikasi health-nya.

Pantau run-nya, jangan menganggap hasilnya:

```bash
autore status    # aplikasi terdaftar dan pipeline terakhir
autore runs      # riwayat build
```

Kalau ada gate merah, baca stage yang gagal di Jenkins dan perbaiki penyebabnya.
Jangan memicu ulang berkali-kali untuk "melihat apakah lolos".

## Bekerja di branch

`main` adalah branch yang dipantau pipeline. Dengan kunci `penuh`, push langsung
ke sana ditolak GitHub: perubahan harus masuk lewat pull request dengan jumlah
review minimal yang diwajibkan (`autore kunci-repo` mengaturnya per repo; flagnya
ada di [Sambungkan repo yang sudah ada](connect.id.md)). Kebiasaannya satu tugas
satu branch — push branch, buka pull request, ambil review, merge ke `main`. Job
Jenkins memantau branch itu tiap menit, jadi merge-nya sendiri yang memulai
build; tidak perlu memicu manual. Kenaikan versi tetap masuk staging dulu —
production adalah promosi terpisah yang harus disetujui.

Untuk melihat persis apa yang berubah, buka build-nya di Jenkins dari halaman
aplikasi di dashboard ("Buka log build #n") lalu baca tab **Changes**: setiap
commit beserta berkasnya. Commit, branch, dan nomor build yang sama tercatat di
halaman bukti rilis untuk jejak audit.

## 6. Serahkan ke QA dan runbook rilis

Dengan staging hijau, rilis menunggu keputusan QA. Alur harian berhenti di sini;
langkah berikutnya punya prosedurnya sendiri:

- **Keputusan rilis dan promosi** — ikuti
  [Runbook Promote](../runbooks/RUNBOOK-PROMOTE.md).
- **Kegagalan staging atau production** — ikuti
  [Runbook Rollback](../runbooks/RUNBOOK-ROLLBACK.md). Jangan mengimprovisasi
  restart atau menyalin langkah rollback ke rutinitas harian.
- **Apa yang dicatat sebagai bukti** — lihat
  [Bukti rilis](../concepts/release-evidence.md).

## QA: keputusan rilis

QA meninjau rilis selama berstatus `menunggu_persetujuan`. Sebelum memutuskan,
periksa:

1. hasil gate di Jenkins — setiap gate wajib benar-benar berjalan dan lulus;
2. health staging — deployment staging yang aktif sehat;
3. digest image pada kartu rilis cocok dengan deployment staging yang
   terverifikasi;
4. riwayat rilis — siapa pembuatnya, penolakan sebelumnya, dan apakah build
   lebih baru sudah menggantikannya di staging.

Lalu gunakan kontrol keputusan pada kartu rilis di dashboard:

- **Setujui** — mencatat event `approved` dengan login Anda di ledger rilis.
  Setujui hanya bila semua pemeriksaan di atas terpenuhi. Anda tidak bisa
  menyetujui rilis yang Anda buat sendiri.
- **Tolak** — wajib diisi alasan. Tulis alasan yang dapat ditindaklanjuti (apa
  yang gagal dan apa yang harus diubah); alasan disimpan pada event `rejected`
  di ledger dan ditampilkan di kartu rilis. Rilis yang ditolak butuh revisi
  developer dan build baru, bukan klik Setujui kedua.

Pahami role berdasarkan implementasi API:

| Aksi | Role minimum | Catatan |
|---|---|---|
| Setujui / Tolak | `qa` | |
| Promosikan ke production | `admin` | |
| Rollback staging (UI atau API) | `qa` | Rilis harus memegang deployment aktif staging; status harus mengizinkan rollback; wajib ada deployment sehat sebelumnya. |
| Rollback production melalui API | `admin` | Wajib ada release aktif dan deployment sehat sebelumnya. |

Tombol **Rollback Production** disembunyikan untuk semua role di bawah `admin`, dan API juga menolaknya dengan HTTP `403`. Tombol **Rollback Staging** ditampilkan untuk `qa` ke atas pada kartu rilis yang sedang memegang deployment aktif staging. Jangan gunakan tombol production untuk pengujian; rollback staging diuji lewat tombol staging atau API hanya dengan persetujuan admin dan aplikasi uji nonproduction terisolasi yang disetujui.

API juga menegakkan aturan dua orang: akun yang menyetujui rilis tidak dapat
memicu promosinya — permintaan ditolak dengan `403`. Admin lain harus menjalankan
langkah promosi, sehingga dua orang sudah meninjau rilis sebelum production
berubah. API juga menolak promosi dengan `409` bila versi rilis sama dengan versi
yang sedang aktif di production: angka yang sama berarti tidak ada yang berubah
bagi pengguna, jadi naikkan versinya dulu. Aplikasi tanpa berkas versi, dan
production yang belum pernah menerima rilis berversi, tidak dihalangi gerbang
ini. Ikuti [Runbook Promote](../runbooks/RUNBOOK-PROMOTE.md) untuk prosedur
sebenarnya dan prasyaratnya; halaman ini tidak menggantikannya.
