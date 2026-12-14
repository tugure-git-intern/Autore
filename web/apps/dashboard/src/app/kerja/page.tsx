"use client";

import {
  tanggalWib,
  type BarisKerja,
  type KerjaDeveloper,
  type KerjaPayload,
} from "@autore/contracts";
import { AlertCircle, GitBranch } from "lucide-react";
import { useEffect, useState } from "react";

import { useBahasa } from "@/components/bahasa-provider";
import { StatusBadge, type AppStatus } from "@/components/status-badge";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import { fetchKerja, type HasilKerja } from "@/lib/kerja-client";
import { relativeTime } from "@/lib/format";

/**
 * Rekap kerja per developer: siapa mengerjakan build apa. Halaman pembaca —
 * tidak menyimpan berkas, tidak menulis baris audit, tanpa cache klien.
 *
 * `penulis` berasal dari penulis commit terakhir, bukan akun login dashboard.
 * Catatan kaki menyebut itu supaya halaman tidak dibaca sebagai absensi.
 */

const KEPALA =
  "border-b border-gray-200 text-gray-500 dark:border-[var(--color-line)] dark:text-[var(--color-muted)]";
const BARIS = "border-b border-gray-100 last:border-0 dark:border-[var(--color-line)]";
const SEL_KEPALA = "py-1.5 pr-3 font-medium";

const KARTU =
  "rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]";

/**
 * PR terbuka per aplikasi: jawaban "developer sedang mengerjakan apa, di app mana".
 * Bukan daftar aktivitas — judul PR sudah menjelaskan pekerjaannya, dan repo di
 * ledger sudah menentukan app-nya. Kosong dan "tak bisa membaca GitHub" dibedakan.
 */
