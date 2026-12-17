"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { ApiStatusResponse } from "@/lib/contracts";
import { fetchVersiCli } from "@/lib/versi-client";
import { useCurrentUser, useStatus } from "./app-shell";
import type { KunciTerjemah } from "@/lib/i18n";
import { useBahasa } from "./bahasa-provider";
import { isActiveHref, navItemsUntuk } from "./nav-items";
import { useBelumDibaca } from "./belum-dibaca";
import { useJumlahAntrean } from "./jumlah-antrean";

/**
 * `NEXT_PUBLIC_APP_VERSION` disuntik `next.config.ts` dari `cli/Cargo.toml`
 * saat build, jadi versi UI selalu ikut versi CLI tanpa edit manual. Fallback
 * sengaja bukan nomor versi: angka yang ditulis di sini akan basi tiap rilis
 * dan membuat UI mengaku versi lama padahal build-nya baru.
 */
export function versiAutore(): string {
  return process.env.NEXT_PUBLIC_APP_VERSION || "v0.0.0-dev";
}

export type SumberVersi = "api" | "build" | "memuat";

/**
 * Angka versi di footer: tanya API dulu (versi biner yang sedang terpasang),
 * jatuh ke angka build kalau API tak menjawab. `autore update` tidak menyentuh
 * dashboard, jadi angka build bisa basi — karena itu sumbernya ikut dibawa dan
 * UI menandainya, bukan menampilkan angka lama seolah-olah versi sekarang.
 */
export function useVersiCli(): { versi: string; sumber: SumberVersi } {
  const [hasil, setHasil] = useState<{ versi: string; sumber: SumberVersi }>({
    versi: versiAutore(),
    sumber: "memuat",
  });

  useEffect(() => {
    const ctrl = new AbortController();
    let hidup = true;
    fetchVersiCli(ctrl.signal)
      .then((jawaban) => {
        if (hidup) setHasil({ versi: jawaban.data.cli, sumber: "api" });
      })
      .catch(() => {
        if (hidup) setHasil({ versi: versiAutore(), sumber: "build" });
      });
    return () => {
      hidup = false;
      ctrl.abort();
    };
  }, []);

  return hasil;
}

export type ToneServer = "green" | "amber" | "red" | "neutral";

export type IndikatorServer = { tone: ToneServer; label: KunciTerjemah; pulse: boolean };

/**
 * Satu-satunya penentu status koneksi di UI. `failed` (API tak menjawab) =
 * merah "Server Offline"; `stale` saja (API menjawab snapshot lama) = kuning
 * "Data Lama" — data layak dilihat tapi belum terbaru.
 */
export function indikatorServer({
  state,
  failed,
  loading,
}: {
  state: ApiStatusResponse | null;
  failed: boolean;
  loading: boolean;
}): IndikatorServer {
  if (failed) return { tone: "red", label: "shell.serverOffline", pulse: false };
  if (state?.stale) return { tone: "amber", label: "shell.dataLama", pulse: false };
  if (state) return { tone: "green", label: "shell.serverOnline", pulse: true };
  return loading
    ? { tone: "neutral", label: "shell.memuatStatus", pulse: true }
    : { tone: "neutral", label: "shell.statusBelum", pulse: false };
}

const KELAS_TITIK: Record<ToneServer, string> = {
  green: "bg-green-500",
  amber: "bg-amber-500",
  red: "bg-red-500",
  neutral: "bg-gray-400",
};

