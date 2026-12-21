"use client";

import type { JenisNotifikasi, NotifikasiItem } from "@autore/contracts";
import {
  ChevronDown,
  ChevronRight,
  Hammer,
  MousePointerClick,
  Rocket,
  Tag,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { useBahasa } from "@/components/bahasa-provider";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { gayaTombol } from "@/components/ui/button";
import { hariLokal, inisial, relativeTime, tanggalPanjang } from "@/lib/format";
import type { Bahasa, KunciTerjemah } from "@/lib/i18n";
import { kelompokkanRutin, perluPerhatian } from "@/lib/notifikasi-client";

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

function kunciTautan(item: NotifikasiItem): KunciTerjemah {
  if (item.tautan === "/audit") return "notif.lihatAudit";
  if (item.tautan === "/applications") return "notif.lihatRilis";
  if (item.jenis === "build") return "notif.lihatBuild";
  return "notif.lihatPipeline";
}

function KartuNotifikasi({
  item,
  t,
  bahasa,
}: {
  item: NotifikasiItem;
  t: (kunci: KunciTerjemah) => string;
  bahasa: Bahasa;
}) {
  const info = INFO_JENIS[item.jenis];
  const hasil = HASIL_TONE[item.hasil];
  return (
    <li className="flex items-start gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]">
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
            <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs text-muted dark:bg-[var(--bg-sidebar)]">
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
        {item.jenis === "build" && item.versi_sebelum && item.versi !== item.versi_sebelum ? (
          <p className="mt-0.5 text-xs text-gray-600 dark:text-[var(--color-muted)]">
            Versi {item.versi_sebelum} → {item.versi}
          </p>
        ) : null}
        {item.pelaku ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-[var(--color-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-100 text-[10px] font-semibold text-gray-600 dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)]">
                {inisial(item.pelaku)}
              </span>
              {item.pelaku}
            </span>
          </div>
        ) : null}
        <div className="mt-2">
          <Link href={item.tautan} className={gayaTombol("secondary")}>
            {t(kunciTautan(item))}
          </Link>
        </div>
      </div>
    </li>
  );
}

export function DaftarNotifikasi({ items }: DaftarNotifikasiProps) {
  const { bahasa, t, tf } = useBahasa();
  const [terbuka, setTerbuka] = useState<string | null>(null);
  const perlu = useMemo(() => items.filter(perluPerhatian), [items]);
  const rutin = useMemo(() => kelompokkanRutin(items), [items]);

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-gray-300 p-10 text-center dark:border-[var(--color-line)]">
        <p className="text-sm text-gray-600 dark:text-[var(--color-muted)]">
          {t("notif.kosong")}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="space-y-2" aria-label={t("notif.perluPerhatian")}>
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-[var(--color-muted)]">
          {t("notif.perluPerhatian")}
        </h2>
        {perlu.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 p-5 text-center dark:border-[var(--color-line)]">
            <p className="text-sm text-gray-600 dark:text-[var(--color-muted)]">
              {t("notif.tidakAdaPerhatian")}
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {perlu.map((item, idx) => {
              // Feed datang urut waktu, jadi pemisah hari cukup dipasang saat hari
              // kejadian berbeda dari kejadian sebelumnya.
              const hari = hariLokal(item.ts, Date.now());
              const hariSebelumnya = idx > 0 ? hariLokal(perlu[idx - 1].ts, Date.now()) : null;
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
                  <KartuNotifikasi item={item} t={t} bahasa={bahasa} />
                </Fragment>
              );
            })}
          </ul>
        )}
      </section>

      {rutin.length > 0 ? (
        <section className="space-y-2" aria-label={t("notif.rutin")}>
          <h2 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-[var(--color-muted)]">
            {t("notif.rutin")}
          </h2>
          <ul className="space-y-2">
            {rutin.map((grup) => {
              const buka = terbuka === grup.kunci;
              const info = INFO_JENIS[grup.jenis];
              const Ikon = info.icon;
              return (
                <li
                  key={grup.kunci}
                  className="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]"
                >
                  <button
                    type="button"
                    aria-expanded={buka}
                    onClick={() => setTerbuka(buka ? null : grup.kunci)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-[#2E406B] dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)]">
                      <Ikon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-gray-900 dark:text-[var(--color-ink)]">
                        {tf("notif.grupRutin", {
                          app: grup.app || t("notif.jenisAksi"),
                          n: grup.items.length,
                          jenis: t(info.kunci),
                        })}
                      </span>
                      <span className="mt-0.5 block text-xs text-gray-500 dark:text-[var(--color-muted)]">
                        {relativeTime(grup.terbaru, Date.now(), bahasa)}
                      </span>
                    </span>
                    {buka ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                    )}
                  </button>
                  {buka ? (
                    <div className="border-t border-gray-100 p-3 dark:border-[var(--color-line)]">
                      <ul className="space-y-2">
                        {grup.items.map((item) => (
                          <KartuNotifikasi key={item.id} item={item} t={t} bahasa={bahasa} />
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {/* Rute hanya mengirim kejadian terbaru; tanpa catatan ini pembaca bisa
          menyimpulkan feed-nya memang cuma segitu. */}
      <p className="text-xs text-gray-500 dark:text-[var(--color-muted)]">
        {tf("notif.batas", { n: items.length })}
      </p>
    </div>
  );
}