function BlokPullRequest({ kerja }: { kerja: KerjaPayload }) {
  const { t, bahasa } = useBahasa();
  const pr = kerja.pull_requests;

  if (kerja.pull_request_status === "belum_dikonfigurasi") {
    return <Kosong teks={t("kerja.prBelumDikonfigurasi")} />;
  }
  if (kerja.pull_request_status === "gagal") {
    return (
      <p className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        {t("kerja.prGagal")}
      </p>
    );
  }
  if (pr.length === 0) return <Kosong teks={t("kerja.prKosong")} />;

  // Dikelompokkan per aplikasi: pertanyaan QA "developer lagi di app mana", jadi
  // app yang jadi judul dan PR-nya jadi isi. `<details>` native — bisa dibuka-tutup
  // tanpa state React dan tanpa halaman baru.
  const perApp = new Map<string, typeof pr>();
  for (const item of pr) {
    const daftar = perApp.get(item.app);
    if (daftar) daftar.push(item);
    else perApp.set(item.app, [item]);
  }

  return (
    <div className="divide-y divide-gray-100 dark:divide-[var(--color-line)]">
      {[...perApp.entries()].map(([app, daftar]) => (
        <details key={app} className="group py-2" open>
          <summary className="flex cursor-pointer list-none items-baseline gap-2 text-xs">
            <span className="font-mono font-medium">{app}</span>
            <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
              {t("kerja.prJumlah").replace("{n}", String(daftar.length))}
            </span>
          </summary>
          <table className="mt-2 w-full border-collapse text-left text-xs">
            <thead>
              <tr className={KEPALA}>
                <th className={SEL_KEPALA}>{t("kerja.prKolomNomor")}</th>
                <th className={SEL_KEPALA}>{t("kerja.prKolomJudul")}</th>
                <th className={SEL_KEPALA}>{t("kerja.prKolomPenulis")}</th>
                <th className={SEL_KEPALA}>{t("kerja.prKolomUmur")}</th>
              </tr>
            </thead>
            <tbody>
              {daftar.map((item) => (
                <tr key={item.nomor} className={BARIS}>
                  <td className="whitespace-nowrap py-1.5 pr-3 font-mono">
                    <a
                      href={item.url || undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 hover:underline dark:text-blue-300"
                    >
                      #{item.nomor}
                    </a>
                  </td>
                  <td className="py-1.5 pr-3">
                    {item.judul}
                    {item.draft ? (
                      <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-700 dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-muted)]">
                        {t("kerja.prDraft")}
                      </span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-3">{item.penulis || "—"}</td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-gray-600 dark:text-[var(--color-muted)]">
                    <time dateTime={item.dibuat_pada}>
                      {relativeTime(item.dibuat_pada, Date.now(), bahasa)}
                    </time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ))}
    </div>
  );
}

function Kosong({ teks }: { teks: string }) {
  return <p className="text-xs text-gray-600 dark:text-[var(--color-muted)]">{teks}</p>;
}

function DaftarBaris({ baris }: { baris: readonly BarisKerja[] }) {
  const { t, bahasa } = useBahasa();
  return (
    // Satu developer bisa punya puluhan build; tinggi dibatasi supaya lima kartu
    // tetap terbaca, bukan satu halaman gulir raksasa. Datanya tidak dipotong.
    <div className="max-h-80 overflow-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="sticky top-0 bg-white dark:bg-[var(--bg-canvas)]">
          <tr className={KEPALA}>
            <th className={SEL_KEPALA}>{t("kerja.kolomBuild")}</th>
            <th className={SEL_KEPALA}>{t("kerja.kolomHasil")}</th>
            <th className={SEL_KEPALA}>{t("kerja.kolomVersi")}</th>
            <th className={SEL_KEPALA}>{t("kerja.kolomKerja")}</th>
            <th className={SEL_KEPALA}>{t("kerja.kolomWaktu")}</th>
          </tr>
        </thead>
        <tbody>
          {baris.map((item) => (
            <tr key={`${item.app}#${item.nomor}`} className={BARIS}>
              <td className="whitespace-nowrap py-1.5 pr-3">
                <a
                  href={item.tautan || undefined}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-blue-600 hover:underline dark:text-blue-300"
                >
                  {item.app} #{item.nomor}
                </a>
              </td>
              <td className="py-1.5 pr-3">
                <StatusBadge status={item.status as AppStatus} />
              </td>
              <td className="whitespace-nowrap py-1.5 pr-3 font-mono">
                {item.versi || "—"}
              </td>
              <td className="py-1.5 pr-3">
                {item.detail || (
                  <span className="text-gray-400 dark:text-[var(--color-muted)]">
                    {t("kerja.tanpaDetail")}
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap py-1.5 pr-3 text-gray-600 dark:text-[var(--color-muted)]">
                <time dateTime={item.ts}>{relativeTime(item.ts, Date.now(), bahasa)}</time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Kartu({ dev }: { dev: KerjaDeveloper }) {
  const { t } = useBahasa();
  return (
    <article className={KARTU}>
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-200 pb-3 dark:border-[var(--color-line)]">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">{dev.penulis}</h2>
          <p className="mt-0.5 text-xs text-gray-600 dark:text-[var(--color-muted)]">
            {t("kerja.ringkasDev")
              .replace("{build}", String(dev.jumlah_build))
              .replace("{app}", String(dev.jumlah_aplikasi))}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {dev.jumlah_gagal > 0 ? (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 font-medium text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {t("kerja.gagalBadge").replace("{n}", String(dev.jumlah_gagal))}
            </span>
          ) : null}
          {dev.versi.length > 0 ? (
            <span className="font-mono text-gray-600 dark:text-[var(--color-muted)]">
              {dev.versi.map((item) => `v${item.versi}`).join(" · ")}
            </span>
          ) : null}
        </div>
      </header>
      <DaftarBaris baris={dev.baris} />
    </article>
  );
}

export default function KerjaPage() {
  const { t } = useBahasa();
  const [hasil, setHasil] = useState<HasilKerja | null>(null);

  useEffect(() => {
    let aktif = true;
    fetchKerja().then((nilai) => {
      if (aktif) setHasil(nilai);
    });
    return () => {
      aktif = false;
    };
  }, []);

  const kerja = hasil?.jenis === "ada" ? hasil.kerja : null;

  return (
    <div className="space-y-0">
      <PageTabHeader
        title={t("kerja.judul")}
        description={t("kerja.deskripsi")}
        icon={GitBranch}
      />

      <div className="space-y-4 rounded-b-xl bg-white p-5 pt-4 sm:rounded-b-2xl sm:p-6 dark:bg-[var(--bg-canvas)]">
        {hasil === null ? (
          <div className="h-40 animate-pulse rounded-xl bg-gray-100 dark:bg-[var(--bg-sidebar)]" />
        ) : null}

        {hasil?.jenis === "terlarang" ? <Kosong teks={t("kerja.terlarang")} /> : null}

        {hasil?.jenis === "gagal" ? (
          <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-300" />
            <div>
              <p className="font-semibold">{t("kerja.gagalJudul")}</p>
              <p className="mt-1 text-xs">{hasil.pesan || t("kerja.gagalUmum")}</p>
            </div>
          </div>
        ) : null}

        {kerja !== null ? (
          <>
            <p className="text-xs text-gray-600 dark:text-[var(--color-muted)]">
              {t("kerja.ringkas")
                .replace("{build}", String(kerja.total_build))
                .replace("{dev}", String(kerja.developers.length))
                .replace("{tanpa}", String(kerja.tanpa_penulis))}
              {kerja.total_build > 0 ? (
                <>
                  {" · "}
                  <span className="whitespace-nowrap">
                    {tanggalWib(kerja.rentang.dari)} – {tanggalWib(kerja.rentang.sampai)}
                  </span>
                </>
              ) : null}
            </p>

            <section className={KARTU}>
              <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-200 pb-3 dark:border-[var(--color-line)]">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold">{t("kerja.prJudul")}</h2>
                  <p className="mt-0.5 text-xs text-gray-600 dark:text-[var(--color-muted)]">
                    {t("kerja.prDeskripsi")}
                  </p>
                </div>
              </header>
              <BlokPullRequest kerja={kerja} />
            </section>

            {kerja.developers.length === 0 ? (
              <Kosong teks={t("kerja.kosong")} />
            ) : (
              kerja.developers.map((dev) => <Kartu key={dev.penulis} dev={dev} />)
            )}

            <p className="border-t border-gray-200 pt-3 text-[11px] text-gray-600 dark:border-[var(--color-line)] dark:text-[var(--color-muted)]">
              {t("kerja.catatan")}
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
