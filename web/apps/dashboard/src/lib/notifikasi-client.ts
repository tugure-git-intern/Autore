import {
  validateNotifikasiPayload,
  type JenisNotifikasi,
  type NotifikasiItem,
  type NotifikasiPayload,
} from "@autore/contracts";

/**
 * Klien feed notifikasi: satu endpoint, satu validator kontrak.
 * "Sudah dibaca" disimpan di peramban (bukan tabel baru) — cukup untuk segelintir
 * akun whitelist dan membuat badge otomatis nol saat peramban berganti.
 */

export const KUNCI_TERAKHIR_DIBACA = "autore-notifikasi-terakhir";

/**
 * Kunci catatan kunjungan per akun. Satu peramban sering dipakai beberapa akun
 * (qa lalu admin), dan satu penanda bersama membuat akun kedua kehilangan
 * pekerjaannya secara diam-diam. Tanpa login (render di luar sesi) jatuh ke
 * kunci lama supaya tak ada yang berubah untuk pemanggil anonim.
 */
export function kunciTerakhirDibaca(login: string): string {
  return login === "" ? KUNCI_TERAKHIR_DIBACA : `${KUNCI_TERAKHIR_DIBACA}:${login}`;
}

export async function fetchNotifikasi(signal?: AbortSignal): Promise<NotifikasiPayload> {
  const res = await fetch("/api/notifikasi", {
    method: "GET",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!res.ok) throw new Error(`Gagal memuat notifikasi: HTTP ${res.status}`);
  // API membungkus payload seperti endpoint lain: { data, stale }. Validator
  // menerima bentuk isinya saja, jadi amplopnya dibuka di sini.
  const amplop = (await res.json()) as { data?: unknown };
  return validateNotifikasiPayload(amplop.data);
}

/** Waktu buka terakhir halaman notifikasi; "" berarti belum pernah dibuka. */
export function bacaTerakhirDibaca(login = ""): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(kunciTerakhirDibaca(login)) ?? "";
  } catch {
    return "";
  }
}

export function simpanTerakhirDibaca(ts: string, login = ""): void {
  if (typeof window === "undefined" || ts === "") return;
  try {
    window.localStorage.setItem(kunciTerakhirDibaca(login), ts);
  } catch {
    // Peramban menolak localStorage (mode privat): badge tetap jalan, hanya
    // tidak pernah mengingat. Bukan alasan mematikan halaman.
  }
}

/** Berapa kejadian lebih baru dari kunjungan terakhir. */
export function hitungBelumDibaca(items: NotifikasiItem[], terakhir: string): number {
  if (terakhir === "") return items.length;
  return items.filter((item) => item.ts > terakhir).length;
}

export type SaringanNotifikasi = {
  jenis: JenisNotifikasi | "semua";
  app: string;
  gagalSaja: boolean;
  kata: string;
};

export const SARINGAN_AWAL: SaringanNotifikasi = {
  jenis: "semua",
  app: "",
  gagalSaja: false,
  kata: "",
};

export function filterNotifikasi(
  items: NotifikasiItem[],
  saringan: SaringanNotifikasi,
): NotifikasiItem[] {
  const kata = saringan.kata.trim().toLowerCase();
  return items.filter((item) => {
    if (saringan.jenis !== "semua" && item.jenis !== saringan.jenis) return false;
    if (saringan.app !== "" && item.app !== saringan.app) return false;
    if (saringan.gagalSaja && item.hasil !== "gagal") return false;
    if (kata === "") return true;
    return `${item.judul} ${item.detail} ${item.app} ${item.pelaku}`.toLowerCase().includes(kata);
  });
}

/** Aplikasi yang muncul di feed, terurut; dipakai pilihan filter. */
export function daftarAppNotifikasi(items: NotifikasiItem[]): string[] {
  return [...new Set(items.map((item) => item.app).filter((app) => app !== ""))].sort();
}
