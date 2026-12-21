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

/** Kejadian yang perlu perhatian: gagal, sedang jalan, promosi, atau versi naik. */
export function perluPerhatian(item: NotifikasiItem): boolean {
  if (item.hasil === "gagal" || item.hasil === "jalan") return true;
  if (item.jenis === "promosi") return true;
  return (
    (item.jenis === "versi" || item.jenis === "build") &&
    item.versi_sebelum !== "" &&
    item.versi !== item.versi_sebelum
  );
}

/** Berapa kejadian perlu perhatian yang lebih baru dari kunjungan terakhir. */
export function hitungBelumDibaca(items: NotifikasiItem[], terakhir: string): number {
  return items.filter(
    (item) => perluPerhatian(item) && (terakhir === "" || item.ts > terakhir),
  ).length;
}

export type KelompokRutin = {
  kunci: string;
  app: string;
  jenis: JenisNotifikasi;
  items: NotifikasiItem[];
  terbaru: string;
};

/** Kejadian sukses rutin dikelompokkan per aplikasi + jenis; yang perlu perhatian tidak ikut. */
export function kelompokkanRutin(items: NotifikasiItem[]): KelompokRutin[] {
  const grup = new Map<string, KelompokRutin>();
  for (const item of items) {
    if (perluPerhatian(item)) continue;
    const kunci = `${item.app}:${item.jenis}`;
    const ada = grup.get(kunci);
    if (ada) {
      ada.items.push(item);
      if (item.ts > ada.terbaru) ada.terbaru = item.ts;
    } else {
      grup.set(kunci, {
        kunci,
        app: item.app,
        jenis: item.jenis,
        items: [item],
        terbaru: item.ts,
      });
    }
  }
  const hasil = [...grup.values()];
  for (const kelompok of hasil) {
    kelompok.items.sort((a, b) => b.ts.localeCompare(a.ts));
  }
  return hasil.sort((a, b) => b.terbaru.localeCompare(a.terbaru));
}
