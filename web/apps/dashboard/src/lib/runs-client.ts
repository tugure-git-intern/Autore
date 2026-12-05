import { isRunsPayload, parseApiResponse, type ApiRunsResponse } from "./contracts";
import { sesiBerakhir } from "./sesi-berakhir";

/** Same-origin relative URL; Next rewrites /api/* to the loopback Hono adapter. */
export async function fetchRuns(signal?: AbortSignal): Promise<ApiRunsResponse> {
  const response = await fetch("/api/runs", { cache: "no-store", signal });
  // 401 = sesi habis, bukan data yang kosong: arahkan ke login sekali.
  if (sesiBerakhir(response)) {
    throw new Error("sesi berakhir; login ulang di dashboard");
  }
  if (!response.ok) {
    throw new Error(`runs request failed: ${response.status}`);
  }
  return parseApiResponse(await response.json(), isRunsPayload);
}