export function Sidebar({ terbuka }: { terbuka: boolean }) {
  const pathname = usePathname() ?? "/";
  const { state, failed, loading } = useStatus();
  // Role datang dari context (diisi `layout.tsx`), bukan dari prop: Sidebar
  // hidup di dalam AppShell yang sudah memegang user.
  const { role, login } = useCurrentUser();
  const { t, tf } = useBahasa();
  const { versi, sumber } = useVersiCli();
  const menu = navItemsUntuk(role);
  // Angka notifikasi tinggal di sini, bukan di lonceng topbar: satu penanda untuk
  // satu angka, dan ia menempel pada menu yang membukanya.
  const belumDibaca = useBelumDibaca(60_000, pathname, login);
  // Berapa rilis menunggu persetujuan: hanya dipanggil untuk qa ke atas, sama
  // seperti menu yang dibadaninya. Ditaruh di menu (bukan topbar) supaya satu
  // angka hanya punya satu penanda. Tanpa pemicu pindah halaman — angkanya cuma
  // berubah saat build baru naik ke staging, dan tiap permintaan tambahan per
  // halaman memakan kuota baca bersama yang cuma 30/menit.
  const jumlahAntrean = useJumlahAntrean(role, 60_000);
  const { tone, label, pulse } = indikatorServer({ state, failed, loading });

  return (
    /* Menempel tepi viewport (left-0 top-0 bottom-0) tanpa sudut membulat: panel
       sidebar dan sorotan menunya menyentuh tepi jendela, jadi tidak ada celah
       yang terbaca sebagai spasi. Ditutup = keluar layar penuh (-translate-x-full),
       bukan display:none, supaya geseran 300ms terlihat. `inert` menahan Tab masuk
       ke tautan yang tak terlihat. Di bawah lg sidebar memang `hidden` (navigasi
       pindah ke bar bawah), jadi tidak pernah menumpuk konten sebagai overlay. */
    <aside
      id="sidebar-utama"
      inert={terbuka ? undefined : true}
      className={`fixed left-0 top-0 bottom-0 z-20 hidden w-[250px] shrink-0 flex-col bg-[#F0F5FE] transition-transform duration-300 ease-in-out motion-reduce:transition-none dark:bg-[#282c32] lg:flex print:hidden ${
        terbuka ? "translate-x-0" : "-translate-x-full"
      }`}
    >
      {/* Blok logo setinggi topbar (64px). Bingkainya memakai chrome yang sama
          dengan latar utama dan tampil tanpa border maupun bayangan: tidak ada
          gradasi tepi yang terbaca sebagai sekat vertikal. Jarak 12px dari tepi
          layar tetap dipertahankan lewat posisi `fixed`.
          Dua sisi: kiri = lockup + nama + workspace (vertikal), kanan = tagline
          produk. px-6 dipertahankan supaya logo tetap lurus dengan ikon menu. */}
      <div
        data-testid="sidebar-brand"
        className="flex h-16 shrink-0 items-center gap-3 px-6"
      >
        {/* Lockup asli Tugu Reasuransi (ikon + wordmark), latar transparan.
            h-10 + object-contain: utuh tanpa dipotong, dan tidak digencet flex. */}
        <img
          src="/tugure-logo-asli.png"
          alt="Tugu Reasuransi"
          width={790}
          height={601}
          className="h-10 w-auto shrink-0 object-contain"
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold tracking-tight text-ink dark:text-[#DDE0E5]">Autore</p>
          <p className="text-xs leading-tight text-muted dark:text-[#c9d1d9]">{t("nav.ruangKerja")}</p>
        </div>
      </div>
      <nav aria-label={t("nav.navigasiUtama")} className="flex flex-1 flex-col gap-0.5 px-3 py-4">
        {menu.map(({ href, kunci, icon: Icon }) => {
          const active = isActiveHref(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              /* Sorotan berbentuk kapsul membulat (8px) yang berhenti 12px dari
                 tepi panel, seperti menu portal Azure: bukan bidang mentok tepi.
                 nav px-3 + baris px-3 = 24px, jadi ikon tetap sejajar dengan
                 blok logo (px-6) dan dengan baris lain.
                 Strip aksen kiri dipertahankan, tapi digambar dengan inset
                 box-shadow alih-alih border: tidak memakan lebar isi, jadi ikon
                 tidak bergeser 3px, dan garisnya otomatis ikut melengkung
                 mengikuti sudut kapsul. */
              className={`flex h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors ${
                active
                  ? "bg-[#DBEDFC] font-medium text-[#2E406B] shadow-[inset_3px_0_0_0_#2E406B] dark:bg-[#2A3F5E] dark:text-[#DDE0E5] dark:shadow-[inset_3px_0_0_0_#DDE0E5]"
                  : "text-[#2E406B] hover:bg-[#DBEDFC] hover:text-[#3C4657] dark:text-[#DDE0E5] dark:hover:bg-[#2A3F5E] dark:hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{t(kunci)}</span>
              {href === "/notifikasi" && belumDibaca > 0 ? (
                <span
                  data-testid="lencana-notifikasi"
                  aria-label={t("notif.belumDibaca").replace("{n}", String(belumDibaca))}
                  className="inline-flex min-w-[20px] shrink-0 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-semibold leading-4 text-white"
                >
                  {belumDibaca > 99 ? "99+" : belumDibaca}
                </span>
              ) : null}
              {href === "/antrean" && jumlahAntrean > 0 ? (
                <span
                  data-testid="lencana-antrean"
                  aria-label={
                    jumlahAntrean === 1
                      ? t("antrean.menungguSatu")
                      : tf("antrean.menunggu", { n: String(jumlahAntrean) })
                  }
                  className="inline-flex min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#496cc3] px-1.5 text-[11px] font-semibold leading-4 text-white dark:bg-[#839cff] dark:text-[#041e49]"
                >
                  {jumlahAntrean > 99 ? "99+" : jumlahAntrean}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      {/* Status koneksi ke API: titik + teks ikut `useStatus()`, versi di kanan */}
      <div
        data-testid="sidebar-footer"
        className="mt-auto flex items-center justify-between px-4 py-3"
      >
        <div role="status" className="flex items-center gap-2">
          <span
            aria-hidden="true"
            data-testid="server-online-dot"
            data-tone={tone}
            className={`h-2.5 w-2.5 rounded-full ${KELAS_TITIK[tone]}${pulse ? " animate-pulse" : ""}`}
          />
          <span className="text-sm font-medium text-gray-900 dark:text-[#DDE0E5]">{t(label)}</span>
        </div>
        <span
          data-testid="versi-cli"
          data-sumber={sumber}
          title={
            sumber === "build"
              ? "API tidak menjawab — angka ini dari build dashboard terakhir"
              : undefined
          }
          className="font-mono text-xs text-gray-600 dark:text-gray-400"
        >
          {sumber === "build" ? `${versi} (build)` : versi}
        </span>
      </div>
    </aside>
  );
}