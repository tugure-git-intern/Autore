import {
  validateNotifikasiPayload,
  type JenisNotifikasi,
  type NotifikasiItem,
  type NotifikasiPayload,
} from "@autore/contracts";
import { pesanGalat } from "./pesan-galat";

/**
 * Klien feed notifikasi: satu endpoint, satu validator kontrak.
 * "Sudah dibaca" disimpan di API (per akun), jadi statusnya ikut akun: dibaca di
 * laptop, di ponsel pun sudah terbaca. Peramban tidak menyimpan apa pun lagi —
 * dulu di sini, dan akibatnya status baca ikut mesin, bukan ikut orang.
 */

/** Kejadian yang membawa cap waktu baca baru dari API; lencana mendengarkannya. */
export const EVENT_DIBACA = "autore:notifikasi-dibaca";

/**
 * Mencatat kunjungan halaman Notifikasi di API. Kegagalan mencatat bukan alasan
 * mematikan halaman: yang hilang hanya pengurangan lencana, dan itu tersusul
 * saat kunjungan berikutnya. Batas laju tulisan juga bisa menolaknya; sama,
 * tidak perlu jadi galat di layar.
 */
export async function catatSudahDibaca(ts: string): Promise<void> {
  if (ts === "") return;
  try {
    const res = await fetch("/api/notifikasi/dibaca", {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ts }),
    });
    if (!res.ok) return;
    // Lencana sidebar menghitung dari cap waktu server; beri tahu ia sekarang
    // juga, bukan menunggu poll berikutnya.
    window.dispatchEvent(new Event(EVENT_DIBACA));
  } catch {
    // Jaringan mati: lencana tetap angka lama, lebih jujur daripada nol palsu.
  }
}

export async function fetchNotifikasi(signal?: AbortSignal): Promise<NotifikasiPayload> {
  const res = await fetch("/api/notifikasi", {
    method: "GET",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!res.ok) throw new Error(await pesanGalat(res, `Gagal memuat notifikasi: HTTP ${res.status}`));
  // API membungkus payload seperti endpoint lain: { data, stale }. Validator
  // menerima bentuk isinya saja, jadi amplopnya dibuka di sini.
  const amplop = (await res.json()) as { data?: unknown };
  return validateNotifikasiPayload(amplop.data);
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
