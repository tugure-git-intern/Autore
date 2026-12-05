import type { FoldResult } from "@autore/contracts";
import { sesiBerakhir } from "./sesi-berakhir";

export type ReleasesPayload = { data: FoldResult; stale: boolean };

/** Endpoint read-only; tidak ada aksi yang dikirim dari klien. */
export async function fetchReleases(app: string, signal?: AbortSignal): Promise<ReleasesPayload> {
  const response = await fetch(`/api/releases?app=${encodeURIComponent(app)}`, {
    cache: "no-store",
    signal,
  });
  // 401 = sesi habis, bukan data yang kosong: arahkan ke login sekali.
  if (sesiBerakhir(response)) {
    throw new Error("sesi berakhir; login ulang di dashboard");
  }
  if (!response.ok) {
    throw new Error(`releases request failed: ${response.status}`);
  }
  const body = (await response.json()) as ReleasesPayload;
  if (!body || typeof body !== "object" || !body.data) {
    throw new Error("releases response tidak dikenal");
  }
  return body;
}
