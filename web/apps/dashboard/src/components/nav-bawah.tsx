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
 * menggulir baris panjang, dan kolom ketujuh membuat label terpotong di 360px.
 * Sidebar desktop tetap menampilkannya.
 */
// Notifikasi punya pintu sendiri di topbar (lonceng), jadi bar bawah tidak
// perlu kolom kedelapan yang akan memotong label di layar 360px.
// Antrean QA juga tidak masuk bar bawah: dengan admin, kolomnya jadi delapan
// dan label terpotong di layar 360px. Halamannya memang kerja desktop
// (keputusan butuh bukti staging + log build), dan sidebar menjaga pintunya.
const SEMBUNYI_MOBILE: readonly string[] = ["/console", "/notifikasi", "/antrean"];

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
              className={`flex min-h-11 flex-col items-center justify-center gap-0.5 py-2 text-xs ${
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
