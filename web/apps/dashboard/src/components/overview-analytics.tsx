"use client";

import { ActivePipelines } from "./active-pipelines";
import { useStatus } from "./app-shell";
import { useBahasa } from "./bahasa-provider";
import { RunDistribution } from "./charts/run-distribution";
import { RunTrends } from "./charts/run-trends";
import { RecentRuns } from "./recent-runs";
import { ChartCard } from "./ui/chart-card";
import { Skeleton } from "./ui/skeleton";
import { BlokBeranda, TAMPILAN_DIAM, type TampilanBeranda } from "./tampilan-beranda";

const TOTALS_KOSONG = { passed: 0, failed: 0, running: 0, dilewati: 0 };

/**
 * Pipeline aktif + grafik + Recent Runs. Dua sumber dipisah: `/api/active` gagal
 * tidak mengosongkan grafik, dan `/api/runs` gagal tidak mengosongkan kartu
 * pipeline — Jenkins diam bukan halaman blank.
 *
 * Keduanya dibaca dari provider, bukan di-fetch di sini: itulah yang membuat
 * tombol Sync di topbar bisa menyegarkan halaman ini tanpa reload.
 */
export function OverviewAnalytics({
  tampilan,
}: { tampilan?: TampilanBeranda } = {}) {
  const tp = tampilan ?? TAMPILAN_DIAM;
  const { runs: hasilRuns, aktif } = useStatus();
  const { t } = useBahasa();

  const data = hasilRuns.hasil?.data;
  const daily = data?.daily ?? [];
  const totals = data?.totals ?? TOTALS_KOSONG;

  return (
    <>
      <BlokBeranda id="pipeline" judul={t("beranda.blokPipeline")} tampilan={tp}>
        <div className="mt-6">
          <ActivePipelines active={aktif.active} counts={aktif.counts} stale={aktif.stale} />
        </div>
      </BlokBeranda>

      <BlokBeranda id="grafik" judul={t("beranda.blokGrafik")} tampilan={tp}>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <div className="md:col-span-2">
          <ChartCard title={t("grafik.tren")} subtitle={t("grafik.trenSub")}>
            {hasilRuns.memuat ? <Skeleton className="h-[220px]" /> : <RunTrends daily={daily} />}
          </ChartCard>
        </div>
        <div className="md:col-span-1">
          <ChartCard title={t("grafik.distribusi")} subtitle={t("grafik.distribusiSub")}>
            {hasilRuns.memuat ? <Skeleton className="h-[180px]" /> : <RunDistribution totals={totals} />}
          </ChartCard>
        </div>
      </div>
      </BlokBeranda>

      <BlokBeranda id="kegiatan" judul={t("beranda.blokKegiatan")} tampilan={tp}>
        <div className="mt-4">
          <RecentRuns runs={data?.runs ?? []} stale={hasilRuns.stale} />
        </div>
      </BlokBeranda>
    </>
  );
}
