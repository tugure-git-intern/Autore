"use client";

import type { ConsoleBaris } from "@autore/contracts";

/**
 * Warna per tingkat dihitung CLI, bukan ditebak halaman. Token Tailwind yang
 * sudah dipakai dashboard; "info" sengaja polos supaya baris biasa tidak ramai.
 */
const WARNA: Record<ConsoleBaris["tingkat"], string> = {
  info: "",
  sukses: "text-emerald-600 dark:text-emerald-400",
  peringatan: "text-amber-600 dark:text-amber-400",
  galat: "text-rose-600 dark:text-rose-400",
};

export function ConsoleLog({ baris, kosong }: { baris: ConsoleBaris[]; kosong: string }) {
  // Terbaru di atas: halaman ini untuk memantau, jadi baris paling akhir selalu
  // yang pertama terlihat dan tidak ada scroll yang perlu dikejar.
  const terbalik = [...baris].reverse();

  return (
    <pre
      data-testid="konsol-keluaran"
      className="h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-gray-200 bg-gray-50 p-3 font-mono text-xs leading-relaxed text-gray-800 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)] dark:text-[var(--color-ink)]"
    >
      {terbalik.length === 0 ? (
        <span className="text-gray-500 dark:text-[var(--color-muted)]">{kosong}</span>
      ) : (
        terbalik.map((b, i) => (
          // Indeks aman: isi baris tidak punya state sendiri, jadi pemakaian
          // ulang simpul DOM saat urutan dibalik tidak menyimpan apa pun.
          <div key={i} className={WARNA[b.tingkat]}>
            {b.teks}
          </div>
        ))
      )}
    </pre>
  );
}
