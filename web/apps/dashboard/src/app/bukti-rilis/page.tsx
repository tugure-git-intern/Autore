"use client";

import { AlertCircle, FileText, Printer } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { useBahasa } from "@/components/bahasa-provider";
import type { KunciTerjemah } from "@/lib/i18n";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import type { BuktiRilis } from "@autore/contracts";
import { fetchBuktiRilis, type HasilBukti } from "@/lib/bukti-rilis-client";

/**
 * Dokumen bukti satu rilis untuk audit. Halaman pembaca: tidak menulis berkas,
 * tidak menulis baris audit, dan tidak punya cache — tiap kunjungan membaca
 * ledger terbaru supaya angka "dicetak pada" tidak menyesatkan.
 */

/** `kind` langkah perjalanan -> kunci kamus; deploy punya hasil sendiri di bawah. */
const LABEL_LANGKAH: Partial<Record<string, KunciTerjemah>> = {
  deploy_result: "bukti.aksiDeploy",
  approved: "bukti.aksiApprove",
  rejected: "bukti.aksiReject",
  build_failed: "bukti.aksiBuildGagal",
};

/** `outcome` dari ledger -> kalimat; nilai asing ditulis apa adanya. */
const LABEL_HASIL: Partial<Record<string, KunciTerjemah>> = {
  success: "bukti.hasilSukses",
  rolled_back: "bukti.hasilRollback",
  failed_no_active: "bukti.hasilGagalTidakAdaAktif",
  rollback_failed: "bukti.hasilRollbackGagal",
};

const LABEL_AKSI = {
  approve: "bukti.aksiApprove",
  reject: "bukti.aksiReject",
  promote: "bukti.aksiPromote",
  rollback: "bukti.aksiRollback",
} as const;

function waktuJakarta(ts: string): string {
  if (!ts) return "—";
  const nilai = /^\d+Z?$/.test(ts) ? Number(ts.replace(/Z$/, "")) * 1000 : Date.parse(ts);
  if (Number.isNaN(nilai)) return ts;
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(nilai);
}

function Baris({ label, nilai }: { label: string; nilai: string }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-gray-100 py-1.5 last:border-0 dark:border-[var(--color-line)]">
      <dt className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-[var(--color-muted)]">
        {label}
      </dt>
      {/* Nilai boleh panjang (mis. digest/pesan galat): dibiarkan membungkus. */}
      <dd className="break-words font-mono text-xs text-gray-800 dark:text-gray-200">
        {nilai || "—"}
      </dd>
    </div>
  );
}

