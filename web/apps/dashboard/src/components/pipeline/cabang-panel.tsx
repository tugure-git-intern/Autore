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

const TAUTAN = "inline-flex items-center gap-1 text-xs text-blue-600 hover:underline dark:text-blue-300";

/**
 * Cabang ber-PR untuk satu aplikasi: satu baris per cabang, berisi PR-nya
 * (judul + penulis) supaya QA tahu pekerjaan apa yang sedang direview, bukan
 * cuma "cabang ini hijau". Kartu hanya muncul kalau aplikasi punya job cabang,
 * dan isinya sengaja TERPISAH dari perjalanan rilis: build cabang tidak pernah
 * di-deploy.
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
      <p role="alert" className="text-sm text-red-700 dark:text-red-300">
        {t("cabang.gagal")}
      </p>
    );
  }
  // Tanpa job cabang tidak ada yang perlu ditampilkan.
  if (isi === null || !isi.ada_job) return null;

  return (
    <Card className="min-w-0 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">{t("cabang.judul")}</h2>
        {isi.cabang.length > 0 ? (
          <Badge tone="gray">{tf("cabang.jumlah", { n: isi.cabang.length })}</Badge>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-muted">{t("cabang.deskripsi")}</p>

      {isi.cabang.length === 0 ? (
        <p className="mt-4 text-sm text-muted">{t("cabang.kosong")}</p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-100 dark:divide-[var(--color-line)]">
          {isi.cabang.map((baris) => {
            const pr = baris.pull_request;
            return (
              <li key={baris.nama} className="py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="max-w-full truncate rounded-md bg-gray-100 px-2 py-0.5 font-mono text-xs text-ink dark:bg-[var(--bg-sidebar)]">
                    {baris.nama}
                  </span>
                  {baris.status === "belum_dibangun" ? (
                    <Badge tone="gray">{t("cabang.belumDibangun")}</Badge>
                  ) : (
                    <StatusBadge status={PETA[baris.status]} />
                  )}
                  {baris.build > 0 ? (
                    <span className="text-xs tabular-nums text-muted">{`#${baris.build}`}</span>
                  ) : null}
                  <span aria-hidden="true" className="text-xs text-muted">
                    ·
                  </span>
                  <span className="text-xs text-muted">
                    {relativeTime(baris.mulai, Date.now(), bahasa)}
                  </span>
                </div>

                {pr ? (
                  <p className="mt-2 break-words text-sm text-ink">{pr.judul}</p>
                ) : null}

                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  {pr && pr.penulis ? (
                    <span className="text-xs text-muted">
                      {tf("cabang.oleh", { penulis: pr.penulis })}
                    </span>
                  ) : null}
                  {pr ? (
                    <a href={pr.url} target="_blank" rel="noreferrer" className={TAUTAN}>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      {tf("cabang.pr", { nomor: pr.nomor })}
                    </a>
                  ) : null}
                  {baris.url ? (
                    <a href={baris.url} target="_blank" rel="noreferrer" className={TAUTAN}>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("cabang.buka")}
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
