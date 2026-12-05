import { isApiVersionPayload, parseApiResponse, type ApiVersionResponse } from "./contracts";
import { sesiBerakhir } from "./sesi-berakhir";

/**
 * Same-origin relatif; Next me-rewrite `/api/*` ke adapter Hono di loopback.
 * Angka yang dikembalikan adalah versi biner yang sedang terpasang, jadi tidak
 * perlu build ulang dashboard setiap kali `autore update`.
 */
export async function fetchVersiCli(signal?: AbortSignal): Promise<ApiVersionResponse> {
  const response = await fetch("/api/version", { cache: "no-store", signal });
  // 401 = sesi habis, bukan data yang kosong: arahkan ke login sekali.
  if (sesiBerakhir(response)) {
    throw new Error("sesi berakhir; login ulang di dashboard");
  }
  if (!response.ok) {
    throw new Error(`version request failed: ${response.status}`);
  }
  return parseApiResponse(await response.json(), isApiVersionPayload);
}