function Dokumen({ bukti }: { bukti: BuktiRilis }) {
  const { t } = useBahasa();

  return (
    <article className="rounded-xl border border-gray-200 bg-white p-5 text-gray-900 shadow-sm sm:p-6 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)] dark:text-gray-100">
      <header className="mb-5 border-b border-gray-200 pb-4 dark:border-[var(--color-line)]">
        <h2 className="text-lg font-semibold">
          {bukti.app} <span className="text-gray-400">·</span> {bukti.versi || "tanpa versi"}
        </h2>
        <p className="mt-1 text-xs text-gray-600 dark:text-[var(--color-muted)]">{bukti.release_id}</p>
      </header>

      <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
        <Baris label={t("bukti.status")} nilai={bukti.status} />
        <Baris label={t("bukti.environment")} nilai={bukti.environment} />
        <Baris label={t("bukti.commit")} nilai={bukti.commit} />
        <Baris label={t("bukti.branch")} nilai={bukti.branch} />
        <Baris label={t("bukti.commitSubject")} nilai={bukti.commit_subject} />
        <Baris label={t("bukti.build")} nilai={`#${bukti.build_number}`} />
        <Baris label={t("bukti.digest")} nilai={bukti.digest} />
        <Baris label={t("bukti.repo")} nilai={bukti.repo_url} />
        <Baris label={t("bukti.dibuatOleh")} nilai={bukti.dibuat_oleh} />
        <Baris label={t("bukti.dibuatPada")} nilai={waktuJakarta(bukti.dibuat_pada)} />
      </dl>

      {bukti.perjalanan === null ? null : (
        <section className="mt-6">
          <h3 className="mb-2 text-sm font-semibold">
            {t("bukti.perjalanan")}{" "}
            <span className="font-normal text-gray-500">
              ({bukti.perjalanan.versi || bukti.perjalanan.commit.slice(0, 7) || "—"})
            </span>
          </h3>
          {bukti.perjalanan.langkah.length === 0 ? (
            <p className="text-xs text-gray-600 dark:text-[var(--color-muted)]">
              {t("bukti.perjalananKosong")}
            </p>
          ) : (
            <ol className="space-y-1.5 text-xs">
              {bukti.perjalanan.langkah.map((langkah, i) => (
                <li
                  key={`${langkah.ts}-${langkah.kind}-${i}`}
                  className="flex flex-wrap items-baseline gap-x-2 gap-y-1"
                >
                  <span className="rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-700 dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-muted)]">
                    {langkah.lingkungan}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-gray-100">
                    {t((LABEL_LANGKAH[langkah.kind] as KunciTerjemah | undefined) ?? "bukti.aksiLain")}
                    {langkah.outcome === ""
                      ? ""
                      : ` · ${LABEL_HASIL[langkah.outcome] ? t(LABEL_HASIL[langkah.outcome] as KunciTerjemah) : langkah.outcome}`}
                  </span>
                  {langkah.pelaku === "" ? null : (
                    <span className="text-gray-700 dark:text-gray-300">{langkah.pelaku}</span>
                  )}
                  <span className="text-gray-600 dark:text-[var(--color-muted)]">
                    {waktuJakarta(langkah.ts)}
                  </span>
                  {langkah.catatan === "" ? null : (
                    <span
                      className={
                        langkah.outcome.includes("failed")
                          ? "max-w-full truncate text-rose-700 dark:text-rose-400"
                          : "max-w-full truncate text-gray-600 dark:text-[var(--color-muted)]"
                      }
                      title={langkah.catatan}
                    >
                      {langkah.catatan.length > 90 ? `${langkah.catatan.slice(0, 90)}…` : langkah.catatan}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
          {bukti.perjalanan.langkah_total > bukti.perjalanan.langkah.length ? (
            <p className="mt-1 text-[11px] text-gray-600 dark:text-[var(--color-muted)]">
              {t("bukti.sisaLangkah")} ({bukti.perjalanan.langkah_total - bukti.perjalanan.langkah.length})
            </p>
          ) : null}
        </section>
      )}

      <section className="mt-6">
        <h3 className="mb-2 text-sm font-semibold">{t("bukti.keputusan")}</h3>
        {bukti.pejabat.length === 0 ? (
          <p className="text-xs text-gray-600 dark:text-[var(--color-muted)]">{t("bukti.tanpaKeputusan")}</p>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-gray-500 dark:border-[var(--color-line)] dark:text-[var(--color-muted)]">
                <th className="py-1.5 pr-3 font-medium">{t("bukti.aksi")}</th>
                <th className="py-1.5 pr-3 font-medium">{t("bukti.pelaku")}</th>
                <th className="py-1.5 pr-3 font-medium">{t("bukti.jam")}</th>
                <th className="py-1.5 font-medium">{t("bukti.alasan")}</th>
              </tr>
            </thead>
            <tbody>
              {bukti.pejabat.map((item, i) => (
                <tr
                  key={`${item.aksi}-${item.pada}-${i}`}
                  className="border-b border-gray-100 last:border-0 dark:border-[var(--color-line)]"
                >
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    {t(LABEL_AKSI[item.aksi as keyof typeof LABEL_AKSI] ?? "bukti.aksiLain")}
                  </td>
                  <td className="py-1.5 pr-3">{item.pelaku}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{waktuJakarta(item.pada)}</td>
                  <td className="py-1.5">{item.catatan || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="mt-6">
        <h3 className="mb-2 text-sm font-semibold">{t("bukti.deploy")}</h3>
        {bukti.deploy === null ? (
          <p className="text-xs text-gray-600 dark:text-[var(--color-muted)]">{t("bukti.belumDeploy")}</p>
        ) : (
          <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
            <Baris label={t("bukti.environment")} nilai={bukti.deploy.environment} />
            <Baris label={t("bukti.hasil")} nilai={bukti.deploy.status} />
            <Baris label={t("bukti.deployId")} nilai={bukti.deploy.id} />
            <Baris label={t("bukti.digest")} nilai={bukti.deploy.digest} />
            <Baris label={t("bukti.health")} nilai={bukti.deploy.health} />
            <Baris label={t("bukti.healthUrl")} nilai={bukti.deploy.health_url} />
            <Baris label={t("bukti.jam")} nilai={waktuJakarta(bukti.deploy.pada)} />
            <Baris label={t("bukti.galat")} nilai={bukti.deploy.error} />
          </dl>
        )}
      </section>

      <section className="mt-6">
        <h3 className="mb-2 text-sm font-semibold">
          {t("bukti.timeline")} <span className="font-normal text-gray-500">({bukti.timeline_total})</span>
        </h3>
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-gray-200 text-gray-500 dark:border-[var(--color-line)] dark:text-[var(--color-muted)]">
              <th className="py-1.5 pr-3 font-medium">{t("bukti.jam")}</th>
              <th className="py-1.5 pr-3 font-medium">{t("bukti.kejadian")}</th>
              <th className="py-1.5 font-medium">{t("bukti.keterangan")}</th>
            </tr>
          </thead>
          <tbody>
            {bukti.timeline.map((baris, i) => (
              <tr
                key={`${baris.ts}-${baris.kind}-${i}`}
                className="border-b border-gray-100 last:border-0 dark:border-[var(--color-line)]"
              >
                <td className="py-1.5 pr-3 whitespace-nowrap">{waktuJakarta(baris.ts)}</td>
                <td className="py-1.5 pr-3 whitespace-nowrap font-mono">{baris.kind}</td>
                <td className="py-1.5">{baris.ringkas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {bukti.catatan.length > 0 ? (
        <section className="mt-6">
          <h3 className="mb-2 text-sm font-semibold">{t("bukti.catatan")}</h3>
          <ul className="list-disc space-y-1 pl-5 text-xs text-gray-700 dark:text-gray-300">
            {bukti.catatan.map((baris) => (
              <li key={baris}>{baris}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="mt-6 border-t border-gray-200 pt-3 text-[11px] text-gray-600 dark:border-[var(--color-line)] dark:text-[var(--color-muted)]">
        {t("bukti.cetakOleh")}: {bukti.dicetak_oleh} · {t("bukti.cetakPada")}:{" "}
        {waktuJakarta(bukti.cetak_pada)}
      </footer>
    </article>
  );
}

function IsiBuktiRilis() {
  const { t } = useBahasa();
  const params = useSearchParams();
  const app = params.get("app") ?? "";
  const idRilis = params.get("release") ?? "";
  const [hasil, setHasil] = useState<HasilBukti | null>(null);
  const [memuat, setMemuat] = useState(false);
  const lengkap = app !== "" && idRilis !== "";

  useEffect(() => {
    if (!lengkap) {
      setHasil(null);
      return;
    }
    let aktif = true;
    setMemuat(true);
    fetchBuktiRilis(app, idRilis)
      .then((nilai) => {
        if (aktif) setHasil(nilai);
      })
      .finally(() => {
        if (aktif) setMemuat(false);
      });
    return () => {
      aktif = false;
    };
  }, [app, idRilis, lengkap]);

  const gagal = hasil?.jenis === "gagal";

  return (
    <div className="space-y-0">
      <PageTabHeader
        title={t("bukti.judul")}
        description={t("bukti.deskripsi")}
        icon={FileText}
        action={
          // Tombol cetak ikut hilang saat dicetak; dokumennya sendiri tetap.
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 print:hidden dark:border-[var(--color-line)] dark:bg-transparent dark:text-gray-200 dark:hover:bg-[var(--bg-sidebar)]"
          >
            <Printer className="h-4 w-4" />
            {t("bukti.cetak")}
          </button>
        }
      />

      <div className="rounded-b-xl bg-white p-5 pt-4 sm:rounded-b-2xl sm:p-6 dark:bg-[var(--bg-canvas)]">
        {!lengkap ? (
          <p className="text-sm text-gray-600 dark:text-[var(--color-muted)]">
            {t("bukti.tanpaParam")}{" "}
            <Link href="/pipeline" className="underline">
              {t("bukti.kePipeline")}
            </Link>
          </p>
        ) : null}

        {lengkap && memuat && hasil === null ? (
          <div className="h-40 animate-pulse rounded-xl bg-gray-100 dark:bg-[var(--bg-sidebar)]" />
        ) : null}

        {lengkap && hasil?.jenis === "tidak-ada" ? (
          <p className="text-sm text-gray-600 dark:text-[var(--color-muted)]">{t("bukti.tidakAda")}</p>
        ) : null}

        {gagal ? (
          <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-300" />
            <div>
              <p className="font-semibold">{t("bukti.gagalJudul")}</p>
              <p className="mt-1 text-xs">
                {hasil.jenis === "gagal" && hasil.pesan ? hasil.pesan : t("bukti.gagalUmum")}
              </p>
            </div>
          </div>
        ) : null}

        {hasil?.jenis === "ada" ? <Dokumen bukti={hasil.bukti} /> : null}
      </div>
    </div>
  );
}

export default function BuktiRilisPage() {
  // useSearchParams menuntut batas Suspense saat halaman dirender statis.
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-gray-100" />}>
      <IsiBuktiRilis />
    </Suspense>
  );
}
