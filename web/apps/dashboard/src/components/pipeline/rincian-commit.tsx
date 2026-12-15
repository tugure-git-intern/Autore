"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { useBahasa } from "@/components/bahasa-provider";
import { StatusBadge, type AppStatus } from "@/components/status-badge";
import type { KunciTerjemah } from "@/lib/i18n";
import { type PekerjaanCommit, type PerubahanBerkas, type RunRecord } from "@/lib/contracts";
import { dash, formatDuration, relativeTime, shortSha } from "@/lib/format";
import { fetchKerja } from "@/lib/kerja-client";

const LABEL_STATUS: Record<PerubahanBerkas["status"], KunciTerjemah> = {
  ditambah: "laci.statusDitambah",
  diubah: "laci.statusDiubah",
  dihapus: "laci.statusDihapus",
  dinamai: "laci.statusDinamai",
};

/** "tolak" dan "gagal" dipisah: akun tanpa wewenang bukan server yang rusak. */
type Isi =
  | { jenis: "memuat" }
  | { jenis: "tolak" }
  | { jenis: "gagal" }
  | { jenis: "ada"; pekerjaan: PekerjaanCommit | null };

/**
 * Rincian satu commit untuk satu build: apa yang dikerjakan, siapa yang
 * mengerjakan, dan berkas mana saja yang berubah beserta jumlah barisnya.
 * Rekap kerja diminta ulang di sini (bukan diturunkan lewat prop) supaya
 * halaman pipeline tidak ikut memikul payload itu saat lacinya belum dibuka.
 */
export function RincianCommit({ run }: { run: RunRecord }) {
  const { bahasa, t } = useBahasa();
  const [isi, setIsi] = useState<Isi>({ jenis: "memuat" });

  useEffect(() => {
    let hidup = true;
    void fetchKerja().then((hasil) => {
      if (!hidup) return;
      if (hasil.jenis === "terlarang") {
        setIsi({ jenis: "tolak" });
        return;
      }
      if (hasil.jenis === "gagal") {
        setIsi({ jenis: "gagal" });
        return;
      }
      const pekerjaan =
        hasil.kerja.developers
          .flatMap((dev) => dev.pekerjaan)
          .find((p) => p.app === run.app && p.sha === run.commit_sha) ?? null;
      setIsi({ jenis: "ada", pekerjaan });
    });
    return () => {
      hidup = false;
    };
  }, [run.app, run.commit_sha]);

  if (isi.jenis === "memuat") return <p className="text-sm text-muted">{t("laci.memuat")}</p>;
  if (isi.jenis === "tolak") return <p className="text-sm text-muted">{t("laci.terlarang")}</p>;
  if (isi.jenis === "gagal") {
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-300">
        {t("laci.gagal")}
      </p>
    );
  }

  const pekerjaan = isi.pekerjaan;
  const perubahan = pekerjaan?.perubahan ?? [];
  const total = perubahan.reduce(
    (jumlah, berkas) => ({
      tambah: jumlah.tambah + (berkas.tambah ?? 0),
      hapus: jumlah.hapus + (berkas.hapus ?? 0),
    }),
    { tambah: 0, hapus: 0 },
  );
  // Berkas biner tidak dihitung git: kalau semua berkasnya begitu, baris total
  // "+0 −0" cuma menyamar jadi informasi.
  const adaAngka = perubahan.some((berkas) => berkas.tambah !== null || berkas.hapus !== null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={run.status as AppStatus} />
        <span className="font-mono text-xs text-muted">{shortSha(run.commit_sha)}</span>
        <span className="text-xs text-muted">{`#${run.number}`}</span>
      </div>

      <p className="break-words text-sm text-ink">
        {run.commit_subject?.trim() || t("laci.tanpaSubjek")}
      </p>

      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">{t("detail.penulis")}</dt>
          <dd className="mt-0.5 break-words text-ink">{dash(run.author)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">{t("detail.versi")}</dt>
          <dd className="mt-0.5 break-words font-mono text-ink">{pekerjaan?.versi?.trim() || "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">{t("riwayat.kolomDurasi")}</dt>
          <dd className="mt-0.5 text-ink">{formatDuration(run.duration_ms)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">{t("riwayat.kolomWaktu")}</dt>
          <dd className="mt-0.5 text-ink">{relativeTime(run.started_at, Date.now(), bahasa)}</dd>
        </div>
      </dl>

      <div>
        <p className="text-xs uppercase tracking-wide text-muted">
          {t("laci.jumlahBerkas").replace("{n}", String(perubahan.length))}
        </p>
        {perubahan.length === 0 ? (
          <p className="mt-2 text-sm text-muted">{t("laci.tanpaPerubahan")}</p>
        ) : (
          <ul className="mt-2 divide-y divide-gray-100 dark:divide-[var(--color-line)]">
            {perubahan.map((berkas) => (
              <li
                key={`${berkas.status}:${berkas.berkas}`}
                className="flex items-baseline gap-2 py-1.5 text-sm"
              >
                <span className="w-20 shrink-0 text-xs text-gray-500 dark:text-[var(--color-muted)]">
                  {t(LABEL_STATUS[berkas.status])}
                </span>
                <span className="min-w-0 flex-1 break-all font-mono text-xs text-ink">
                  {berkas.berkas}
                </span>
                {berkas.tambah !== null || berkas.hapus !== null ? (
                  <span className="shrink-0 text-xs tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">{`+${berkas.tambah ?? 0}`}</span>{" "}
                    <span className="text-rose-600 dark:text-rose-400">{`−${berkas.hapus ?? 0}`}</span>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {adaAngka ? (
          <p className="mt-2 text-xs tabular-nums text-muted">
            {`${t("laci.total")}: `}
            <span className="text-emerald-600 dark:text-emerald-400">{`+${total.tambah}`}</span>{" "}
            <span className="text-rose-600 dark:text-rose-400">{`−${total.hapus}`}</span>
          </p>
        ) : null}
      </div>

      {run.url ? (
        <a
          href={run.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline dark:text-blue-300"
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          {t("detail.bukaJenkins")}
        </a>
      ) : null}
    </div>
  );
}
