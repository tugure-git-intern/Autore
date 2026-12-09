"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useBahasa } from "@/components/bahasa-provider";
import type { KunciTerjemah } from "@/lib/i18n";

/**
 * Baris tab halaman Pengaturan. Satu daftar, bukan dua: tab yang tampak dan tab
 * yang bisa dibuka harus sama, jadi route baru cukup ditambah di sini.
 */

const TAB = [
  { href: "/settings", kunci: "pengaturan.tabPengguna" },
  { href: "/settings/lingkungan", kunci: "pengaturan.tabLingkungan" },
] as const satisfies readonly { href: string; kunci: KunciTerjemah }[];

export function PengaturanTabs() {
  const pathname = usePathname();
  const { t } = useBahasa();

  return (
    <nav
      data-testid="pengaturan-tabs"
      aria-label={t("pengaturan.tabLabel")}
      className="flex gap-1 border-b border-gray-100 bg-white px-5 sm:px-6 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]"
    >
      {TAB.map((tab) => {
        const aktif = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={aktif ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              aktif
                ? "border-[#2E406B] font-medium text-ink dark:border-[#93a8d4]"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {t(tab.kunci)}
          </Link>
        );
      })}
    </nav>
  );
}
