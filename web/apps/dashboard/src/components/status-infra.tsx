"use client";

import type { InfraStatus } from "@autore/contracts";
import { useStatus } from "@/components/app-shell";
import { useBahasa } from "@/components/bahasa-provider";
import { Badge, type BadgeTone } from "@/components/ui/badge";

/**
 * Status container infra (Jenkins, Nexus, SonarQube) di halaman Pengaturan.
 * Sumbernya `useStatus()` — pemilik tunggal polling `/api/status`, jadi tidak ada
 * permintaan baru. `unknown` (docker tidak bisa ditanya) ditampilkan netral abu-abu,
 * bukan merah: jangan menuduh layanan mati kalau yang gagal justru pertanyaannya.
 */

const LAYANAN = [
  { kunci: "jenkins", nama: "Jenkins" },
  { kunci: "nexus", nama: "Nexus" },
  { kunci: "sonarqube", nama: "SonarQube" },
  // Controller Jenkins `numExecutors=0`: build hanya jalan kalau agen ini hidup.
  { kunci: "agent", nama: "Jenkins Agent" },
] as const;

function tone(nilai: InfraStatus | undefined): BadgeTone {
  if (nilai === "active") return "green";
  if (nilai === "inactive") return "red";
  return "gray";
}

export function StatusInfra() {
  const { t } = useBahasa();
  const { state } = useStatus();
  const infra = state?.data.infra;

  const label = (nilai: InfraStatus | undefined): string =>
    nilai === "active"
      ? t("setelan.infraAktif")
      : nilai === "inactive"
        ? t("setelan.infraMati")
        : t("status.tidakDiketahui");

  return (
    <section
      aria-label={t("setelan.infraJudul")}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-gray-100 px-4 py-3 dark:border-[var(--color-line)]"
    >
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted">
        {t("setelan.infraJudul")}
      </h2>
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {LAYANAN.map(({ kunci, nama }) => (
          <li key={kunci} className="flex items-center gap-2 text-xs">
            <span className="text-ink">{nama}</span>
            <Badge tone={tone(infra?.[kunci])}>{label(infra?.[kunci])}</Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}
