import {
  digantikanDiStaging,
  type Deployment,
  type Environment,
  type Release,
  type Role,
  type StatusRelease,
} from "@autore/contracts";
import { ReleaseKeputusan } from "./release-keputusan";
import Link from "next/link";
import { alamatHalamanBukti } from "@/lib/bukti-rilis-client";
import type { ReactNode } from "react";
import { Badge, type BadgeTone } from "./ui/badge";
import { gayaTombol } from "./ui/button";
import { useBahasa } from "./bahasa-provider";
import { isiPola, terjemah, type Bahasa, type KunciTerjemah } from "@/lib/i18n";
import { rapikanJam } from "@/lib/format";

const MAKS_TERLIHAT = 3;

type TF = (kunci: KunciTerjemah, isi: Record<string, string | number>) => string;

function BoardCard({ testId, children }: { testId?: string; children: ReactNode }) {
  return (
    <div
      data-testid={testId}
      className="rounded-lg border border-gray-200 bg-white p-5 dark:border-[#50638b] dark:bg-[#353b43] dark:text-[#DDE0E5]"
    >
      {children}
    </div>
  );
}

/** Dipakai juga oleh halaman bukti rilis supaya label status tidak berbeda antar halaman. */
export const KUNCI_RELEASE: Record<StatusRelease, KunciTerjemah> = {
  draft: "rilis.draf",
  build_berjalan: "rilis.buildBerjalan",
  siap_staging: "rilis.siapStaging",
  staging_berjalan: "rilis.stagingBerjalan",
  menunggu_persetujuan: "rilis.menungguPersetujuan",
  disetujui: "rilis.disetujui",
  production_berjalan: "rilis.productionBerjalan",
  aktif: "rilis.aktif",
  digantikan: "rilis.digantikan",
  gagal: "rilis.gagal",
  ditolak: "rilis.ditolak",
  rolled_back: "rilis.rolledBack",
};

/** Tautan commit hanya jika pipeline merekam URL repo; event lama tidak punya. */
function tautanCommit(repoUrl: string | null, sha: string): string | null {
  if (!repoUrl) return null;
  return `${repoUrl.trim().replace(/\.git$/, "").replace(/\/$/, "")}/commit/${sha}`;
}

/** Nama build pendek dari id release (`tes-testing:sha:73` -> `73`). */
function nomorBuild(id: string): string {
  return id.slice(id.lastIndexOf(":") + 1);
}

const TF_ID: TF = (kunci, isi) => isiPola(terjemah("id", kunci), isi);

/**
 * Umur antrean approval dalam bahasa manusia. Dihitung dari waktu event staging
 * sehat, bukan waktu render, supaya angkanya sama di semua penonton.
 */
export function umurPersetujuan(
  sejak: string | null,
  sekarang = Date.now(),
  tf: TF = TF_ID,
): string | null {
  if (!sejak) return null;
  const mulai = Date.parse(sejak);
  if (Number.isNaN(mulai)) return null;
  const menit = Math.floor((sekarang - mulai) / 60_000);
  if (menit < 1) return tf("rilis.umurBaru", {});
  if (menit < 60) return tf("rilis.umurMenit", { n: menit });
  const jam = Math.floor(menit / 60);
  if (jam < 24) return tf("rilis.umurJam", { n: jam });
  return tf("rilis.umurHari", { n: Math.floor(jam / 24) });
}

/** Siapa yang perlu bergerak pada status ini; status tenang tidak diberi label. */
const TINDAKAN: Partial<Record<StatusRelease, KunciTerjemah>> = {
  menunggu_persetujuan: "rilis.tindakanMenunggu",
  gagal: "rilis.tindakanGagal",
  ditolak: "rilis.tindakanDitolak",
  rolled_back: "rilis.tindakanRolledBack",
};

const TONE_RELEASE: Record<StatusRelease, BadgeTone> = {
  draft: "gray",
  build_berjalan: "blue",
  siap_staging: "blue",
  staging_berjalan: "blue",
  menunggu_persetujuan: "amber",
  disetujui: "green",
  production_berjalan: "blue",
  aktif: "green",
  digantikan: "gray",
  gagal: "red",
  ditolak: "red",
  rolled_back: "gray",
};

