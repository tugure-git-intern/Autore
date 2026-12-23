"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, Boxes, ChevronRight, ExternalLink } from "lucide-react";
import { ActionButton } from "@/components/actions/action-button";
import { useCurrentUser } from "@/components/app-shell";
import { useBahasa } from "@/components/bahasa-provider";
import { ReleasePanel } from "@/components/release-panel";
import { StatusBadge, type AppStatus } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Laci } from "@/components/ui/laci";
import { type ActivePipeline, type ApplicationRecord, type DashboardStatus, type RunRecord } from "@/lib/contracts";
import { dash } from "@/lib/format";
import { formatDuration, relativeTime, shortSha } from "@/lib/format";
import { cocokPipeline } from "@/lib/pilih-app";
import { CabangPanel } from "./cabang-panel";
import { RincianCommit } from "./rincian-commit";
import { WorkspacePipeline } from "./workspace-pipeline";

const MAKS_RUN = 5;

const IKON: Record<string, string> = {
  passed: "bg-green-50 text-green-600 dark:bg-green-950/60 dark:text-green-300",
  failed: "bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-300",
  running: "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300",
  pending: "bg-yellow-50 text-yellow-600 dark:bg-yellow-950/60 dark:text-yellow-300",
};

function Fakta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-md border border-gray-200 bg-white p-3 dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)]">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <div className="mt-1 break-words text-sm text-ink">{children}</div>
    </div>
  );
}

