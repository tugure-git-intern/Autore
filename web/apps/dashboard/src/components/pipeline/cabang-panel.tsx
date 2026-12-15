"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { useBahasa } from "@/components/bahasa-provider";
import { StatusBadge, type AppStatus } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { fetchCabang } from "@/lib/cabang-client";
import type { CabangPayload, CabangStatus } from "@/lib/contracts";
import { relativeTime } from "@/lib/format";

/** Status build cabang memakai badge yang sama dengan build rilis. */
const PETA: Record<Exclude<CabangStatus, "belum_dibangun">, AppStatus> = {
  passed: "passed",
  failed: "failed",
  running: "running",
  dilewati: "dilewati",
};

/**
 * Build cabang (PR) untuk satu aplikasi. Kartu ini hanya muncul kalau aplikasi
 * punya job cabang, jadi aplikasi lama tidak menampilkan kotak kosong. Isinya
 * sengaja TERPISAH dari perjalanan rilis: build cabang tidak pernah di-deploy.
 */
export function CabangPanel({ app }: { app: string }) {
  const { bahasa, t, tf } = useBahasa();
  const [isi, setIsi] = useState<CabangPayload | null>(null);
  const [gagal, setGagal] = useState(false);

  useEffect(() => {
    const kontrol = new AbortController();
    setGagal(false);
    setIsi(null);
    fetchCabang(app, kontrol.signal)
      .then((hasil) => setIsi(hasil.data))
      .catch(() => {
        if (!kontrol.signal.aborted) setGagal(true);
      });
    return () => kontrol.abort();
  }, [app]);

  if (gagal) {
    return (
      <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">
        {t("cabang.gagal")}
      </p>
    );
  }
  // Tanpa job cabang tidak ada yang perlu ditampilkan.
  if (isi === null || !isi.ada_job) return null;

  return (
    <Card className="p-4">
      <h2 className="text-sm font-medium text-ink">{t("cabang.judul")}</h2>
      <p className="mt-1 text-xs text-muted">{t("cabang.deskripsi")}</p>
      {isi.cabang.length === 0 ? (
        <p className="mt-3 text-sm text-muted">{t("cabang.kosong")}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {isi.cabang.map((baris) => (
            <li
              key={`${baris.nama}#${baris.build}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
            >
              <span className="break-all font-mono text-xs text-ink">{baris.nama}</span>
              {baris.status === "belum_dibangun" ? (
                <Badge tone="gray">{t("cabang.belumDibangun")}</Badge>
              ) : (
                <StatusBadge status={PETA[baris.status]} />
              )}
              <span className="text-xs text-muted">
                {relativeTime(baris.mulai, Date.now(), bahasa)}
              </span>
              {baris.url ? (
                <a
                  href={baris.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline dark:text-blue-300"
                >
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  {tf("cabang.buka", { build: baris.build })}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
