"use client";

import { Check, LayoutDashboard, PencilLine } from "lucide-react";
import { useCurrentUser } from "@/components/app-shell";
import { useBahasa } from "@/components/bahasa-provider";
import { DashboardOverview } from "@/components/dashboard-overview";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import { PanelTambahBlok, useTampilanBeranda } from "@/components/tampilan-beranda";

// Deploy sengaja tidak ada di sini: tanpa aplikasi terpilih, deploy cuma menebak
// target. Jalankan Ulang di /pipeline (atau detail aplikasi) yang punya konteks.
export default function DashboardPage() {
  const { login } = useCurrentUser();
  const { t } = useBahasa();
  const tampilan = useTampilanBeranda();

  return (
    <div>
      <PageTabHeader
        polos
        className="mb-6 sm:mb-8"
        title={t("nav.dashboard")}
        description={login ? `${t("beranda.sapaan")} ${login}.` : undefined}
        icon={LayoutDashboard}
        action={
          <button
            type="button"
            onClick={tampilan.mengatur ? tampilan.selesai : tampilan.mulai}
            aria-label={tampilan.mengatur ? t("beranda.selesaiAtur") : t("beranda.aturTampilan")}
            title={tampilan.mengatur ? t("beranda.selesaiAtur") : t("beranda.aturTampilan")}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-[#50638b] bg-transparent px-3.5 text-xs font-medium text-[#2E406B] transition-colors hover:bg-[#DBEDFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:border-[#50638b] dark:text-[#DDE0E5] dark:hover:bg-[#2A3F5E] dark:hover:text-white"
          >
            {tampilan.mengatur ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PencilLine className="h-4 w-4" aria-hidden="true" />
            )}
            {tampilan.mengatur ? t("beranda.selesaiAtur") : t("beranda.aturTampilan")}
          </button>
        }
      />
      <DashboardOverview tampilan={tampilan} />
      <PanelTambahBlok tampilan={tampilan} />
    </div>
  );
}
