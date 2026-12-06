"use client";

import { useEffect, useState } from "react";
import type { FoldResult } from "@autore/contracts";
import { useCurrentUser } from "./app-shell";
import { fetchReleases } from "@/lib/releases-client";
import { ReleaseEnvironmentBoard } from "./release-environment-board";
import { useBahasa } from "./bahasa-provider";

/**
 * Panel read-only untuk Fase 2A. Pipeline auto-deploy setelah gate; panel ini
 * hanya menampilkan fakta yang dicatat pipeline, plus tombol approval untuk
 * role qa ke atas (penegakan sebenarnya di API).
 */
export function ReleasePanel({ appId, appName }: { appId: string; appName: string }) {
  const [data, setData] = useState<FoldResult | null>(null);
  const { role } = useCurrentUser();
  const { t } = useBahasa();

  useEffect(() => {
    const kontrol = new AbortController();
    fetchReleases(appId, kontrol.signal)
      .then((hasil) => setData(hasil.data))
      .catch(() => setData(null));
    return () => kontrol.abort();
  }, [appId]);

  if (!data) return null;

  // Aplikasi yang baru dibuat belum punya rilis sama sekali. Tampilkan ajakan
  // push pertama, bukan papan environment kosong yang terlihat seperti
  // permintaan persetujuan.
  if (data.releases.length === 0) {
    return (
      <section
        data-testid="release-panel-kosong"
        className="rounded-lg border border-dashed border-gray-300 bg-white p-5 dark:border-[#50638b] dark:bg-[#353b43] dark:text-[#DDE0E5]"
      >
        <p className="font-medium">{t("rilis.menungguKodePertama")}</p>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-300">
          {t("rilis.menungguKodePertamaBantuan")}
        </p>
      </section>
    );
  }

  return (
    <section data-testid="release-panel" className="space-y-2">
      <ReleaseEnvironmentBoard
        appName={appName}
        role={role ?? null}
        releases={data.releases}
        environments={data.environments}
        deployments={data.deployments}
      />
    </section>
  );
}