function waktuBuild(iso: string, bahasa: Bahasa): string {
  const waktu = Date.parse(iso);
  if (Number.isNaN(waktu)) return "—";
  return rapikanJam(
    new Intl.DateTimeFormat(bahasa === "id" ? "id-ID" : "en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Jakarta",
    })
      .format(waktu)
      .replace(",", ""),
  );
}

function ringkasDigest(digest: string | null): string {
  if (!digest) return "—";
  const [algo, nilai] = digest.split(":", 2);
  return `${algo}:${(nilai ?? "").slice(0, 12)}…`;
}

function DaftarRelease({
  items,
  label,
  role,
}: {
  items: {
    release: Release;
    pengganti: string | null;
    stagingAktif: boolean;
    adaTargetRollbackStaging: boolean;
    rollbackStagingKe: string | null;
  }[];
  label: string;
  role: Role | null;
}) {
  return (
    <ol
      aria-label={label}
      className="mt-3 divide-y divide-gray-200 dark:divide-[var(--color-line)]"
    >
      {items.map(({ release, pengganti, stagingAktif, adaTargetRollbackStaging, rollbackStagingKe }) => (
        <li key={release.id} className="py-4 first:pt-0 last:pb-0">
          <ReleaseRow
            release={release}
            pengganti={pengganti}
            stagingAktif={stagingAktif}
            adaTargetRollbackStaging={adaTargetRollbackStaging}
            rollbackStagingKe={rollbackStagingKe}
            role={role}
          />
        </li>
      ))}
    </ol>
  );
}

