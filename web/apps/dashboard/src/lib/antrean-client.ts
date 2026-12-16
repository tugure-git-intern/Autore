import { validateAntreanPayload, type AntreanPayload, type ItemAntrean } from "@autore/contracts";

/** Galat HTTP antrean; `status` dipakai halaman untuk membedakan 403 dari gagal baca. */
export class GalatAntrean extends Error {
  constructor(
    pesan: string,
    readonly status: number,
  ) {
    super(pesan);
    this.name = "GalatAntrean";
  }
}

export async function fetchAntrean(): Promise<AntreanPayload> {
  const res = await fetch("/api/antrean", { cache: "no-store" });
  if (!res.ok) {
    const badan = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new GalatAntrean(badan?.error ?? `HTTP ${res.status}`, res.status);
  }
  const amplop = (await res.json()) as { data?: unknown };
  // Validator fail-closed: bentuk tak dikenal tampil sebagai galat, bukan
  // sebagai kartu kosong yang terlihat seperti "tidak ada yang menunggu".
  return validateAntreanPayload(amplop.data);
}

/**
 * Menandai satu kartu sudah dibuka. Ditembak tanpa menunggu dan kegagalannya
 * ditelan: tanda ini petunjuk, bukan syarat — tautan Pipeline tetap harus jalan
 * walau penanda gagal ditulis. Server yang menentukan nama + waktunya.
 */
export async function tandaiDibuka(
  id: string,
): Promise<Pick<ItemAntrean, "dibuka_oleh" | "dibuka_pada"> | null> {
  try {
    const res = await fetch(`/api/antrean/${encodeURIComponent(id)}/dibuka`, { method: "POST" });
    if (!res.ok) return null;
    const badan = (await res.json()) as { dibuka_oleh?: unknown; dibuka_pada?: unknown };
    if (typeof badan.dibuka_oleh !== "string" || typeof badan.dibuka_pada !== "string") return null;
    return { dibuka_oleh: badan.dibuka_oleh, dibuka_pada: badan.dibuka_pada };
  } catch {
    return null;
  }
}
