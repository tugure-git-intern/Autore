# Arsitektur

Autore memisahkan UI operator, kebijakan rilis, operasi host, dan eksekusi CI. Dashboard bukan jalur khusus untuk mengakses Jenkins atau Docker: API dan CLI menegakkan alur kerja sebelum job dijalankan.

## Peta sistem

```text
Browser operator
        │
        ▼
Dashboard Next.js :9120 ── route /api/* same-origin tertentu ──┐
  Login GitHub                                                  │
                                                                ▼
                                                    API Hono :9121
                                                      127.0.0.1
                                                        │     │
                                      menjalankan `autore` │   └── event approval
                                                        ▼             ▼
                                                    CLI Rust   Workspace bersama
                                                               ~/autore-workspace
                                                               ├─ release-state.json
                                                               └─ environments.json
                                                        │
                                                        ▼
                                                     Jenkins
                                              Shared Library tepercaya
                                                 │       │       │
                                                 ▼       ▼       ▼
                                            SonarQube Nexus Docker runner/host
                                                             staging / production
```

Dashboard bind ke `0.0.0.0:9120` dengan sengaja: satu proses melayani LAN kantor dan tailnet, dan firewall/proxy host yang menentukan mana yang benar-benar bisa menjangkaunya. API hanya listen di `127.0.0.1:9121`. Dashboard meneruskan route `/api/*` yang didukung ke API; dashboard tidak memanggil Jenkins, Nexus, atau Docker secara langsung.

## Tanggung jawab komponen

| Komponen | Tanggung jawab |
|---|---|
| Dashboard Next.js (`web/apps/dashboard`) | UI login GitHub, halaman status dan rilis, aksi operator; meneruskan route API yang didukung melalui origin yang sama. |
| API Hono (`web/apps/api`) | Memverifikasi sesi dashboard, membaca role allowlist terkini, memvalidasi dan membatasi laju mutasi, menegakkan aturan rilis, menambahkan keputusan approval, dan menjalankan CLI. |
| CLI Rust (`cli/`) | Operasi host, state workspace, serta pendaftaran dan pemicuan job Jenkins. Kredensial Jenkins tetap di konfigurasi CLI. |
| `@autore/contracts` (`web/packages/contracts`) | Tipe API dan event rilis bersama serta validasi runtime yang dipakai API dan dashboard. |
| Jenkins Shared Library dan job rilis | Menjalankan gate keamanan/kualitas CI serta job promote/rollback terpisah di runner tepercaya. |
| Workspace bersama (`~/autore-workspace`) | State operasional berbasis berkas, termasuk ledger rilis, konfigurasi environment per aplikasi, dan penghitung watchdog. |
| Timer watchdog (`web/apps/api/scripts/watchdog.ts`, `deploy/systemd/autore-watchdog@.*`) | Mem-probe URL health production aktif tiap aplikasi setiap 60 detik dan memicu `<app>-rollback` setelah 3 kegagalan beruntun; dry-run kecuali `AUTORE_WATCHDOG_MODE=on`. |
| SonarQube, Nexus, Docker | Analisis kualitas, registry image, serta infrastruktur build dan deployment container. |

API adalah batas kebijakan untuk aksi dari dashboard. CLI adalah batas integrasi dengan host dan Jenkins. Jenkins menjalankan pipeline; skrip gate tepercaya berasal dari `/usr/local/lib/autore-ci/` di runner, bukan dari repo aplikasi.

## Alur build dan rilis

1. Developer menyambungkan atau men-deploy aplikasi. Autore mendaftarkan atau memicu job Jenkins.
2. Jenkins menjalankan gate berurutan di [Tahap pipeline](pipeline.md). Satu gate gagal akan menghentikan build; gate web dan E2E yang relevan hanya berjalan jika aplikasi punya frontend.
3. Jenkins membangun dan memindai image, membuat SBOM, mengirim image ke Nexus, memverifikasi digest remote, lalu men-deploy digest itu ke staging.
4. Setelah health staging tercatat, rilis menunggu keputusan QA. API menambahkan keputusan approve atau reject ke `release-state.json`; penolakan wajib punya alasan.
5. `admin` yang berbeda dari penyetuju mempromosikan rilis yang disetujui. API memastikan rilis masih merupakan build staging aktif, digest-nya cocok dengan staging, dan versinya berbeda dari versi yang aktif di production, lalu meminta CLI memicu job Jenkins promote terpisah. Jenkins memeriksa ulang approval dan men-deploy digest yang sama ke production; image tidak dibangun ulang.
6. Rollback memilih deployment sehat terbaru yang bukan deployment aktif di environment tujuan, lalu men-deploy digest tercatatnya lewat job Jenkins terpisah. Jalur yang sama berjalan otomatis: timer watchdog per aplikasi mem-probe production tiap menit dan meminta rollback tersebut setelah 3 kegagalan health beruntun. Baca runbook [promote](../runbooks/RUNBOOK-PROMOTE.id.md) dan [rollback](../runbooks/RUNBOOK-ROLLBACK.id.md).

## Role dan izin rilis

Urutan role: `dev` < `qa` < `admin`; role yang lebih tinggi mewarisi izin role di bawahnya.

| Kemampuan | `dev` | `qa` | `admin` |
|---|:---:|:---:|:---:|
| Menyambungkan, memindai, dan men-deploy aplikasi; melihat SBOM dan audit | Ya | Ya | Ya |
| Menyetujui atau menolak rilis staging | — | Ya | Ya |
| Rollback staging | — | Ya | Ya |
| Mempromosikan rilis yang disetujui ke production | — | — | Ya |
| Rollback production, mengelola pengguna/role, atau menghapus aplikasi | — | — | Ya |

API membaca role dari allowlist server pada setiap request, bukan dari data role di token browser. Kontrol di dashboard hanya kemudahan; pemeriksaan API yang berwenang. Kontrol khusus admin (Hapus, Promote ke production, Rollback production) disembunyikan dari role di bawah `admin`, supaya pengguna `dev` atau `qa` tidak diminta mengonfirmasi tindakan yang pasti ditolak API. Promote production juga menerapkan pemisahan tugas: pelaku harus berbeda dari penyetuju, dan job Jenkins memverifikasi approval lagi. Penolakan wajib menyertakan alasan.

## State dan batas keamanan

- Keputusan rilis dan hasil deployment memakai ledger berbasis berkas `release-state.json`. Restart dashboard atau API tidak menghapus state persisten tersebut.
- API hanya bind ke loopback; dashboard listen di semua interface supaya LAN kantor dan tailnet sama-sama bisa dipakai, dan kebijakan jaringan host yang menentukan mana yang benar-benar menjangkau.
- Respons API divalidasi dengan kontrak runtime bersama sebelum data diterima dashboard.
- Promote dan rollback production memakai digest image tercatat, bukan tag yang bisa berubah; promote menggunakan ulang image yang sudah terbukti di staging.
- Tombol yang disembunyikan bukan kontrol otorisasi. API menilai role dan state di server sebelum mengizinkan mutasi.
