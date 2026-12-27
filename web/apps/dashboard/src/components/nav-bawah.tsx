"use client";

import Link from "next/link";

import { usePathname } from "next/navigation";
import { useCurrentUser } from "./app-shell";
import { useBahasa } from "./bahasa-provider";
import { isActiveHref, navItemsUntuk, type HrefMenu } from "./nav-items";
import type { KunciTerjemah } from "@/lib/i18n";

/**
 * Label pendek untuk bar bawah: empat kolom di 360px tidak cukup untuk
 * "Daftar Aplikasi" dan "Pipeline & Log" tanpa terpotong.
 */
/**
 * Tujuan yang sengaja TIDAK masuk bar bawah mobile: konsol log dibaca sambil
 * menggulir baris panjang, dan Notifikasi punya pintu sendiri di topbar
 * (lonceng, lihat `LoncengNotifikasi`) yang hanya tampil di bawah `lg`. Sidebar
 * desktop tetap menampilkan keduanya.
 * Antrean QA ikut bar bawah untuk qa ke atas — qa 7 kolom, admin 8. Bar dengan
 * 7 kolom atau lebih merapatkan label ke 10px + tracking-tighter: di 360px tiap
 * kolom cuma 51px (qa) atau 45px (admin), 12px memotong "Keamanan"/"Dashboard".
 * Admin di layar <390px turun ke 9px karena 8 kolom di 360px tak menampung
 * "Dashboard" 10px tanpa terpotong tepi kiri.
 */
const SEMBUNYI_MOBILE: readonly string[] = ["/console", "/notifikasi"];

const LABEL_PENDEK: Record<HrefMenu, KunciTerjemah> = {
  "/": "nav.dashboard",
  "/applications": "nav.aplikasiPendek",
  "/pipeline": "nav.pipelinePendek",
  "/kerja": "nav.kerjaPendek",
  "/antrean": "nav.antreanPendek",
  "/security": "nav.keamananPendek",
  "/audit": "nav.auditPendek",
  "/notifikasi": "nav.notifikasiPendek",
  // Dibutuhkan tipe Record walaupun belum tampil: lihat SEMBUNYI_MOBILE.
  "/console": "nav.consolePendek",
  "/settings": "nav.pengaturanPendek",
};

/**
 * Navigasi mobile: satu bar tetap di bawah, satu kolom per tujuan. Sidebar
 * desktop tetap satu-satunya navigasi di >= lg, jadi bar ini menyembunyikan
 * diri di sana — tidak pernah ada dua navigasi sekaligus.
 */
export function NavBawah() {
  const pathname = usePathname() ?? "/";
  const { role } = useCurrentUser();
  const { t } = useBahasa();
  const menu = navItemsUntuk(role).filter((item) => !SEMBUNYI_MOBILE.includes(item.href));
  // 7 kolom (qa) ke atas di 360px cuma <=51px per label; 12px memotong "Keamanan".
  const rapat = menu.length >= 7;
  // Diukur di 360px: 8 kolom @10px "Dashboard" mulai -1.3px; 9px mulai +0.5px.
  const rapatLagi = menu.length >= 8;

  return (
    <nav
      aria-label={t("nav.navigasiBawah")}
      className="fixed bottom-0 left-0 right-0 z-20 border-t border-gray-200 bg-[#F0F5FE] pb-[env(safe-area-inset-bottom)] print:hidden dark:border-[#50638b] dark:bg-[#282c32] lg:hidden"
    >
      {/* Satu kolom per menu: 5 untuk non-admin, 6 untuk admin. Kolom tetap
          (bukan `grid-cols-5`) supaya label tidak terpotong saat menu bertambah. */}
      <div
        className="grid"
        style={{ gridTemplateColumns: `repeat(${menu.length}, minmax(0, 1fr))` }}
      >
        {menu.map(({ href, icon: Icon }) => {
          const active = isActiveHref(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-11 flex-col items-center justify-center gap-0.5 py-2 ${
                rapat ? `text-[10px] tracking-tighter${rapatLagi ? " max-[389px]:text-[9px]" : ""}` : "text-xs"
              } ${
                active
                  ? "bg-[#DBEDFC] font-medium text-[#2E406B] dark:bg-[#2A3F5E] dark:text-[#DDE0E5]"
                  : "text-[#2E406B] dark:text-[#DDE0E5]"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {t(LABEL_PENDEK[href as HrefMenu])}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
