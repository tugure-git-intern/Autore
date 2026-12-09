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
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-gray-200 px-3 text-xs font-medium hover:bg-gray-50 dark:border-[var(--color-line)] dark:hover:bg-[var(--bg-sidebar)]"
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
