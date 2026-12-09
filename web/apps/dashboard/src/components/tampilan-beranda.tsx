"use client";

import { EyeOff, Plus } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useBahasa } from "@/components/bahasa-provider";
import type { KunciTerjemah } from "@/lib/i18n";
import { Card } from "./ui/card";

/**
 * On/off blok beranda ala Console: tombol pensil -> mode atur -> tiap blok bisa
 * disembunyikan, dan yang disembunyikan bisa dimunculkan lagi dari "Tambah blok".
 *
 * Yang disimpan adalah daftar yang DISEMBUNYIKAN, bukan yang tampil: blok baru
 * di masa depan otomatis terlihat tanpa perlu menyentuh data pengguna lama.
 *
 * Saat tidak mengatur, `BlokBeranda` tidak membungkus apa pun (`<>{children}</>`)
 * supaya DOM beranda tetap sama seperti sebelum fitur ini ada — spec E2E yang
 * mengukur geometri tidak terpengaruh.
 */

export const KUNCI_BLOK = "autore:beranda-blok";

export type IdBlok = "kpi" | "pipeline" | "grafik" | "kegiatan" | "aplikasi";

export const DAFTAR_BLOK: readonly { id: IdBlok; kunci: KunciTerjemah }[] = [
  { id: "kpi", kunci: "beranda.blokKpi" },
  { id: "pipeline", kunci: "beranda.blokPipeline" },
  { id: "grafik", kunci: "beranda.blokGrafik" },
  { id: "kegiatan", kunci: "beranda.blokKegiatan" },
  { id: "aplikasi", kunci: "beranda.blokAplikasi" },
];

const ID_SAH = new Set<string>(DAFTAR_BLOK.map((b) => b.id));

/**
 * Tampilan "semua blok, tidak sedang mengatur". Dipakai saat komponen dirender
 * tanpa memori tampilan (mis. di tes komponen), jadi perilakunya sama seperti
 * sebelum tombol Customize ada.
 */
export const TAMPILAN_DIAM: TampilanBeranda = {
  tersembunyi: new Set<IdBlok>(),
  mengatur: false,
  mulai: () => {},
  selesai: () => {},
  toggle: () => {},
  tampilkanSemua: () => {},
};

/** Isi localStorage bisa rusak atau dari versi lama: yang tak dikenal dibuang. */
export function bacaTersembunyi(mentah: string | null): Set<IdBlok> {
  if (!mentah) return new Set();
  try {
    const nilai: unknown = JSON.parse(mentah);
    if (!Array.isArray(nilai)) return new Set();
    return new Set(nilai.filter((id): id is IdBlok => typeof id === "string" && ID_SAH.has(id)));
  } catch {
    return new Set();
  }
}

export type TampilanBeranda = {
  tersembunyi: ReadonlySet<IdBlok>;
  mengatur: boolean;
  mulai: () => void;
  selesai: () => void;
  toggle: (id: IdBlok) => void;
  tampilkanSemua: () => void;
};

export function useTampilanBeranda(): TampilanBeranda {
  const [tersembunyi, setTersembunyi] = useState<ReadonlySet<IdBlok>>(() => new Set());
  const [mengatur, setMengatur] = useState(false);

  // Dibaca di efek, bukan saat render: server tidak punya localStorage, jadi
  // render pertama harus sama di kedua sisi.
  useEffect(() => {
    setTersembunyi(bacaTersembunyi(window.localStorage.getItem(KUNCI_BLOK)));
  }, []);

  const tulis = useCallback((baru: Set<IdBlok>) => {
    setTersembunyi(baru);
    try {
      if (baru.size === 0) window.localStorage.removeItem(KUNCI_BLOK);
      else window.localStorage.setItem(KUNCI_BLOK, JSON.stringify([...baru]));
    } catch {
      // localStorage penuh/diblokir: pilihan tetap berlaku selama sesi ini.
    }
  }, []);

  const toggle = useCallback(
    (id: IdBlok) => {
      const baru = new Set(tersembunyi);
      if (baru.has(id)) baru.delete(id);
      else baru.add(id);
      tulis(baru);
    },
    [tersembunyi, tulis],
  );

  return {
    tersembunyi,
    mengatur,
    mulai: useCallback(() => setMengatur(true), []),
    selesai: useCallback(() => setMengatur(false), []),
    toggle,
    tampilkanSemua: useCallback(() => tulis(new Set()), [tulis]),
  };
}

/** Blok beranda: tidak dirender kalau disembunyikan; dibungkus hanya saat mengatur. */
export function BlokBeranda({
  id,
  judul,
  tampilan,
  children,
}: {
  id: IdBlok;
  judul: string;
  tampilan: TampilanBeranda;
  children: ReactNode;
}) {
  const { tf } = useBahasa();

  if (tampilan.tersembunyi.has(id)) return null;
  if (!tampilan.mengatur) return <>{children}</>;

  return (
    <div
      data-blok={id}
      className="relative rounded-xl border border-dashed border-[#2E406B]/50 dark:border-[#93a8d4]/50"
    >
      <button
        type="button"
        onClick={() => tampilan.toggle(id)}
        aria-label={tf("beranda.sembunyikanBlok", { blok: judul })}
        title={tf("beranda.sembunyikanBlok", { blok: judul })}
        className="absolute -top-3 right-3 z-10 rounded-md border border-gray-300 bg-white p-1.5 text-ink shadow-sm hover:border-[#2E406B] dark:border-[#50638b] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)] dark:hover:border-[#93a8d4]"
      >
        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {children}
    </div>
  );
}

/** Hanya hidup di mode atur: mengembalikan blok yang sedang disembunyikan. */
export function PanelTambahBlok({ tampilan }: { tampilan: TampilanBeranda }) {
  const { t, tf } = useBahasa();

  if (!tampilan.mengatur) return null;

  const tersembunyi = DAFTAR_BLOK.filter((b) => tampilan.tersembunyi.has(b.id));

  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("beranda.tambahBlok")}
        </span>
        {tersembunyi.length === 0 ? (
          <span className="text-xs text-muted">{t("beranda.semuaBlokTampil")}</span>
        ) : (
          tersembunyi.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => tampilan.toggle(b.id)}
              aria-label={tf("beranda.tampilkanBlok", { blok: t(b.kunci) })}
              className="h-8 rounded-md border border-gray-200 px-3 text-xs font-medium hover:bg-gray-50 dark:border-[var(--color-line)] dark:hover:bg-[var(--bg-sidebar)]"
            >
              {t(b.kunci)}
            </button>
          ))
        )}
        <button
          type="button"
          onClick={tampilan.tampilkanSemua}
          className="ml-auto h-8 rounded-md border border-gray-200 px-3 text-xs font-medium hover:bg-gray-50 dark:border-[var(--color-line)] dark:hover:bg-[var(--bg-sidebar)]"
        >
          {t("beranda.tampilkanSemua")}
        </button>
      </div>
    </Card>
  );
}
