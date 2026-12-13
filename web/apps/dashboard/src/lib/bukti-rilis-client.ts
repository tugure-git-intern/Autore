import { validateBuktiRilis, type BuktiRilis } from "@autore/contracts";

/**
 * Hasil pembacaan bukti rilis. Tiga keadaan dibedakan supaya halaman bisa
 * membedakan "rilis tidak ada" (404) dari "server/CLI gagal".
 */
export type HasilBukti =
  | { jenis: "ada"; bukti: BuktiRilis }
  | { jenis: "tidak-ada" }
  | { jenis: "gagal"; pesan: string };

/** Satu-satunya tempat alamat bukti ditulis; dipakai halaman dan tautan panel. */
export function alamatBukti(app: string, idRilis: string): string {
  return `/api/releases/${encodeURIComponent(idRilis)}/bukti?app=${encodeURIComponent(app)}`;
}

/**
 * Endpoint dashboard membalas amplop `{ data, stale }`; validator kontrak hanya
 * menerima isinya, jadi amplopnya dibuka dulu — kalau tidak, halaman selalu
 * melaporkan "gagal dimuat" walau API 200.
 */
export async function fetchBuktiRilis(
  app: string,
  idRilis: string,
  signal?: AbortSignal,
): Promise<HasilBukti> {
  try {
    const res = await fetch(alamatBukti(app, idRilis), { cache: "no-store", signal });
    if (res.status === 404) return { jenis: "tidak-ada" };
    if (!res.ok) return { jenis: "gagal", pesan: `HTTP ${res.status}` };
    const amplop = (await res.json()) as { data?: unknown };
    return { jenis: "ada", bukti: validateBuktiRilis(amplop.data) };
  } catch (galat) {
    return { jenis: "gagal", pesan: galat instanceof Error ? galat.message : String(galat) };
  }
}
