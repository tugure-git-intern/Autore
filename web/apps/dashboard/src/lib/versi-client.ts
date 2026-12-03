import { isApiVersionPayload, parseApiResponse, type ApiVersionResponse } from "./contracts";

/**
 * Same-origin relatif; Next me-rewrite `/api/*` ke adapter Hono di loopback.
 * Angka yang dikembalikan adalah versi biner yang sedang terpasang, jadi tidak
 * perlu build ulang dashboard setiap kali `autore update`.
 */
export async function fetchVersiCli(signal?: AbortSignal): Promise<ApiVersionResponse> {
  const response = await fetch("/api/version", { cache: "no-store", signal });
  if (!response.ok) {
    throw new Error(`version request failed: ${response.status}`);
  }
  return parseApiResponse(await response.json(), isApiVersionPayload);
}
