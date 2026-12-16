/** Waktu dan durasi untuk tabel Recent Runs. Angka yang belum ada jadi "—", bukan nol palsu. */

import { BAHASA_BAWAAN, type Bahasa } from "./i18n";

/** Inggris dan Indonesia beda urutan kata, jadi frasanya dipisah, bukan ditempel. */
const SATUAN_RELATIF = {
  id: { baruSaja: "baru saja", menit: "menit lalu", jam: "jam lalu", hari: "hari lalu" },
  en: { baruSaja: "just now", menit: "min ago", jam: "h ago", hari: "d ago" },
} as const;

export function relativeTime(
  iso: string,
  now: number = Date.now(),
  bahasa: Bahasa = BAHASA_BAWAAN,
): string {
  const waktu = Date.parse(iso);
  if (Number.isNaN(waktu)) return "—";

  const satuan = SATUAN_RELATIF[bahasa];
  const detik = Math.max(0, Math.floor((now - waktu) / 1000));
  if (detik < 60) return satuan.baruSaja;
  if (detik < 3600) return `${Math.floor(detik / 60)} ${satuan.menit}`;
  if (detik < 86_400) return `${Math.floor(detik / 3600)} ${satuan.jam}`;
  return `${Math.floor(detik / 86_400)} ${satuan.hari}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;

  const detik = ms / 1000;
  if (detik < 60) return `${detik.toFixed(1)}s`;

  const menit = Math.floor(detik / 60);
  return `${menit}m ${Math.round(detik - menit * 60)}s`;
}

export type PipelineWaktu = {
  started_at?: string;
  finished_at?: string;
  stage_times?: readonly { id: string; at: string }[];
};

/**
 * Hitung selisih dari finished_at ke started_at di latest_pipeline.
 * Format: "Xm Ys" (misal "1m 45s"). Kosong / belum ada -> "-".
 * started_at fallback ke stage_times[0].at bila belum tersedia di level root.
 */
export function parseLeadTime(
  pipeline?: PipelineWaktu | null,
): { menit: number; detik: number } | null {
  if (!pipeline) return null;
  const mulai = pipeline.started_at ?? pipeline.stage_times?.[0]?.at;
  const selesai = pipeline.finished_at;
  if (!mulai || !selesai) return null;

  const awal = Date.parse(mulai);
  const akhir = Date.parse(selesai);
  if (Number.isNaN(awal) || Number.isNaN(akhir) || akhir < awal) return null;

  const detikTotal = Math.floor((akhir - awal) / 1000);
  return {
    menit: Math.floor(detikTotal / 60),
    detik: detikTotal % 60,
  };
}

export function formatLeadTime(pipeline?: PipelineWaktu | null): string {
  const parsed = parseLeadTime(pipeline);
  if (!parsed) return "-";
  return `${parsed.menit}m ${parsed.detik}s`;
}

export function shortSha(sha: string): string {
  const bersih = sha.trim();
  return bersih ? bersih.slice(0, 7) : "—";
}

/** Avatar kartu: dua huruf pertama nama. Format CLI `Nama <email>`; tanpa nama jadi "?". */
/** "Nama <email>" -> dua baris; email panjang tidak perlu membungkus di tengah kata. */
export function pecahPenulis(penulis: string): { nama: string; surel: string } {
  const cocok = penulis.match(/^(.*?)\s*<(.+)>$/);
  if (cocok === null) return { nama: penulis, surel: "" };
  return { nama: cocok[1].trim() || cocok[2], surel: cocok[2] };
}

export function inisial(nama: string): string {
  const kata = (nama.split("<")[0] ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (kata.length === 0) return "?";
  return kata
    .slice(0, 2)
    .map((k) => k[0])
    .join("")
    .toUpperCase();
}

/** CLI sends "" (never null) for unavailable text. Empty must render as a dash, not as a fake value. */
export function dash(value: string | null | undefined): string {
  return value && value.trim() ? value : "—";
}

/**
 * Kunci hari LOKAL (Y-M-D) + selisih hari dari `now`, untuk memisah feed per hari.
 * Kunci dipakai pembanding antar kejadian; `selisihHari` memberi tahu pemanggil
 * apakah labelnya "Hari ini"/"Kemarin" atau tanggal panjang.
 */
export function hariLokal(
  iso: string,
  now: number = Date.now(),
): { kunci: string; selisihHari: number } | null {
  const waktu = Date.parse(iso);
  if (Number.isNaN(waktu)) return null;
  const d = new Date(waktu);
  const tengahMalam = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  return {
    kunci: `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`,
    selisihHari: Math.round((tengahMalam(new Date(now)) - tengahMalam(d)) / 86_400_000),
  };
}

/** Tanggal panjang untuk pemisah hari yang lebih tua dari kemarin. */
export function tanggalPanjang(iso: string, bahasa: Bahasa = BAHASA_BAWAAN): string {
  const waktu = Date.parse(iso);
  if (Number.isNaN(waktu)) return "—";
  return new Intl.DateTimeFormat(bahasa === "en" ? "en-GB" : "id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(waktu));
}

/**
 * Format waktu Indonesia memakai titik sebagai pemisah ("16 Des 10.59") sehingga
 * mudah dibaca sebagai desimal. Ubah titik jadi titik dua, tapi HANYA pada pola
 * jam (`10.59`, `11.26.17`) supaya nomor versi seperti `1.0.0` tidak ikut berubah.
 * Karena itu fungsi ini hanya untuk string waktu hasil formatter, bukan teks bebas.
 */
export function rapikanJam(teks: string): string {
  let hasil = teks;
  for (let i = 0; i < hasil.length; i += 1) {
    const kiri = hasil[i - 1] ?? "";
    const kanan = hasil.slice(i + 1, i + 3);
    if (hasil[i] === "." && kiri >= "0" && kiri <= "9" && /^[0-9]{2}$/.test(kanan)) {
      hasil = `${hasil.slice(0, i)}:${hasil.slice(i + 1)}`;
    }
  }
  return hasil;
}
