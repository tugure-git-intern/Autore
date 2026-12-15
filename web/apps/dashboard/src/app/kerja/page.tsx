"use client";

import {
  tanggalWib,
  type PekerjaanCommit,
  type PerubahanBerkas,
  type KerjaDeveloper,
  type KerjaPayload,
} from "@autore/contracts";
import { AlertCircle, GitBranch } from "lucide-react";
import { Fragment, useEffect, useState } from "react";

import { useBahasa } from "@/components/bahasa-provider";
import { StatusBadge, type AppStatus } from "@/components/status-badge";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import { fetchKerja, type HasilKerja } from "@/lib/kerja-client";
import { relativeTime } from "@/lib/format";
import type { KunciTerjemah } from "@/lib/i18n";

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

/** Berapa berkas yang tampil sebelum daftarnya dipendekkan jadi "+n berkas lain". */
const BATAS_BERKAS = 5;

/**
 * Jumlah baris ditambah/dihapus satu pekerjaan. `null` kalau git tidak menghitung
 * satu berkas pun (mis. cuma ada berkas biner) — lebih baik tidak menampilkan
 * angka daripada menulis "+0 −0" yang terlihat seperti informasi.
 */
function totalBaris(perubahan: readonly PerubahanBerkas[]): { tambah: number; hapus: number } | null {
  if (!perubahan.some((item) => item.tambah !== null || item.hapus !== null)) return null;
  return perubahan.reduce(
    (jumlah, item) => ({
      tambah: jumlah.tambah + (item.tambah ?? 0),
      hapus: jumlah.hapus + (item.hapus ?? 0),
    }),
    { tambah: 0, hapus: 0 },
  );
}

