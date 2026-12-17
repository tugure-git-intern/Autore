import { validateBuktiRilis, type BuktiRilis } from "@autore/contracts";
import { pesanGalat } from "./pesan-galat";

/**
 * Hasil pembacaan bukti rilis. Tiga keadaan dibedakan supaya halaman bisa
 * membedakan "rilis tidak ada" (404) dari "server/CLI gagal".
 */
export type HasilBukti =
  | { jenis: "ada"; bukti: BuktiRilis }
  | { jenis: "tidak-ada" }
  | { jenis: "gagal"; pesan: string | null };

/** Alamat data mentah (JSON) untuk satu rilis. Dipakai pembaca halaman. */
export function alamatBukti(app: string, idRilis: string): string {
  return `/api/releases/${encodeURIComponent(idRilis)}/bukti?app=${encodeURIComponent(app)}`;
}

/**
 * Alamat halaman bukti yang dibaca manusia. Tombol di panel rilis menunjuk ke
 * sini: yang dibutuhkan saat audit adalah dokumennya, bukan JSON mentah.
 * Endpoint `alamatBukti` tetap hidup untuk konsumen mesin.
 */
export function alamatHalamanBukti(app: string, idRilis: string): string {
  return `/bukti-rilis?app=${encodeURIComponent(app)}&release=${encodeURIComponent(idRilis)}`;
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
  let res: Response;
  try {
    res = await fetch(alamatBukti(app, idRilis), { cache: "no-store", signal });
  } catch {
    // Tidak sampai ke server: tidak ada sebab untuk ditampilkan.
    return { jenis: "gagal", pesan: null };
  }
  if (res.status === 404) return { jenis: "tidak-ada" };
  if (!res.ok) return { jenis: "gagal", pesan: await pesanGalat(res) };
  try {
    const amplop = (await res.json()) as { data?: unknown };
    return { jenis: "ada", bukti: validateBuktiRilis(amplop.data) };
  } catch (galat) {
    // Balasan tidak sesuai kontrak: itu sebab sungguhan, jangan disamarkan.
    return { jenis: "gagal", pesan: galat instanceof Error ? galat.message : String(galat) };
  }
}
