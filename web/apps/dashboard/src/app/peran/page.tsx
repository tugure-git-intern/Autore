"use client";

import { waktuWib, type DokumenPeran } from "@autore/contracts";
import { AlertCircle, FileDown, Printer, Users } from "lucide-react";
import { useEffect, useState } from "react";

import { useBahasa } from "@/components/bahasa-provider";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import { ALAMAT_PERAN_DOCX, fetchDokumenPeran, type HasilPeran } from "@/lib/peran-client";

/**
 * Dokumen pemisahan peran untuk audit. Halaman pembaca: tidak menyimpan berkas,
 * tidak menulis baris audit, dan tidak punya cache — tiap kunjungan membaca
 * allowlist dan catatan audit terbaru. Tombol cetak memakai mode cetak browser;
 * tombol Word menurunkan dokumen yang sama dari satu sumber data.
 */

const KEPALA =
  "border-b border-gray-200 text-gray-500 dark:border-[var(--color-line)] dark:text-[var(--color-muted)]";
const BARIS = "border-b border-gray-100 last:border-0 dark:border-[var(--color-line)]";
const SEL_KEPALA = "py-1.5 pr-3 font-medium";
const SEL = "py-1.5 pr-3";

function Ya({ nilai }: { nilai: boolean }) {
  return nilai ? (
    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
      ya
    </span>
  ) : (
    <span className="text-gray-400 dark:text-[var(--color-muted)]">tidak</span>
  );
}

function Kosong({ teks }: { teks: string }) {
  return <p className="text-xs text-gray-600 dark:text-[var(--color-muted)]">{teks}</p>;
}

