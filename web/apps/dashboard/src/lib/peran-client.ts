import { validateDokumenPeran, type DokumenPeran } from "@autore/contracts";
import { pesanGalat } from "./pesan-galat";

/**
 * Hasil pembacaan dokumen peran. "terlarang" dipisahkan dari "gagal" supaya
 * halaman bisa membedakan akun yang tidak berwenang dari server yang rusak.
 */
export type HasilPeran =
  | { jenis: "ada"; dokumen: DokumenPeran }
  | { jenis: "terlarang" }
  | { jenis: "gagal"; pesan: string | null };

/** Satu-satunya tempat alamat dokumen peran ditulis. */
export const ALAMAT_PERAN = "/api/peran";
export const ALAMAT_PERAN_DOCX = "/api/peran.docx";

/**
 * Endpoint dashboard membalas amplop `{ data, stale }`; validator kontrak hanya
 * menerima isinya, jadi amplopnya dibuka dulu — kalau tidak, halaman selalu
 * melaporkan "gagal dimuat" walau API 200.
 */
export async function fetchDokumenPeran(signal?: AbortSignal): Promise<HasilPeran> {
  let res: Response;
  try {
    res = await fetch(ALAMAT_PERAN, { cache: "no-store", signal });
  } catch {
    // Tidak sampai ke server: tidak ada sebab untuk ditampilkan.
    return { jenis: "gagal", pesan: null };
  }
  if (res.status === 403) return { jenis: "terlarang" };
  if (!res.ok) return { jenis: "gagal", pesan: await pesanGalat(res) };
  try {
    const amplop = (await res.json()) as { data?: unknown };
    return { jenis: "ada", dokumen: validateDokumenPeran(amplop.data) };
  } catch (galat) {
    // Balasan tidak sesuai kontrak: itu sebab sungguhan, jangan disamarkan.
    return { jenis: "gagal", pesan: galat instanceof Error ? galat.message : String(galat) };
  }
}
