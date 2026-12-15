"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * Panel yang meluncur dari kanan. Selalu terpasang (bukan dilepas saat tutup)
 * supaya buka DAN tutupnya ikut bergerak. Saat tertutup, latar dan panelnya
 * tidak bisa diklik dan tombol tutupnya keluar dari urutan fokus.
 */
export function Laci({
  buka,
  judul,
  labelTutup,
  onTutup,
  children,
}: {
  buka: boolean;
  judul: string;
  labelTutup: string;
  onTutup: () => void;
  children: ReactNode;
}) {
  const tombol = useRef<HTMLButtonElement>(null);
  const asalFokus = useRef<Element | null>(null);

  useEffect(() => {
    if (!buka) return;
    asalFokus.current = document.activeElement;
    tombol.current?.focus();
    const tekan = (e: KeyboardEvent) => {
      if (e.key === "Escape") onTutup();
    };
    document.addEventListener("keydown", tekan);
    return () => {
      document.removeEventListener("keydown", tekan);
      // Fokus kembali ke pemicunya: tanpa ini fokus hilang ke <body>.
      if (asalFokus.current instanceof HTMLElement) asalFokus.current.focus();
    };
  }, [buka, onTutup]);

  return (
    <div aria-hidden={buka ? undefined : true}>
      <div
        onClick={onTutup}
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-200 ${
          buka ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <section
        role="dialog"
        aria-modal={buka ? "true" : undefined}
        aria-label={judul}
        className={`fixed inset-y-0 right-0 z-50 flex w-[min(32rem,100%)] flex-col border-l border-gray-200 bg-white transition-transform duration-200 ease-out dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] ${
          buka ? "translate-x-0" : "pointer-events-none translate-x-full"
        }`}
      >
        <header className="flex items-center justify-between gap-3 border-b border-gray-200 px-4 py-3 dark:border-[var(--color-line)]">
          <h2 className="text-sm font-semibold text-ink">{judul}</h2>
          <button
            ref={tombol}
            type="button"
            onClick={onTutup}
            aria-label={labelTutup}
            tabIndex={buka ? 0 : -1}
            className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-[var(--color-muted)] dark:hover:bg-[var(--bg-canvas)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
      </section>
    </div>
  );
}