function ReleaseRow({
  release,
  pengganti,
  stagingAktif,
  adaTargetRollbackStaging,
  rollbackStagingKe,
  role,
}: {
  release: Release;
  pengganti: string | null;
  stagingAktif: boolean;
  adaTargetRollbackStaging: boolean;
  rollbackStagingKe: string | null;
  role: Role | null;
}) {
  const { t, tf, bahasa } = useBahasa();
  const commitUrl = tautanCommit(release.repo_url, release.commit_sha);
  const kunciTindakan = TINDAKAN[release.status];
  // Umur antrean dihitung dengan kamus yang sedang dipakai; memakai default
  // Indonesia membuat barisnya campur bahasa ("waiting 4 menit").
  const umur =
    release.status === "menunggu_persetujuan"
      ? umurPersetujuan(release.menunggu_sejak, Date.now(), tf)
      : null;
  // Rilis pengganti tidak bisa disetujui, dan umur antreannya sudah tidak relevan.
  const tampilkanTindakan = !(pengganti && release.status === "menunggu_persetujuan");
  const tampilkanUmur = tampilkanTindakan && umur !== null;
  // Status tersimpan tetap `menunggu_persetujuan`, tapi build yang sudah digantikan
  // build lebih baru di staging tidak mungkin disetujui lagi. Badge harus jujur
  // memakai status efektif, bukan status mentah dari ledger.
  const statusTampil: StatusRelease =
    pengganti && release.status === "menunggu_persetujuan" ? "digantikan" : release.status;

  return (
    <article className="min-w-0 space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {commitUrl ? (
            <a
              href={commitUrl}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-sm font-semibold hover:underline hover:underline-offset-2"
              data-testid="release-commit-link"
            >
              {release.commit_sha.slice(0, 7)}
            </a>
          ) : (
            <span className="font-mono text-sm font-semibold">{release.commit_sha.slice(0, 7)}</span>
          )}
          <span
            data-testid="release-build"
            className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs text-muted dark:bg-[var(--bg-sidebar)]"
          >
            #{nomorBuild(release.id)}
          </span>
          {release.branch ? (
            <span data-testid="release-branch" className="font-mono text-xs text-muted">
              {release.branch}
            </span>
          ) : null}
        </div>
        <Badge tone={TONE_RELEASE[statusTampil]} className="shrink-0">
          {t(KUNCI_RELEASE[statusTampil])}
        </Badge>
      </div>

      <p
        data-testid="release-subjek"
        className="truncate text-sm font-medium leading-snug"
        title={release.commit_subject ?? undefined}
      >
        {release.commit_subject ?? (
          <span className="font-normal italic text-muted">{t("rilis.tanpaPesanCommit")}</span>
        )}
      </p>

      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
        <span data-testid="release-dibuat-oleh">
          {tf("rilis.dibuatOleh", { nama: release.dibuat_oleh })}
        </span>
        <span aria-hidden="true">·</span>
        {release.approved_by ? (
          <span data-testid="release-approved-by">
            {tf("rilis.disetujuiOleh", { nama: release.approved_by })}
          </span>
        ) : (
          <span data-testid="release-approved-by">{t("rilis.belumDisetujui")}</span>
        )}
        <span aria-hidden="true">·</span>
        <time data-testid="release-waktu" dateTime={release.dibuat_pada}>
          {waktuBuild(release.dibuat_pada, bahasa)}
        </time>
        {pengganti ? (
          <>
            <span aria-hidden="true">·</span>
            <span data-testid="release-digantikan">
              {tf("rilis.digantikanBuild", { n: nomorBuild(pengganti) })}
            </span>
          </>
        ) : null}
        {tampilkanTindakan && (kunciTindakan || tampilkanUmur) ? (
          <>
            {kunciTindakan ? (
              <>
                <span aria-hidden="true">·</span>
                <span
                  data-testid="release-tindakan"
                  className="font-medium text-amber-700 dark:text-amber-300"
                >
                  {t(kunciTindakan)}
                </span>
              </>
            ) : null}
            {tampilkanUmur ? (
              <>
                <span aria-hidden="true">·</span>
                <span data-testid="release-umur" className="text-amber-700 dark:text-amber-300">
                  {tf("rilis.menungguUmur", { umur })}
                </span>
              </>
            ) : null}
          </>
        ) : null}
      </p>
      {release.status === "ditolak" && release.alasan ? (
        <p data-testid="release-alasan" className="text-xs text-muted">
          {tf("rilis.alasanPenolakan", { alasan: release.alasan })}
        </p>
      ) : null}

      {/* Digest penuh tetap ada di tooltip; baris tidak lagi memenuhi lebar kartu. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted">
          <span>image</span>
          <code
            data-testid="release-digest"
            title={release.image_digest ?? undefined}
            aria-label={release.image_digest ?? t("rilis.digestBelum")}
            className="min-w-0 truncate font-mono"
          >
            {ringkasDigest(release.image_digest)}
          </code>
        </p>

        {/* Evidence dan keputusan satu gugus: kalau dipisah dengan justify-between,
            posisi Evidence ikut panjang digest dan melompat antar baris. */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link
            href={alamatHalamanBukti(release.application_id, release.id)}
            className={gayaTombol("secondary")}
          >
            {t("rilis.bukti")}
          </Link>

          <div className="empty:hidden">
            <ReleaseKeputusan
              releaseId={release.id}
              role={role}
              status={release.status}
              digantikan={pengganti !== null}
              stagingAktif={stagingAktif}
              adaTargetRollbackStaging={adaTargetRollbackStaging}
              rollbackStagingKe={rollbackStagingKe}
            />
          </div>
        </div>
      </div>
    </article>
  );
}

