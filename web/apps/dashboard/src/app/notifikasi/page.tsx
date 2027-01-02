"use client";

import { AlertCircle, Bell } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSinkronHalaman } from "@/components/app-shell";
import { useBahasa } from "@/components/bahasa-provider";
import { DaftarNotifikasi } from "@/components/notifikasi/daftar-notifikasi";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import type { NotifikasiPayload } from "@autore/contracts";
import {
  catatSudahDibaca,
  fetchNotifikasi,
  hitungBelumDibaca,
} from "@/lib/notifikasi-client";

export default function NotifikasiPage() {
  const { t, tf } = useBahasa();
  const [payload, setPayload] = useState<NotifikasiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  // Pesan server dipakai apa adanya; cadangan diterjemahkan saat render.
  const [error, setError] = useState<{ pesan: string } | null>(null);
  const [baru, setBaru] = useState(0);

  const terapkan = useCallback((data: NotifikasiPayload) => {
    // Hitung dulu sebelum cap waktu baru dicatat; sesudah itu angkanya nol.
    setBaru(hitungBelumDibaca(data.items, data.terakhir_dibaca ?? ""));
    setPayload(data);
    void catatSudahDibaca(data.items[0]?.ts ?? data.generated_at);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      terapkan(await fetchNotifikasi());
    } catch (err) {
      setError({ pesan: err instanceof Error ? err.message : "" });
    } finally {
      setLoading(false);
    }
  }, [terapkan]);

  /** Penarik tombol Sync topbar: menyegarkan feed tanpa mengosongkan layar. */
  const sinkron = useCallback(async () => {
    try {
      terapkan(await fetchNotifikasi());
      setError(null);
      return true;
    } catch (err) {
      setError({ pesan: err instanceof Error ? err.message : "" });
      return false;
    }
  }, [terapkan]);
  useSinkronHalaman(sinkron);

  useEffect(() => {
    let aktif = true;
    fetchNotifikasi()
      .then((data) => {
        if (aktif) {
          terapkan(data);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (aktif) {
          setError({ pesan: err instanceof Error ? err.message : "" });
          setLoading(false);
        }
      });
    return () => {
      aktif = false;
    };
  }, [terapkan]);

  const ringkas = payload?.ringkas;

  return (
    <div className="space-y-0">
      <PageTabHeader title={t("notif.judul")} description={t("notif.deskripsi")} icon={Bell} />

      <div className="rounded-b-xl sm:rounded-b-2xl bg-white p-5 sm:p-6 pt-4 dark:bg-[var(--bg-canvas)]">
        {error ? (
          <div className="mb-4 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-300" />
            <div className="text-sm">
              <p className="font-semibold">{t("notif.gagalJudul")}</p>
              <p className="mt-1 text-xs text-rose-700 dark:text-rose-200">
                {error.pesan || t("notif.gagalUmum")}
              </p>
              <button
                type="button"
                onClick={loadData}
                className="mt-3 rounded border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:bg-transparent dark:text-rose-200 dark:hover:bg-rose-950"
              >
                {t("notif.cobaLagi")}
              </button>
            </div>
          </div>
        ) : null}

        {loading && !error ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="flex items-start gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]"
              >
                <div className="h-9 w-9 shrink-0 animate-pulse rounded-lg bg-gray-200 dark:bg-[var(--bg-sidebar)]" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-1/3 animate-pulse rounded bg-gray-200 dark:bg-[var(--bg-sidebar)]" />
                  <div className="h-3 w-1/4 animate-pulse rounded bg-gray-100 dark:bg-[var(--bg-sidebar)]" />
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {!loading && !error && payload ? (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-[var(--color-muted)]">
              <span className="rounded-md bg-gray-100 px-2 py-1 font-medium dark:bg-[var(--bg-sidebar)]">
                {(ringkas?.gagal ?? 0) > 0
                  ? tf("notif.ringkas", {
                      total: ringkas?.hari_ini ?? 0,
                      gagal: ringkas?.gagal ?? 0,
                      naik: ringkas?.versi_naik ?? 0,
                    })
                  : (ringkas?.hari_ini ?? 0) === 0 && payload.items.length > 0
                    ? // Nol aktivitas hari ini, tapi daftar di bawah tetap menampilkan
                      // riwayat lama — "tidak ada yang gagal hari ini" saja kebaca
                      // bertentangan dengan kartu Gagal kemarin.
                      tf("notif.ringkasSepi", { n: payload.items.length })
                    : tf("notif.ringkasAman", { total: ringkas?.hari_ini ?? 0 })}
              </span>
              {baru > 0 ? (
                <span className="rounded-md bg-rose-100 px-2 py-1 font-medium text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                  {tf("notif.belumDibaca", { n: baru })}
                </span>
              ) : null}
            </div>
            <DaftarNotifikasi items={payload.items} />
          </>
        ) : null}
      </div>
    </div>
  );
}
