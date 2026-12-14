import { validateKerjaPayload, type KerjaPayload } from "@autore/contracts";

/**
 * Hasil pembacaan rekap kerja. "terlarang" dipisahkan dari "gagal" supaya
 * halaman bisa membedakan akun tanpa wewenang dari server yang rusak.
 */
export type HasilKerja =
  | { jenis: "ada"; kerja: KerjaPayload }
  | { jenis: "terlarang" }
  | { jenis: "gagal"; pesan: string };

/** Satu-satunya tempat alamat rekap kerja ditulis. */
export const ALAMAT_KERJA = "/api/kerja";

/**
 * Endpoint membalas amplop `{ data, stale }`; validator kontrak hanya menerima
 * isinya, jadi amplopnya dibuka dulu — kalau tidak, halaman selalu melaporkan
 * "gagal dimuat" walau API membalas 200.
 */
export async function fetchKerja(signal?: AbortSignal): Promise<HasilKerja> {
  try {
    const res = await fetch(ALAMAT_KERJA, { cache: "no-store", signal });
    if (res.status === 403) return { jenis: "terlarang" };
    if (!res.ok) return { jenis: "gagal", pesan: `HTTP ${res.status}` };
    const amplop = (await res.json()) as { data?: unknown };
    return { jenis: "ada", kerja: validateKerjaPayload(amplop.data) };
  } catch (galat) {
    return { jenis: "gagal", pesan: galat instanceof Error ? galat.message : String(galat) };
  }
}
