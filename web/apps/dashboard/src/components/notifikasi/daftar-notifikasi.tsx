"use client";

import type { JenisNotifikasi, NotifikasiItem } from "@autore/contracts";
import { Hammer, MousePointerClick, Rocket, Search, SearchX, Tag, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { useBahasa } from "@/components/bahasa-provider";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { hariLokal, inisial, relativeTime, tanggalPanjang } from "@/lib/format";
import type { KunciTerjemah } from "@/lib/i18n";
import {
  daftarAppNotifikasi,
  filterNotifikasi,
  SARINGAN_AWAL,
  type SaringanNotifikasi,
} from "@/lib/notifikasi-client";

export interface DaftarNotifikasiProps {
  items: NotifikasiItem[];
}

/** Ikon + nada + label per jenis; teks labelnya hidup di kamus. */
const INFO_JENIS: Record<JenisNotifikasi, { kunci: KunciTerjemah; tone: BadgeTone; icon: LucideIcon }> = {
  build: { kunci: "notif.jenisBuild", tone: "blue", icon: Hammer },
  versi: { kunci: "notif.jenisVersi", tone: "amber", icon: Tag },
  promosi: { kunci: "notif.jenisPromosi", tone: "green", icon: Rocket },
  aksi: { kunci: "notif.jenisAksi", tone: "gray", icon: MousePointerClick },
};

const HASIL_TONE: Record<string, { tone: BadgeTone; kunci: KunciTerjemah }> = {
  // Hampir tiap baris sukses; hijau penuh di semua kartu jadi tembok yang tidak
  // memberi informasi. Yang berwarna cukup anomali: gagal merah, jalan biru.
  sukses: { tone: "gray", kunci: "notif.hasilSukses" },
  gagal: { tone: "red", kunci: "notif.hasilGagal" },
  jalan: { tone: "blue", kunci: "notif.hasilJalan" },
};

const URUTAN_JENIS: JenisNotifikasi[] = ["build", "versi", "promosi", "aksi"];

export function DaftarNotifikasi({ items }: DaftarNotifikasiProps) {
  const { bahasa, t, tf } = useBahasa();
  const [saringan, setSaringan] = useState<SaringanNotifikasi>(SARINGAN_AWAL);

  const apps = useMemo(() => daftarAppNotifikasi(items), [items]);
  const tersaring = useMemo(() => filterNotifikasi(items, saringan), [items, saringan]);
  const adaSaringan =
    saringan.jenis !== "semua" || saringan.app !== "" || saringan.gagalSaja || saringan.kata.trim() !== "";

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-gray-50/60 p-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5 dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)]">
        <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-[var(--color-muted)]">
          <span className="font-medium">{t("notif.jenis")}</span>
          <select
            value={saringan.jenis}
            onChange={(e) =>
              setSaringan((s) => ({ ...s, jenis: e.target.value as SaringanNotifikasi["jenis"] }))
            }
            className="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-800 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)] dark:text-[var(--color-ink)]"
          >
            <option value="semua">{t("notif.semua")}</option>
            {URUTAN_JENIS.map((jenis) => (
              <option key={jenis} value={jenis}>
                {t(INFO_JENIS[jenis].kunci)}
              </option>
            ))}
          </select>
        </label>

        {apps.length > 0 ? (
          <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-[var(--color-muted)]">
            <span className="font-medium">{t("notif.aplikasi")}</span>
            <select
              value={saringan.app}
              onChange={(e) => setSaringan((s) => ({ ...s, app: e.target.value }))}
              className="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-800 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)] dark:text-[var(--color-ink)]"
            >
              <option value="">{t("notif.semuaAplikasi")}</option>
              {apps.map((app) => (
                <option key={app} value={app}>
                  {app}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-[var(--color-muted)]">
          <input
            type="checkbox"
            checked={saringan.gagalSaja}
            onChange={(e) => setSaringan((s) => ({ ...s, gagalSaja: e.target.checked }))}
            className="h-4 w-4 rounded border-gray-300"
          />
          <span className="font-medium">{t("notif.gagalSaja")}</span>
        </label>

        <label className="flex flex-1 items-center gap-2 text-xs text-gray-600 dark:text-[var(--color-muted)]">
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          <input
            type="search"
            value={saringan.kata}
            onChange={(e) => setSaringan((s) => ({ ...s, kata: e.target.value }))}
            placeholder={t("notif.cari")}
            className="w-full rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-800 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)] dark:text-[var(--color-ink)]"
          />
        </label>
      </div>

      {tersaring.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-gray-300 p-10 text-center dark:border-[var(--color-line)]">
          <SearchX className="h-6 w-6 text-gray-400 dark:text-[var(--color-muted)]" aria-hidden="true" />
          <p className="text-sm text-gray-600 dark:text-[var(--color-muted)]">
            {adaSaringan ? t("notif.kosongSaring") : t("notif.kosong")}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {tersaring.map((item, idx) => {
            const info = INFO_JENIS[item.jenis];
            const hasil = HASIL_TONE[item.hasil];
            // Feed datang urut waktu, jadi pemisah hari cukup dipasang saat hari
            // kejadian berbeda dari kejadian sebelumnya.
            const hari = hariLokal(item.ts, Date.now());
            const hariSebelumnya =
              idx > 0 ? hariLokal(tersaring[idx - 1].ts, Date.now()) : null;
            const labelHari =
              hari === null || hariSebelumnya?.kunci === hari.kunci
                ? null
                : hari.selisihHari === 0
                  ? t("notif.hariIni")
                  : hari.selisihHari === 1
                    ? t("notif.kemarin")
                    : tanggalPanjang(item.ts, bahasa);
            return (
              <Fragment key={item.id}>
                {labelHari ? (
                  <li
                    data-testid="notif-pemisah-hari"
                    className="flex items-center gap-3 pt-2 first:pt-0"
                  >
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-[var(--color-muted)]">
                      {labelHari}
                    </span>
                    <span aria-hidden="true" className="h-px flex-1 bg-gray-200 dark:bg-[var(--color-line)]" />
                  </li>
                ) : null}
                <li
                className="flex items-start gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-[#2E406B] dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)]">
                  <info.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={info.tone}>{t(info.kunci)}</Badge>
                    {hasil ? <Badge tone={hasil.tone}>{t(hasil.kunci)}</Badge> : null}
                    {item.app ? (
                      // Chip sendiri, bukan teks abu: sebelumnya menyatu dengan badge
                      // status sehingga terbaca sebagai bagiannya. Kelas sama dengan
                      // chip nama app di papan lingkungan.
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[11px] text-muted dark:bg-[var(--bg-sidebar)]">
                        {item.app}
                      </span>
                    ) : null}
                    {/* Waktu rata kanan: semua kartu berbagi satu kolom waktu, jadi
                        feed bisa dipindai kronologis tanpa membaca tiap baris. */}
                    <span className="ml-auto shrink-0 text-xs text-gray-500 dark:text-[var(--color-muted)]">
                      {relativeTime(item.ts, Date.now(), bahasa)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-medium text-gray-900 dark:text-[var(--color-ink)]">
                    {item.judul}
                  </p>
                  {item.detail ? (
                    <p className="mt-0.5 text-xs text-gray-600 dark:text-[var(--color-muted)]">
                      {item.detail}
                    </p>
                  ) : null}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-[var(--color-muted)]">
                    {item.pelaku ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-100 text-[10px] font-semibold text-gray-600 dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)]">
                          {inisial(item.pelaku)}
                        </span>
                        {item.pelaku}
                      </span>
                    ) : null}
                    <Link
                      href={item.tautan}
                      className="ml-auto shrink-0 whitespace-nowrap rounded border border-gray-200 px-2 py-0.5 font-medium text-[#2E406B] hover:bg-gray-50 dark:border-[var(--color-line)] dark:text-[var(--color-ink)] dark:hover:bg-[var(--bg-sidebar)]"
                    >
                      {t("notif.buka")}
                    </Link>
                  </div>
                </div>
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}

      {/* Rute hanya mengirim kejadian terbaru; tanpa catatan ini pembaca bisa
          menyimpulkan feed-nya memang cuma segitu. */}
      {items.length > 0 ? (
        <p className="text-xs text-gray-500 dark:text-[var(--color-muted)]">
          {tf("notif.batas", { n: items.length })}
        </p>
      ) : null}
    </div>
  );
}
