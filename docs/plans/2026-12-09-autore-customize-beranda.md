# Tombol Customize beranda (on/off blok) — Implementation Plan

**Goal:** pengguna bisa memilih blok mana yang tampil di beranda lewat tombol
Customize (pensil) di header — pola Google Cloud Console: klik → mode atur →
sembunyikan/tampilkan blok → Selesai. Pilihan disimpan di browser, default
semua tampil.

**Bukan:** bukan drag-and-drop, bukan grid bebas, bukan simpan di server
(tidak ikut antar-device), bukan pengaturan per-kartu KPI.

## Kondisi nyata (bukan asumsi)

- Beranda = `app/page.tsx` (header polos + `<DashboardOverview />`).
- `PageTabHeader` sudah punya prop `action?: ReactNode` — tempat tombol Customize.
- Blok yang ada di `components/dashboard-overview.tsx`:
  1. KPI: `<section aria-label={t("beranda.statistik")}>` (5 kartu)
  2. `<OverviewAnalytics />` yang isinya tiga blok: `ActivePipelines`,
     Tren 7 Hari + Distribusi (satu grid `md:grid-cols-3`), `RecentRuns`.
  3. Kartu tabel "Aplikasi".
- `StatusBanner` (offline/stale) **bukan** blok: status sistem, selalu tampil.
- Pola simpan pilihan sudah ada: `components/appearance-menu.tsx` pakai
  `const KUNCI_...` + `localStorage.getItem/setItem`.
- `e2e/dashboard.spec.ts` mengukur geometri kartu KPI dan grafik → default
  semua tampil berarti spec itu tetap lulus.

## Perilaku yang diinginkan

- Tombol pensil di `action` header beranda, `aria-label` dari
  `t("beranda.aturTampilan")`.
- Klik → mode atur: tiap blok dapat bingkai putus-putus + tombol sembunyikan
  (ikon mata dicoret) di pojok kanan atasnya; tombol header berubah jadi
  "Selesai"; di bawah blok terakhir muncul kartu **Tambah blok** berisi daftar
  blok yang sedang disembunyikan (klik untuk menampilkan lagi) + tombol
  "Tampilkan semua".
- Blok yang disembunyikan **tidak dirender** (bukan `display:none`), jadi tidak
  menyisakan jarak.
- Keluar mode atur ("Selesai") menyimpan pilihan.
- Buka ulang halaman → pilihan tetap berlaku.

## Blok dan id-nya

| id | isi |
|---|---|
| `kpi` | section Statistik (5 kartu) |
| `pipeline` | Active Pipelines |
| `grafik` | Tren 7 Hari + Distribusi (tetap satu baris) |
| `kegiatan` | RecentRuns |
| `aplikasi` | kartu tabel Aplikasi |

Urutan tetap (tidak bisa digeser) — hanya tampil/sembunyi.

## Bentuk simpan

- Kunci: `autore:beranda-blok`.
- Isi: JSON array id yang **disembunyikan**, mis. `["pipeline"]`. Menyimpan yang
  disembunyikan (bukan yang tampil) supaya blok baru di masa depan otomatis
  tampil.
- Id tak dikenal / JSON rusak → diabaikan tanpa error (halaman tetap tampil
  semua).
- Penyimpanan di `useEffect` + state awal "semua tampil" supaya tidak ada
  perbedaan hydrate server/klien.

## Berkas

- Create: `web/apps/dashboard/src/components/tampilan-beranda.tsx`
  - `KUNCI_BLOK`, tipe `IdBlok`, `DAFTAR_BLOK: {id, kunci}[]`
  - hook `useTampilanBeranda(): { tersembunyi: Set<IdBlok>; mengatur: boolean; mulai(): void; selesai(): void; toggle(id): void; tampilkanSemua(): void }`
  - komponen `BlokBeranda({ id, judul, children })` — membungkus blok; saat
    `mengatur` menampilkan tombol sembunyikan.
  - komponen `PanelTambahBlok({ })` — daftar blok tersembunyi + "Tampilkan semua".
- Create: `web/apps/dashboard/src/components/tampilan-beranda.test.tsx`
- Modify: `web/apps/dashboard/src/components/dashboard-overview.tsx`
  - bungkus 5 blok dengan `BlokBeranda`; terima prop `{ tampilan }`.
- Modify: `web/apps/dashboard/src/app/page.tsx`
  - pakai hook, isi `action` PageTabHeader, teruskan `tampilan`.
- Modify: `web/apps/dashboard/src/lib/i18n.ts` — kunci baru di **kedua** kamus:
  `beranda.aturTampilan`, `beranda.selesaiAtur`, `beranda.tambahBlok`,
  `beranda.sembunyikan`, `beranda.blokKpi`, `beranda.blokPipeline`,
  `beranda.blokGrafik`, `beranda.blokKegiatan`, `beranda.blokAplikasi`,
  `beranda.tampilkanSemua`, `beranda.semuaBlokTampil`.
- Create: `web/apps/dashboard/e2e/beranda-tampilan.spec.ts`

## Tes

1. `tampilan-beranda.test.tsx`
   - tombol Customize mengganti header jadi "Selesai" dan memunculkan tombol
     sembunyikan di tiap blok.
   - sembunyikan `pipeline` → blok tidak dirender + `localStorage` =
     `["pipeline"]`.
   - panggil `tampilkanSemua()` → balik semua tampil + kunci dibersihkan.
   - `localStorage` berisi `["grafik","id-ngawur"]` saat mount → `grafik` tidak
     dirender, `id-ngawur` diabaikan, tidak ada error.
   - `localStorage` berisi `"{bukan json"` → semua blok tampil.
2. `e2e/beranda-tampilan.spec.ts`
   - default: 5 blok terlihat; klik Customize → sembunyikan Active Pipelines →
     blok hilang; muat ulang → tetap hilang; Tampilkan semua → kembali 5.
3. `e2e/dashboard.spec.ts` dan `npx vitest run` penuh harus tetap hijau.

## Verifikasi

- `cd web && npx vitest run` (semua unit) — hijau.
- `bash /usr/local/lib/autore-ci/ci-web-e2e.sh` — hijau.
- `bash scripts/deploy-web.sh`, lalu ukur di dashboard hidup: klik pensil,
  sembunyikan Active Pipelines, screenshot, muat ulang, buktikan masih
  tersembunyi, "Tampilkan semua", screenshot lagi.
- Tekan kunci localStorage sebelum/sesudah lewat `page.evaluate` supaya buktinya
  bukan cuma tampilan.

## Jebakan yang harus dihindari

- Jangan `display:none`: spec geometri mengukur elemen; blok tersembunyi harus
  benar-benar tidak ada di DOM.
- Jangan menaruh tombol Customize di topbar (keputusan tampilan: header beranda,
  topbar tetap bersih).
- Jangan menambah dependensi baru.
- Simpan daftar tersembunyi, bukan daftar tampil.

## Yang sengaja tidak dikerjakan

- Urutan blok (drag) — belum diminta; struktur hook menyediakan tempat kalau nanti.
- Sinkron antar-device (butuh endpoint + simpanan server).
- Pengaturan per-kartu KPI.
