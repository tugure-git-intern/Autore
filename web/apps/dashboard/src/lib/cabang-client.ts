import { isCabangPayload, parseApiResponse, type ApiCabangResponse } from "./contracts";
import { sesiBerakhir } from "./sesi-berakhir";

/** Same-origin relative URL; Next rewrites /api/* to the loopback Hono adapter. */
export async function fetchCabang(app: string, signal?: AbortSignal): Promise<ApiCabangResponse> {
  const response = await fetch(`/api/cabang/${encodeURIComponent(app)}`, {
    cache: "no-store",
    signal,
  });
  // 401 = sesi habis, bukan data yang kosong: arahkan ke login sekali.
  if (sesiBerakhir(response)) {
    throw new Error("sesi berakhir; login ulang di dashboard");
  }
  if (!response.ok) {
    throw new Error(`cabang request failed: ${response.status}`);
  }
  return parseApiResponse(await response.json(), isCabangPayload);
}