/** Mockup Fase 1: data diberikan pemanggil, belum membaca API atau men-deploy. */
export function ReleaseEnvironmentBoard({
  releases,
  environments,
  deployments,
  appName = "Portal Klaim",
  role = null,
}: {
  releases: Release[];
  environments: Environment[];
  deployments: Deployment[];
  appName?: string;
  /** Role efektif penampil; qa ke atas boleh melihat tombol approval. */
  role?: Role | null;
}) {
  const { t, tf } = useBahasa();
  // Catatan historis yang tidak lagi ditunjuk environment tetap menjadi ledger,
  // tetapi hanya deployment aktif yang memengaruhi status dashboard.
  const activeDeploymentIds = new Set(
    environments.flatMap((environment) =>
      environment.active_deployment_id ? [environment.active_deployment_id] : [],
    ),
  );
  const inkonsisten = deployments.filter((deployment) => {
    if (!activeDeploymentIds.has(deployment.id)) return false;
    const release = releases.find((item) => item.id === deployment.release_id);
    return (
      !release ||
      !release.image_digest ||
      !deployment.image_digest ||
      release.image_digest !== deployment.image_digest
    );
  });

  // Rollback staging hanya masuk akal untuk rilis yang sedang memegang deployment
  // aktif di staging; rilis lain tidak punya apa pun untuk dibalik di sana.
  const environmentStaging = environments.find((environment) => environment.nama === "staging");
  const releaseStagingAktif =
    deployments.find((item) => item.id === environmentStaging?.active_deployment_id)?.release_id ?? null;
  // Samakan dengan pilihTargetRollback di API: deployment sehat TERAKHIR yang
  // bukan deployment aktif dan bukan milik rilis ini.
  const targetRollbackStaging = (releaseId: string): string | null => {
    if (environmentStaging == null) return null;
    const kandidat = deployments
      .filter(
        (deployment) =>
          deployment.environment_id === environmentStaging.id &&
          deployment.status === "sehat" &&
          deployment.id !== environmentStaging.active_deployment_id &&
          deployment.release_id !== releaseId,
      )
      .sort((kiri, kanan) =>
        kiri.mulai_pada === kanan.mulai_pada
          ? kiri.id.localeCompare(kanan.id)
          : kiri.mulai_pada < kanan.mulai_pada
            ? -1
            : 1,
      );
    const target = kandidat[kandidat.length - 1];
    return target ? nomorBuild(target.release_id) : null;
  };
  const baris = releases.map((release) => {
    const targetKe = targetRollbackStaging(release.id);
    return {
      release,
      pengganti: digantikanDiStaging(release.id, environments, deployments),
      stagingAktif: release.id === releaseStagingAktif,
      adaTargetRollbackStaging: targetKe !== null,
      rollbackStagingKe: targetKe,
    };
  });
  const terlihat = baris.slice(0, MAKS_TERLIHAT);
  const sisa = baris.slice(MAKS_TERLIHAT);

  return (
    <section aria-label={tf("rilis.ariaEnvironment", { app: appName })} className="space-y-4">
      <header>
        <p className="text-xs font-medium uppercase tracking-wide text-muted">
          {t("rilis.judulEnvironment")}
        </p>
        <h2 className="text-lg font-semibold">{appName}</h2>
      </header>
      {inkonsisten.length > 0 ? (
        <div
          data-testid="deployment-inkonsisten"
          className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
        >
          {tf("rilis.inkonsisten", { n: inkonsisten.length })}{" "}
          <span className="font-mono text-xs">{inkonsisten.map((item) => item.id).join(", ")}</span>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        {environments.map((environment) => {
          const aktif = deployments.find((item) => item.id === environment.active_deployment_id);
          return (
            <BoardCard key={environment.id} testId={`environment-${environment.nama}`}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-medium">
                  {environment.nama === "staging" ? "Staging" : "Production"}
                </h3>
                {environment.status_konfigurasi === "belum_dikonfigurasi" ? (
                  <Badge tone="gray">{t("rilis.belumDikonfigurasi")}</Badge>
                ) : aktif?.status === "sehat" ? (
                  <Badge tone="green">
                    {environment.nama === "production" ? t("rilis.aktif") : t("rilis.sehat")}
                  </Badge>
                ) : (
                  <Badge tone="gray">{t("rilis.belumAdaDeployment")}</Badge>
                )}
              </div>
              {environment.status_konfigurasi === "belum_dikonfigurasi" ? (
                <p className="mt-3 text-sm text-muted">{t("rilis.targetKosong")}</p>
              ) : (
                <p className="mt-3 text-sm text-muted">
                  {tf("rilis.target", { target: environment.target || "-" })}
                </p>
              )}
            </BoardCard>
          );
        })}
      </div>
      <BoardCard>
        <h3 className="font-medium">{t("rilis.ptReleaseTerbaru")}</h3>
        <DaftarRelease items={terlihat} label={t("rilis.releaseTerbaruAria")} role={role} />
        {sisa.length > 0 ? (
          <details className="border-t border-gray-200 pt-3 dark:border-[var(--color-line)]">
            <summary className="cursor-pointer select-none text-xs font-medium text-muted hover:text-ink">
              {tf("rilis.lihatSemua", { n: releases.length })}
            </summary>
            <DaftarRelease items={sisa} label={t("rilis.releaseSebelumnyaAria")} role={role} />
          </details>
        ) : null}
      </BoardCard>
    </section>
  );
}
