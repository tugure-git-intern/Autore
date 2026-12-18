import { validateIsiPerubahan, validateKerjaPayload, type IsiPerubahan, type KerjaPayload } from "@autore/contracts";
import { pesanGalat } from "./pesan-galat";

/**
 * Hasil pembacaan rekap kerja. "terlarang" dipisahkan dari "gagal" supaya
 * halaman bisa membedakan akun tanpa wewenang dari server yang rusak.
 */
export type HasilKerja =
  | { jenis: "ada"; kerja: KerjaPayload }
  | { jenis: "terlarang" }
  | { jenis: "gagal"; pesan: string | null };

/** Satu-satunya tempat alamat rekap kerja ditulis. */
export const ALAMAT_KERJA = "/api/kerja";

/**
 * Endpoint membalas amplop `{ data, stale }`; validator kontrak hanya menerima
 * isinya, jadi amplopnya dibuka dulu — kalau tidak, halaman selalu melaporkan
 * "gagal dimuat" walau API membalas 200.
 */

export async function fetchKerja(signal?: AbortSignal): Promise<HasilKerja> {
  let res: Response;
  try {
    res = await fetch(ALAMAT_KERJA, { cache: "no-store", signal });
  } catch {
    // Tidak sampai ke server: tidak ada sebab untuk ditampilkan.
    return { jenis: "gagal", pesan: null };
  }
  if (res.status === 403) return { jenis: "terlarang" };
  if (!res.ok) return { jenis: "gagal", pesan: await pesanGalat(res) };
  try {
    const amplop = (await res.json()) as { data?: unknown };
    return { jenis: "ada", kerja: validateKerjaPayload(amplop.data) };
  } catch (galat) {
    // Balasan tidak sesuai kontrak: itu sebab sungguhan, jangan disamarkan.
    return { jenis: "gagal", pesan: galat instanceof Error ? galat.message : String(galat) };
  }
}

/**
 * Hasil pembacaan isi perubahan. "kosong" dipisah dari "gagal": commit yang
 * belum ada di salinan repo bukan kerusakan, cuma belum ditarik.
 */
export type HasilIsi =
  | { jenis: "ada"; isi: IsiPerubahan }
  | { jenis: "terlarang" }
  | { jenis: "kosong" }
  | { jenis: "gagal"; pesan: string | null };

/**
 * Isi perubahan satu commit. Alamatnya turunan dari alamat rekap kerja supaya
 * hanya ada satu tempat yang menulis `/api/kerja`.
 */
export async function fetchIsiPerubahan(
  app: string,
  sha: string,
  signal?: AbortSignal,
  path?: string,
): Promise<HasilIsi> {
  const jalur = path ? `&path=${encodeURIComponent(path)}` : "";
  const alamat = `${ALAMAT_KERJA}/isi?app=${encodeURIComponent(app)}&sha=${encodeURIComponent(sha)}${jalur}`;
  let res: Response;
  try {
    res = await fetch(alamat, { cache: "no-store", signal });
  } catch {
    // Tidak sampai ke server: tidak ada sebab untuk ditampilkan.
    return { jenis: "gagal", pesan: null };
  }
  if (res.status === 403) return { jenis: "terlarang" };
  if (res.status === 404) {
    // 404 dari API = commitnya belum ada di salinan repo; 404 berbentuk halaman
    // datang dari dashboard (rewrite Next kurang satu entri). Yang kedua itu
    // kerusakan konfigurasi, jadi jangan menyamar jadi "belum ditarik".
    const tipe = res.headers.get("content-type") ?? "";
    return tipe.includes("application/json")
      ? { jenis: "kosong" }
      : { jenis: "gagal", pesan: "HTTP 404 dari dashboard, bukan dari API" };
  }
  if (!res.ok) return { jenis: "gagal", pesan: await pesanGalat(res) };
  try {
    const amplop = (await res.json()) as { data?: unknown };
    return { jenis: "ada", isi: validateIsiPerubahan(amplop.data) };
  } catch (galat) {
    // Balasan tidak sesuai kontrak: itu sebab sungguhan, jangan disamarkan.
    return { jenis: "gagal", pesan: galat instanceof Error ? galat.message : String(galat) };
  }
}
