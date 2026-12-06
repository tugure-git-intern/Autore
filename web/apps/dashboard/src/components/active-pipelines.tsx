import type { ActiveCounts, ActivePipeline } from "@/lib/contracts";
import { dash } from "@/lib/format";
import { inisial, shortSha } from "@/lib/format";
import type { KunciTerjemah } from "@/lib/i18n";
import { useBahasa } from "./bahasa-provider";
import { Badge } from "./ui/badge";
import { Card } from "./ui/card";
import { ChartCard } from "./ui/chart-card";
import { CheckCircle2, GitBranch, Zap } from "lucide-react";

const STATUS: Record<ActivePipeline["status"], { label: KunciTerjemah; tone: "blue" | "yellow" }> = {
  running: { label: "status.berjalan", tone: "blue" },
  queued: { label: "status.menunggu", tone: "yellow" },
};

/**
 * Kartu pipeline live. Presentational: tanpa fetch dan tanpa timer sendiri, supaya
 * bisa diuji tanpa menunggu jaringan. Polling-nya milik `useActivePipelines`.
 */
export function ActivePipelines({
  active,
  counts,
  stale = false,
}: {
  active: readonly ActivePipeline[];
  counts: ActiveCounts;
  stale?: boolean;
}) {
  const { t } = useBahasa();
  const total = counts.running + counts.queued;

  return (
    <ChartCard
      title={t("aktif.judul")}
      action={
        <div className="flex items-center gap-2 text-xs">
          <span
            data-testid="hitungan-aktif"
            className="inline-flex items-center gap-1 text-green-700 dark:text-green-300"
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            {total} {t("aktif.hitungan")}
          </span>
          {stale ? <span className="text-amber-600">{t("banner.dataTerakhir")}</span> : null}
        </div>
      }
    >
      {active.length === 0 ? (
        <div
          data-testid="active-pipelines-empty"
          className="flex flex-col items-center justify-center py-12 text-center"
        >
          <div className="mb-4 rounded-full bg-green-50 dark:bg-green-950/60 p-3">
            <CheckCircle2 className="h-12 w-12 text-green-500" aria-hidden="true" />
          </div>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-[#DDE0E5]">
            {t("aktif.kosongJudul")}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-gray-500 dark:text-[#DDE0E5]">
            {t("aktif.kosongIsi")}
          </p>
        </div>
      ) : (
        <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {active.map((p) => {
            const { label, tone } = STATUS[p.status] ?? STATUS.queued;
            return (
              <div key={`${p.app}-${p.number}`} data-testid="pipeline-card" className="min-w-0">
                <Card className="relative flex h-full min-w-0 flex-col gap-2 overflow-hidden p-4">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-gray-900 dark:text-[#DDE0E5]">{p.app}</span>
                    {p.number > 0 ? (
                      <span className="text-xs text-gray-500 dark:text-[#c9d1d9]">#{p.number}</span>
                    ) : null}
                  </div>

                  <span className="inline-flex items-center gap-1 text-xs text-gray-600 dark:text-[#DDE0E5]">
                    <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                    {dash(p.branch)}
                  </span>

                  <a
                    href={p.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-xs text-blue-600 dark:text-blue-300 hover:underline"
                  >
                    {shortSha(p.commit_sha)}
                  </a>

                  {p.author ? (
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-100 dark:bg-[#282c32] text-[10px] font-medium text-gray-600 dark:text-[#DDE0E5]">
                        {inisial(p.author)}
                      </span>
                      <span className="truncate text-xs text-gray-600 dark:text-[#DDE0E5]">{dash(p.author)}</span>
                    </div>
                  ) : null}

                  <div>
                    <Badge tone={tone}>{t(label)}</Badge>
                  </div>

                  {p.status === "running" ? (
                    <div
                      data-testid="progress-indeterminate"
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-blue-500/15 motion-reduce:bg-blue-500"
                    >
                      <div
                        data-testid="progress-comet"
                        className="absolute inset-y-0 left-0 flex w-2/3 motion-safe:animate-[geser_1.6s_linear_infinite] motion-reduce:hidden"
                      >
                        <div
                          data-testid="progress-band-belakang"
                          className="h-full w-1/2 rounded-l-full bg-blue-400/50"
                        />
                        <div
                          data-testid="progress-band-depan"
                          className="h-full w-1/2 rounded-r-full bg-blue-500"
                        />
                      </div>
                    </div>
                  ) : (
                    <div
                      data-testid="antre-statis"
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-1 bg-yellow-400/70"
                    />
                  )}
                </Card>
              </div>
            );
          })}
        </div>
      )}
    </ChartCard>
  );
}
