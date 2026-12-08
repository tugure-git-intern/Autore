"use client";

import { useEffect, useRef } from "react";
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
  const kotakRef = useRef<HTMLPreElement | null>(null);

  // Selalu ikut ke bawah: konsol yang berhenti di baris lama tidak berguna.
  // Pengguna bisa menghentikannya lewat tombol Jeda di halaman.
  useEffect(() => {
    const kotak = kotakRef.current;
    if (kotak) kotak.scrollTop = kotak.scrollHeight;
  }, [baris]);

  return (
    <pre
      data-testid="konsol-keluaran"
      className="h-[60vh] overflow-auto rounded-lg border border-gray-200 bg-gray-50 p-3 font-mono text-xs leading-relaxed text-gray-800 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)] dark:text-[var(--color-ink)]"
    >
      {baris.length === 0 ? (
        <span className="text-gray-500 dark:text-[var(--color-muted)]">{kosong}</span>
      ) : (
        baris.map((b, i) => (
          // Indeks aman: baris hanya ditambah di ujung, dan diganti utuh saat
          // sumber berganti — tidak ada penyisipan di tengah.
          <div key={i} className={WARNA[b.tingkat]}>
            {b.teks}
          </div>
        ))
      )}
    </pre>
  );
}