function Dokumen({ dokumen }: { dokumen: DokumenPeran }) {
  const { t } = useBahasa();

  return (
    <article className="rounded-xl border border-gray-200 bg-white p-5 text-gray-900 shadow-sm sm:p-6 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)] dark:text-gray-100">
      <header className="mb-5 border-b border-gray-200 pb-4 dark:border-[var(--color-line)]">
        <h2 className="text-lg font-semibold">
          {t("peran.akun")} <span className="text-gray-400">·</span> {dokumen.ringkasan.total}
        </h2>
        <p className="mt-1 text-xs text-gray-600 dark:text-[var(--color-muted)]">
          {dokumen.ringkasan.admin} admin · {dokumen.ringkasan.qa} qa · {dokumen.ringkasan.dev} dev
        </p>
      </header>

      <section className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className={KEPALA}>
              <th className={SEL_KEPALA}>{t("peran.login")}</th>
              <th className={SEL_KEPALA}>{t("peran.peran")}</th>
              <th className={SEL_KEPALA}>{t("peran.dapatApprove")}</th>
              <th className={SEL_KEPALA}>{t("peran.dapatPromote")}</th>
              <th className={SEL_KEPALA}>{t("peran.kuasaGanda")}</th>
            </tr>
          </thead>
          <tbody>
            {dokumen.akun.map((akun) => (
              <tr key={akun.login} className={BARIS}>
                <td className={`${SEL} whitespace-nowrap font-mono`}>{akun.login}</td>
                <td className={SEL}>{akun.peran}</td>
                <td className={SEL}>
                  <Ya nilai={akun.dapat_approve} />
                </td>
                <td className={SEL}>
                  <Ya nilai={akun.dapat_promote} />
                </td>
                <td className={SEL}>
                  <Ya nilai={akun.kuasa_ganda} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="mt-6">
        <h3 className="mb-2 text-sm font-semibold">
          {t("peran.rekap")} <span className="font-normal text-gray-500">({dokumen.jendela_hari} hari)</span>
        </h3>
        <table className="w-full border-collapse text-left text-xs sm:w-1/2">
          <thead>
            <tr className={KEPALA}>
              <th className={SEL_KEPALA}>{t("peran.aksi")}</th>
              <th className={SEL_KEPALA}>{t("peran.jumlah")}</th>
            </tr>
          </thead>
          <tbody>
            {dokumen.rekap_keputusan.map((item) => (
              <tr key={item.aksi} className={BARIS}>
                <td className={SEL}>{item.aksi}</td>
                <td className={SEL}>{item.jumlah}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="mt-6 overflow-x-auto">
        <h3 className="mb-2 text-sm font-semibold">
          {t("peran.keputusan")}{" "}
          <span className="font-normal text-gray-500">({dokumen.keputusan.length})</span>
        </h3>
        {dokumen.keputusan.length === 0 ? (
          <Kosong teks={t("peran.tanpaKeputusan")} />
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className={KEPALA}>
                <th className={SEL_KEPALA}>{t("peran.jam")}</th>
                <th className={SEL_KEPALA}>{t("peran.pelaku")}</th>
                <th className={SEL_KEPALA}>{t("peran.aksi")}</th>
                <th className={SEL_KEPALA}>{t("peran.target")}</th>
                <th className={SEL_KEPALA}>{t("peran.lingkungan")}</th>
                <th className={SEL_KEPALA}>{t("peran.exit")}</th>
              </tr>
            </thead>
            <tbody>
              {dokumen.keputusan.map((item, i) => (
                <tr key={`${item.ts}-${item.aksi}-${i}`} className={BARIS}>
                  <td className={`${SEL} whitespace-nowrap`}>{waktuWib(item.ts)}</td>
                  <td className={SEL}>{item.pelaku}</td>
                  <td className={`${SEL} whitespace-nowrap`}>{item.aksi}</td>
                  <td className={`${SEL} whitespace-nowrap`}>{item.target || "—"}</td>
                  <td className={`${SEL} whitespace-nowrap`}>{item.lingkungan || "—"}</td>
                  <td className={SEL}>{item.exit === null ? "—" : item.exit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="mt-6 overflow-x-auto">
        <h3 className="mb-2 text-sm font-semibold">
          {t("peran.perubahanAkun")}{" "}
          <span className="font-normal text-gray-500">({dokumen.perubahan_akun.length})</span>
        </h3>
        {dokumen.perubahan_akun.length === 0 ? (
          <Kosong teks={t("peran.tanpaPerubahan")} />
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className={KEPALA}>
                <th className={SEL_KEPALA}>{t("peran.jam")}</th>
                <th className={SEL_KEPALA}>{t("peran.pelaku")}</th>
                <th className={SEL_KEPALA}>{t("peran.perubahanAkun")}</th>
                <th className={SEL_KEPALA}>{t("peran.exit")}</th>
              </tr>
            </thead>
            <tbody>
              {dokumen.perubahan_akun.map((item, i) => (
                <tr key={`${item.ts}-${i}`} className={BARIS}>
                  <td className={`${SEL} whitespace-nowrap`}>{waktuWib(item.ts)}</td>
                  <td className={SEL}>{item.pelaku}</td>
                  <td className={`${SEL} whitespace-nowrap font-mono`}>{item.target || "—"}</td>
                  <td className={SEL}>{item.exit === null ? "—" : item.exit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {dokumen.catatan.length > 0 ? (
        <section className="mt-6">
          <h3 className="mb-2 text-sm font-semibold">{t("peran.catatan")}</h3>
          <ul className="list-disc space-y-1 pl-5 text-xs text-gray-700 dark:text-gray-300">
            {dokumen.catatan.map((baris) => (
              <li key={baris}>{baris}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="mt-6 border-t border-gray-200 pt-3 text-[11px] text-gray-600 dark:border-[var(--color-line)] dark:text-[var(--color-muted)]">
        {t("peran.cetakOleh")}: {dokumen.dicetak_oleh} · {t("peran.cetakPada")}:{" "}
        {waktuWib(dokumen.cetak_pada)}
      </footer>
    </article>
  );
}

export default function PeranPage() {
  const { t } = useBahasa();
  const [hasil, setHasil] = useState<HasilPeran | null>(null);

  useEffect(() => {
    let aktif = true;
    fetchDokumenPeran().then((nilai) => {
      if (aktif) setHasil(nilai);
    });
    return () => {
      aktif = false;
    };
  }, []);

  return (
    <div className="space-y-0">
      <PageTabHeader
        title={t("peran.judul")}
        description={t("peran.deskripsi")}
        icon={Users}
        action={
          <>
            {/* Tautan unduh biasa: berkas dibuat API saat diminta, tidak disimpan di server. */}
            <a
              href={ALAMAT_PERAN_DOCX}
              download
              className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 print:hidden dark:border-[var(--color-line)] dark:bg-transparent dark:text-gray-200 dark:hover:bg-[var(--bg-sidebar)]"
            >
              <FileDown className="h-4 w-4" />
              {t("peran.unduh")}
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 print:hidden dark:border-[var(--color-line)] dark:bg-transparent dark:text-gray-200 dark:hover:bg-[var(--bg-sidebar)]"
            >
              <Printer className="h-4 w-4" />
              {t("peran.cetak")}
            </button>
          </>
        }
      />

      <div className="rounded-b-xl bg-white p-5 pt-4 sm:rounded-b-2xl sm:p-6 dark:bg-[var(--bg-canvas)]">
        {hasil === null ? (
          <div className="h-40 animate-pulse rounded-xl bg-gray-100 dark:bg-[var(--bg-sidebar)]" />
        ) : null}

        {hasil?.jenis === "terlarang" ? (
          <p className="text-sm text-gray-600 dark:text-[var(--color-muted)]">{t("peran.terlarang")}</p>
        ) : null}

        {hasil?.jenis === "gagal" ? (
          <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-300" />
            <div>
              <p className="font-semibold">{t("peran.gagalJudul")}</p>
              <p className="mt-1 text-xs">{hasil.pesan || t("peran.gagalUmum")}</p>
            </div>
          </div>
        ) : null}

        {hasil?.jenis === "ada" ? <Dokumen dokumen={hasil.dokumen} /> : null}
      </div>
    </div>
  );
}
