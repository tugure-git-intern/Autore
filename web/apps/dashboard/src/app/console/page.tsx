"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Pause, Play, RefreshCw, ShieldCheck, Terminal } from "lucide-react";
import type { ConsoleBaris } from "@autore/contracts";
import { useCurrentUser, useSinkronHalaman, useStatus } from "@/components/app-shell";
import { useBahasa } from "@/components/bahasa-provider";
import { ConsoleLog } from "@/components/console/console-log";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import {
  BARIS_KONSOL,
  GalatKonsol,
  JEDA_KONSOL_MS,
  UNIT_KONSOL,
  fetchConsole,
  menambah,
} from "@/lib/console-client";

/**
 * Console Log: keluaran baca-saja dari apa pun yang Autore jalankan di server.
 * Halaman ini menjaga dirinya sendiri (non-admin diblokir sebelum log dimuat),
 * tapi penegakan sebenarnya ada di API: `/api/console` butuh role admin dan
 * hanya melayani GET — tidak ada tombol yang menjalankan perintah.
 */
export default function ConsolePage() {
  const { t, tf } = useBahasa();
  const { role } = useCurrentUser();
  const { state } = useStatus();
  const [sumber, setSumber] = useState("sistem");
  const [baris, setBaris] = useState<ConsoleBaris[]>([]);
  const [jalan, setJalan] = useState(true);
  // Pesan server dipakai apa adanya; cadangan diterjemahkan saat render.
  const [galat, setGalat] = useState<{ pesan: string } | null>(null);
  const offset = useRef(0);
  const [picu, setPicu] = useState(0);

  const apps = useMemo(
    () => (state?.data.applications ?? []).map((aplikasi) => aplikasi.id),
    [state],
  );

  const gantiSumber = useCallback((baru: string) => {
    offset.current = 0;
    setBaris([]);
    setGalat(null);
    setJalan(true);
    setSumber(baru);
  }, []);

  const muatUlang = useCallback(() => {
    offset.current = 0;
    setBaris([]);
    setGalat(null);
    setJalan(true);
    setPicu((n) => n + 1);
  }, []);

  // Topbar Sync menarik halaman ini juga, seperti halaman lain.
  const sinkron = useCallback(async () => {
    muatUlang();
    return true;
  }, [muatUlang]);
  useSinkronHalaman(sinkron);

  useEffect(() => {
    if (role !== "admin" || !jalan) return;
    const kontrol = new AbortController();
    let pewaktu: ReturnType<typeof setTimeout> | undefined;

    const tarik = async () => {
      try {
        const muatan = await fetchConsole(sumber, offset.current, kontrol.signal);
        // Build punya offset: tambahkan yang baru. Sumber proses mengirim ekor
        // terbaru tanpa offset: ganti isinya supaya tidak menumpuk salinan.
        setBaris((lama) => (menambah(sumber) ? [...lama, ...muatan.baris] : muatan.baris));
        offset.current = muatan.mulaiBerikutnya;
        setGalat(null);
        pewaktu = setTimeout(() => void tarik(), JEDA_KONSOL_MS);
      } catch (err) {
        if (kontrol.signal.aborted) return;
        // Gagal sekali = berhenti mengikuti: menembak terus hanya membanjiri
        // server tanpa memberi informasi baru.
        setJalan(false);
        setGalat({
          pesan:
            err instanceof GalatKonsol && err.status === 403
              ? t("konsol.ditolakIsi")
              : err instanceof Error
                ? err.message
                : "",
        });
      }
    };

    void tarik();
    return () => {
      kontrol.abort();
      if (pewaktu) clearTimeout(pewaktu);
    };
    // `picu` hanya penanda agar Sync topbar memulai ulang ikutan.
  }, [sumber, jalan, role, picu, t]);

  if (role !== "admin") {
    return (
      <main className="flex min-h-[60vh] items-center justify-center px-4">
        <section className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-6 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]">
          <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-ink">
            <ShieldCheck className="h-5 w-5 text-red-600 dark:text-red-300" aria-hidden="true" />
            {t("konsol.ditolakJudul")}
          </h1>
          <p className="mt-2 text-sm text-muted">{t("konsol.ditolakIsi")}</p>
        </section>
      </main>
    );
  }

  return (
    <div className="space-y-0">
      <PageTabHeader
        title={t("konsol.judul")}
        description={t("konsol.deskripsi")}
        icon={Terminal}
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setJalan((j) => !j)}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)] dark:hover:bg-[var(--bg-canvas)]"
            >
              {jalan ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {jalan ? t("konsol.jeda") : t("konsol.lanjutkan")}
            </button>
            <button
              type="button"
              onClick={muatUlang}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)] dark:hover:bg-[var(--bg-canvas)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t("konsol.muatUlang")}
            </button>
          </div>
        }
      />

      <div className="rounded-b-xl bg-white p-5 pt-4 dark:bg-[var(--bg-canvas)] sm:rounded-b-2xl sm:p-6">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <label className="text-xs font-medium text-gray-600 dark:text-[var(--color-muted)]">
            {t("konsol.sumber")}
            <select
              aria-label={t("konsol.sumber")}
              value={sumber}
              onChange={(e) => gantiSumber(e.target.value)}
              className="mt-1 block w-full min-w-[16rem] rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-normal text-gray-800 dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)]"
            >
              <option value="sistem">{t("konsol.sistem")}</option>
              <optgroup label={t("konsol.grupBuild")}>
                {apps.map((app) => (
                  <option key={`build-${app}`} value={`build:${app}`}>
                    {`build:${app}`}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t("konsol.grupApp")}>
                {apps.map((app) => (
                  <option key={`app-${app}`} value={`app:${app}`}>
                    {`app:${app}`}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t("konsol.grupLayanan")}>
                {UNIT_KONSOL.map((unit) => (
                  <option key={`layanan-${unit}`} value={`layanan:${unit}`}>
                    {`layanan:${unit}`}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <p className="text-xs text-gray-500 dark:text-[var(--color-muted)]">
            {jalan
              ? tf("konsol.polling", { n: Math.round(JEDA_KONSOL_MS / 1000) })
              : t("konsol.mati")}
          </p>
        </div>

        {galat ? (
          <div className="mb-3 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-300" />
            <div className="text-sm">
              <p className="font-semibold">{t("konsol.gagalJudul")}</p>
              <p className="mt-1 text-xs text-rose-700 dark:text-rose-200">
                {galat.pesan || t("konsol.gagalUmum")}
              </p>
              <button
                type="button"
                onClick={muatUlang}
                className="mt-3 rounded border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:bg-transparent dark:text-rose-200 dark:hover:bg-rose-950"
              >
                {t("konsol.cobaLagi")}
              </button>
            </div>
          </div>
        ) : null}

        <ConsoleLog baris={baris} kosong={t("konsol.kosong")} />

        {/* Rute hanya mengirim baris terakhir tiap permintaan; tanpa catatan ini
            pembaca bisa menyimpulkan log-nya memang cuma segitu. */}
        <p className="mt-2 text-xs text-gray-500 dark:text-[var(--color-muted)]">
          {tf("konsol.batas", { n: BARIS_KONSOL })}
        </p>
      </div>
    </div>
  );
}
