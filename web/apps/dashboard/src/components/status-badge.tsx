import type { KunciTerjemah } from "@/lib/i18n";
import { useBahasa } from "./bahasa-provider";
import { Badge, type BadgeTone } from "./ui/badge";

export type AppStatus = "passed" | "running" | "failed" | "dilewati" | "unknown";

const statuses: Record<AppStatus, { label: KunciTerjemah; tone: BadgeTone }> = {
  passed: { label: "status.lulus", tone: "green" },
  running: { label: "status.berjalan", tone: "amber" },
  failed: { label: "status.gagal", tone: "red" },
  dilewati: { label: "status.dilewati", tone: "gray" },
  unknown: { label: "status.belumScan", tone: "gray" },
};

export function StatusBadge({
  status,
  belumAdaKode = false,
}: {
  status: AppStatus;
  /** Konteks pipeline: aplikasi yang belum pernah dibangun sama sekali. */
  belumAdaKode?: boolean;
}) {
  const { t } = useBahasa();
  // `unknown` punya dua arti: "belum pernah discan" (halaman Security) dan "belum
  // ada pipeline sama sekali" (aplikasi baru). Di konteks pipeline yang kedua harus
  // terbaca "Menunggu kode pertama", bukan "Belum ada hasil scan".
  if (belumAdaKode && status === "unknown") {
    return <Badge tone="gray">{t("rilis.menungguKodePertama")}</Badge>;
  }
  const { label, tone } = statuses[status] ?? statuses.unknown;
  return (
    <Badge tone={tone} role={status === "failed" ? "alert" : undefined}>
      {t(label)}
    </Badge>
  );
}