/** Detail satu aplikasi. Semuanya presentational — data datang dari halaman. */
export function AppDetail({
  app,
  pipeline,
  runs,
  aktif,
  applications,
  onDaftar,
  onSelesai,
}: {
  app: ApplicationRecord;
  pipeline: DashboardStatus["latest_pipeline"];
  runs: readonly RunRecord[];
  aktif: readonly ActivePipeline[];
  /** Seluruh aplikasi: dipakai untuk mendeteksi sha pendek yang kembar antar repo. */
  applications: readonly ApplicationRecord[];
  /** Layar sempit: detail menggantikan daftar, jadi butuh jalan kembali. */
  onDaftar?: () => void;
  onSelesai?: () => void;
}) {
  const { bahasa, t, tf } = useBahasa();
  const { role } = useCurrentUser();
  // Build yang lacinya sedang dibuka; `null` = tertutup.
  const [rincian, setRincian] = useState<RunRecord | null>(null);
  const riwayat = runs.filter((run) => run.app === app.id).slice(0, MAKS_RUN);
  const sedangAktif = aktif.filter((baris) => baris.app === app.id);
  const cocok = cocokPipeline(pipeline, app, applications);
  const jobUrl = riwayat[0]?.url ?? "";
  const buildGagal = riwayat.find((run) => run.status === "failed");
  // Build yang dilewati (repo masih scaffold) tidak pernah menulis record pipeline,
  // jadi fakta build diambil dari riwayat Jenkins. Tanpa ini kartu Commit kosong ("—")
  // padahal Jenkins sudah mencatat commit build-nya.
  const runTerakhir = riwayat[0];
  const commitTampil = (app.commit_sha ?? "").trim() || (runTerakhir?.commit_sha ?? "");
  const buildTampil = app.last_build
    ? relativeTime(app.last_build, Date.now(), bahasa)
    : runTerakhir
      ? `${relativeTime(runTerakhir.started_at, Date.now(), bahasa)} · #${runTerakhir.number}`
      : t("detail.belumBuild");

  // "Jalankan Ulang" memakai jalur deploy: commit + push lokal lalu trigger Jenkins.
  const rerunConfirm = {
    title: t("detail.rerunJudul"),
    warning: t("detail.rerunPeringatan"),
    confirmLabel: t("detail.rerunKonfirmasi"),
  };

  const jumlahTemuan = (jumlah: number) =>
    jumlah === 0 ? t("detail.tidakAdaTemuan") : tf("detail.temuanKeamanan", { n: jumlah });

  const statusDeploy = (deployed: boolean | undefined) =>
    deployed === undefined ? "—" : deployed ? t("detail.terpasang") : t("detail.belumTerpasang");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {onDaftar ? (
            <button
              type="button"
              onClick={onDaftar}
              className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 px-2.5 py-1.5 text-sm text-gray-700 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 lg:hidden dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)] dark:hover:bg-[var(--bg-canvas)]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t("detail.daftarAplikasi")}
            </button>
          ) : null}
          <span
            aria-hidden="true"
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md ${
              IKON[app.status] ?? "bg-gray-100 text-gray-600 dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-muted)]"
            }`}
          >
            <Boxes className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight text-ink">{t("detail.judul")}</h1>
            <p className="mt-1 text-sm text-muted">
              {app.name}
              {app.id !== app.name ? ` · ${app.id}` : null}
            </p>
          </div>
        </div>
        {role !== "qa" ? (
          <ActionButton
            label={t("detail.jalankanUlang")}
            action="deploy"
            app={app.id}
            confirm={rerunConfirm}
            onDone={onSelesai}
          />
        ) : null}
      </div>

      <ReleasePanel appId={app.id} appName={app.name} />

      <CabangPanel app={app.id} />

      {sedangAktif.length > 0 ? (
        <div
          data-testid="detail-aktif"
          className="flex flex-wrap items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700 dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)]"
        >
          {sedangAktif.map((baris) => (
            <span key={`${baris.app}#${baris.number}`} className="flex items-center gap-2">
              <Badge tone={baris.status === "queued" ? "yellow" : "blue"}>
                {baris.status === "queued" ? t("detail.menunggu") : t("detail.berjalan")}
              </Badge>
              {baris.status === "queued" ? t("detail.antrean") : t("detail.dibangun")}
              {baris.url ? (
                <a href={baris.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline dark:text-blue-300">
                  {t("detail.bukaJenkins")}
                </a>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Fakta label={t("detail.buildTerakhir")}>{buildTampil}</Fakta>
        <Fakta label={t("detail.commit")}>
          <span className="font-mono">{shortSha(commitTampil)}</span>
        </Fakta>
        <Fakta label={t("detail.penulis")}>{app.author?.trim() || runTerakhir?.author?.trim() || "—"}</Fakta>
        <Fakta label={t("detail.versi")}>
          <span className="font-mono">{app.versi?.trim() || "—"}</span>
        </Fakta>
        <Fakta label={t("detail.keamanan")}>{jumlahTemuan(app.security_issues)}</Fakta>
        <Fakta label={t("detail.deploy")}>{statusDeploy(app.deployed)}</Fakta>
        <Fakta label={t("detail.status")}>
          <StatusBadge status={app.status as AppStatus} belumAdaKode />
        </Fakta>
      </div>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-ink">{t("riwayat.judul")}</h2>
        <p className="mt-1 text-xs text-muted">{t("detail.riwayatSub")}</p>
        {riwayat.length === 0 ? (
          <p className="mt-3 text-sm text-muted">{t("detail.riwayatKosong")}</p>
        ) : (
          <ul aria-label={t("detail.riwayatAria")} className="mt-3 divide-y divide-gray-100 dark:divide-[var(--color-line)]">
            {riwayat.map((run) => (
              <li
                key={`${run.app}#${run.number}`}
                data-testid="detail-run-row"
                onClick={() => setRincian(run)}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm hover:bg-gray-50 dark:hover:bg-[var(--bg-canvas)]"
              >
                <a
                  href={run.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="font-medium text-blue-600 hover:underline dark:text-blue-300"
                >
                  #{run.number}
                </a>
                <StatusBadge status={run.status as AppStatus} />
                <span className="font-mono text-xs text-muted">{shortSha(run.commit_sha)}</span>
                <span className="text-gray-600 dark:text-[var(--color-muted)]">{dash(run.author)}</span>
                {run.commit_subject?.trim() ? (
                  // Satu baris di bawahnya: subjek commit menjelaskan "kerja apa",
                  // sedangkan kolom sampingnya sudah penuh (sha, penulis, durasi).
                  <span className="w-full truncate text-xs text-muted" title={run.commit_subject}>
                    {run.commit_subject}
                  </span>
                ) : null}
                <span className="text-gray-500 dark:text-[var(--color-muted)]">{formatDuration(run.duration_ms)}</span>
                <span className="text-gray-500 dark:text-[var(--color-muted)]">
                  {relativeTime(run.started_at, Date.now(), bahasa)}
                </span>
                {/* Klik baris juga membuka laci; tombol ini jalan masuk untuk
                    keyboard, karena `li` bukan elemen yang bisa difokus. */}
                <button
                  type="button"
                  onClick={() => setRincian(run)}
                  className="ml-auto inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-[var(--color-line)] dark:text-[var(--color-ink)] dark:hover:bg-[var(--bg-sidebar)]"
                >
                  {t("laci.buka")}
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {cocok ? (
        <WorkspacePipeline pipeline={pipeline} />
      ) : app.status === "failed" ? (
        // Aplikasi merah tidak boleh disuguhi timeline hijau milik aplikasi lain:
        // itu inti bug "semua hijau padahal build gagal".
        <Card className="p-5">
          <div data-testid="detail-gagal">
            <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
              {t("detail.gagalJudul")}
            </p>
            <p className="mt-1 text-sm text-muted">
              {tf("detail.gagalIsi", {
                app: app.name,
                build: buildGagal ? tf("detail.buildKe", { n: buildGagal.number }) : "",
              })}
            </p>
            {buildGagal?.url ? (
              <a
                href={buildGagal.url}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline dark:text-blue-300"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                {tf("detail.bukaLogBuild", { n: buildGagal.number })}
              </a>
            ) : jobUrl ? (
              <a
                href={jobUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline dark:text-blue-300"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                {tf("detail.bukaJob", { app: app.name })}
              </a>
            ) : null}
          </div>
        </Card>
      ) : (app.commit_sha ?? "").trim() ? (
        // Tanpa commit aplikasi tidak ada yang bisa dibandingkan: tulisan
        // "commit 2ef7565 vs —" hanya bising untuk aplikasi yang belum pernah dibangun.
        <Card className="p-5">
          <p className="text-sm text-ink">
            {tf("detail.bukanMilikPra", { app: app.name })}{" "}
            <span className="font-mono">{shortSha(pipeline.commit_sha)}</span> vs{" "}
            <span className="font-mono">{shortSha(commitTampil)}</span>
            {tf("detail.bukanMilikPasca", { app: app.name })}
          </p>
          {jobUrl ? (
            <a
              href={jobUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline dark:text-blue-300"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              {tf("detail.bukaJob", { app: app.name })}
            </a>
          ) : null}
        </Card>
      ) : null}

      <Laci
        buka={rincian !== null}
        judul={t("laci.judul")}
        labelTutup={t("laci.tutup")}
        onTutup={() => setRincian(null)}
      >
        {rincian ? <RincianCommit run={rincian} /> : null}
      </Laci>
    </div>
  );
}
