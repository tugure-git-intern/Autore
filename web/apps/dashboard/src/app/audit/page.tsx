"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, FileDown, History } from "lucide-react";
import Link from "next/link";
import { AuditTimeline } from "@/components/audit/audit-timeline";
import { useBahasa } from "@/components/bahasa-provider";
import { useSinkronHalaman } from "@/components/app-shell";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import { BATAS_AUDIT, fetchAuditLog, type AuditEntry } from "@/lib/audit-client";

export default function AuditPage() {
  const { t, tf } = useBahasa();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  // Pesan server dipakai apa adanya; cadangan diterjemahkan saat render.
  const [error, setError] = useState<{ pesan: string } | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAuditLog();
      setEntries(res.data);
    } catch (err) {
      setError({ pesan: err instanceof Error ? err.message : "" });
    } finally {
      setLoading(false);
    }
  };

  /**
   * Penarik untuk tombol Sync topbar: menyegarkan tabel audit tanpa mengosongkan
   * layar (tidak memasang skeleton, tidak menghapus baris yang sudah terbaca).
   */
  const sinkron = useCallback(async () => {
    try {
      const res = await fetchAuditLog();
      setEntries(res.data);
      setError(null);
      return true;
    } catch (err) {
      setError({ pesan: err instanceof Error ? err.message : "" });
      return false;
    }
  }, []);
  useSinkronHalaman(sinkron);

  useEffect(() => {
    let active = true;
    fetchAuditLog()
      .then((res) => {
        if (active) {
          setEntries(res.data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError({ pesan: err instanceof Error ? err.message : "" });
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-0">
      {/* Header Tab Card ala Google Cloud Console */}
      <PageTabHeader
        title={t("audit.judul")}
        description={t("audit.deskripsi")}
        icon={History}
        action={
          // pintu masuk dokumen peran: satu tautan di halaman Audit, bukan item
          // nav baru — halaman ini yang dibuka saat audit bertanya soal peran.
          <Link
            href="/peran"
            className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-[var(--color-line)] dark:bg-transparent dark:text-gray-200 dark:hover:bg-[var(--bg-sidebar)]"
          >
            <FileDown className="h-4 w-4" />
            {t("audit.dokumenPeran")}
          </Link>
        }
      />

      {/* Lembaran Konten Putih yang menyatu tanpa celah */}
      <div className="rounded-b-xl sm:rounded-b-2xl bg-white p-5 sm:p-6 pt-4 dark:bg-[var(--bg-canvas)]">
        {/* State Error */}
        {error ? (
          <div className="mb-4 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-300" />
            <div className="text-sm">
              <p className="font-semibold">{t("audit.gagalJudul")}</p>
              <p className="mt-1 text-xs text-rose-700 dark:text-rose-200">
                {error.pesan || t("audit.gagalUmum")}
              </p>
              <button
                type="button"
                onClick={loadData}
                className="mt-3 rounded border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:bg-transparent dark:text-rose-200 dark:hover:bg-rose-950"
              >
                {t("audit.cobaLagi")}
              </button>
            </div>
          </div>
        ) : null}

        {/* State Loading Skeleton */}
        {loading && !error ? (
          <div className="space-y-4">
            <div className="h-10 w-full animate-pulse rounded-lg bg-gray-200 dark:bg-[var(--bg-sidebar)]" />
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="flex items-start gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]"
                >
                  <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-gray-200 dark:bg-[var(--bg-sidebar)]" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-1/3 animate-pulse rounded bg-gray-200 dark:bg-[var(--bg-sidebar)]" />
                    <div className="h-3 w-1/4 animate-pulse rounded bg-gray-100 dark:bg-[var(--bg-sidebar)]" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Content Loaded */}
        {!loading && !error ? (
          <>
            <AuditTimeline entries={entries} />
            {/* Rute hanya mengirim baris terakhir; tanpa catatan ini pembaca bisa
                menyimpulkan log-nya memang cuma segitu. */}
            {entries.length > 0 ? (
              <p className="mt-2 text-xs text-gray-500 dark:text-[var(--color-muted)]">
                {tf("audit.batas", { n: BATAS_AUDIT })}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