/** Nama jenis perubahan yang tampil di rincian; tabel, bukan rangkaian if. */
const LABEL_STATUS: Record<PerubahanBerkas["status"], KunciTerjemah> = {
  ditambah: "kerja.statusDitambah",
  diubah: "kerja.statusDiubah",
  dihapus: "kerja.statusDihapus",
  dinamai: "kerja.statusDinamai",
};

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

  // Satu baris per PR, judul lebih dulu: judul itulah jawaban "sedang benerin apa".
  // Nama app tampil sekali per kelompok di kolom kiri supaya tidak diulang tiap
  // baris. Tidak ada tabel dan tidak ada yang perlu diklik - daftar terlipat
  // menyembunyikan justru hal yang dicari QA.
  return (
    <ul className="space-y-2.5">
      {pr.map((item, i) => {
        const appPertama = i === 0 || pr[i - 1].app !== item.app;
        return (
          <li key={`${item.app}#${item.nomor}`} className="flex gap-3">
            <span className="w-28 shrink-0 truncate pt-px font-mono text-[11px] text-gray-500 dark:text-[var(--color-muted)]">
              {appPertama ? item.app : ""}
            </span>
            <span className="min-w-0 flex-1">
              <a
                href={item.url || undefined}
                target="_blank"
                rel="noreferrer"
                className="text-sm leading-snug text-blue-700 hover:underline dark:text-blue-300"
              >
                {item.judul}
              </a>
              {item.draft ? (
                <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 align-middle text-[10px] font-medium text-gray-700 dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-muted)]">
                  {t("kerja.prDraft")}
                </span>
              ) : null}
              <span className="mt-0.5 block text-[11px] text-gray-600 dark:text-[var(--color-muted)]">
                #{item.nomor} · {item.penulis || "—"} ·{" "}
                <time dateTime={item.dibuat_pada}>
                  {relativeTime(item.dibuat_pada, Date.now(), bahasa)}
                </time>
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Kosong({ teks }: { teks: string }) {
  return <p className="text-xs text-gray-600 dark:text-[var(--color-muted)]">{teks}</p>;
}

function DaftarPerubahan({ pekerjaan, id }: { pekerjaan: PekerjaanCommit; id: string }) {
  const { t } = useBahasa();
  const [semua, setSemua] = useState(false);
  const tampil = semua ? pekerjaan.perubahan : pekerjaan.perubahan.slice(0, BATAS_BERKAS);
  const sisa = pekerjaan.perubahan.length - tampil.length;

  return (
    <ul id={id} className="space-y-0.5 py-2 font-mono text-[11px]">
      {tampil.map((item) => (
        <li key={`${item.status}:${item.berkas}`} className="flex items-baseline gap-2">
          <span className="w-20 shrink-0 text-gray-500 dark:text-[var(--color-muted)]">
            {t(LABEL_STATUS[item.status])}
          </span>
          <span className="min-w-0 flex-1 break-all">{item.berkas}</span>
          {item.tambah !== null || item.hapus !== null ? (
            // Rata kanan + angka tabular: kolomnya sejajar, jadi enak dibandingkan.
            <span className="shrink-0 tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">+{item.tambah ?? 0}</span>{" "}
              <span className="text-rose-600 dark:text-rose-400">−{item.hapus ?? 0}</span>
            </span>
          ) : null}
        </li>
      ))}
      {sisa > 0 ? (
        <li>
          <button
            type="button"
            onClick={() => setSemua(true)}
            className="text-blue-600 hover:underline dark:text-blue-300"
          >
            {t("kerja.berkasLain").replace("{n}", String(sisa))}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * Satu baris = satu pekerjaan (satu commit di satu app), bukan satu build: satu
 * commit yang membangun sembilan kali tetap satu baris. Jumlah buildnya tertulis
 * di samping nomor build, dan tombol "Lihat perubahan" membuka daftar berkas yang
 * berubah di commit itu.
 */
function DaftarPekerjaan({ pekerjaan }: { pekerjaan: readonly PekerjaanCommit[] }) {
  const { t, bahasa } = useBahasa();
  const [terbuka, setTerbuka] = useState<readonly string[]>([]);

  const alih = (kunci: string) =>
    setTerbuka((lama) =>
      lama.includes(kunci) ? lama.filter((item) => item !== kunci) : [...lama, kunci],
    );

  return (
    // Satu developer bisa punya puluhan pekerjaan; tinggi dibatasi supaya lima kartu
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
          {pekerjaan.map((item) => {
            const idRincian = `rincian-${item.kunci.replace(/[^a-zA-Z0-9]/g, "-")}`;
            const dibuka = terbuka.includes(item.kunci);
            const total = totalBaris(item.perubahan);
            return (
              <Fragment key={item.kunci}>
                <tr className={BARIS}>
                  <td className="whitespace-nowrap py-1.5 pr-3">
                    <a
                      href={item.tautan || undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-blue-600 hover:underline dark:text-blue-300"
                    >
                      {item.app} #{item.nomor}
                    </a>
                    {item.jumlah_build > 1 ? (
                      <span className="ml-2 font-mono text-[10px] text-gray-500 dark:text-[var(--color-muted)]">
                        {t("kerja.jumlahBuild").replace("{n}", String(item.jumlah_build))}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-1.5 pr-3">
                    <StatusBadge status={item.status as AppStatus} />
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-3 font-mono">
                    {item.versi || "—"}
                  </td>
                  <td className="py-1.5 pr-3">
                    {item.judul || (
                      <span className="text-gray-400 dark:text-[var(--color-muted)]">
                        {t("kerja.tanpaDetail")}
                      </span>
                    )}
                    {item.perubahan.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => alih(item.kunci)}
                        aria-expanded={dibuka}
                        aria-controls={idRincian}
                        className="ml-2 whitespace-nowrap text-[11px] text-blue-600 hover:underline dark:text-blue-300"
                      >
                        {dibuka ? t("kerja.sembunyikanPerubahan") : t("kerja.lihatPerubahan")}
                        {" · "}
                        {t("kerja.jumlahBerkas").replace("{n}", String(item.perubahan.length))}
                        {total ? ` · +${total.tambah} −${total.hapus}` : ""}
                      </button>
                    ) : (
                      <span className="ml-2 text-[11px] text-gray-400 dark:text-[var(--color-muted)]">
                        {t("kerja.tanpaPerubahan")}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-gray-600 dark:text-[var(--color-muted)]">
                    <time dateTime={item.ts}>{relativeTime(item.ts, Date.now(), bahasa)}</time>
                  </td>
                </tr>
                {dibuka ? (
                  // Rinciannya duduk di bawah kolom Kerja — tepat di bawah tombol yang
                  // membukanya, jadi jelas ini isi baris di atasnya, bukan baris baru.
                  <tr className={BARIS}>
                    <td colSpan={3} />
                    <td colSpan={2} className="pb-2">
                      {/* Garis di kiri bikin rincian terbaca sebagai isi baris di atasnya,
                          bukan baris tabel baru. */}
                      <div className="ml-1 max-w-md border-l-2 border-gray-200 pl-3 dark:border-[var(--border)]">
                        <DaftarPerubahan pekerjaan={item} id={idRincian} />
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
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
      <DaftarPekerjaan pekerjaan={dev.pekerjaan} />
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
