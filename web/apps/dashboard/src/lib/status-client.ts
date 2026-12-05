import { isDashboardStatus, parseApiResponse, type ApiStatusResponse } from "./contracts";
import { sesiBerakhir } from "./sesi-berakhir";

/** Same-origin relative URL; Next rewrites /api/* to the loopback Hono adapter. */
export async function fetchDashboardStatus(signal?: AbortSignal): Promise<ApiStatusResponse> {
  const response = await fetch("/api/status", { cache: "no-store", signal });
  // 401 = sesi habis, bukan data yang kosong: arahkan ke login sekali.
  if (sesiBerakhir(response)) {
    throw new Error("sesi berakhir; login ulang di dashboard");
  }
  if (!response.ok) {
    throw new Error(`status request failed: ${response.status}`);
  }
  return parseApiResponse(await response.json(), isDashboardStatus);
}