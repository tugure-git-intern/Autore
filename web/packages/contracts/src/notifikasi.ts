import { hasKeys, isCount, isString } from "./guards";
import type { ReleaseEvent } from "./release-events";
import type { RunsPayload } from "./runs";

/**
 * Feed aktivitas tunggal untuk lonceng notifikasi dashboard.
 *
 * Sumbernya tiga yang sudah ada — riwayat build Jenkins (`runs`), event rilis
 * (`release status`), dan catatan audit tombol dashboard — digabung jadi satu
 * daftar bertimestamp. Tidak ada penyimpanan baru: "sudah dibaca" disimpan di
 * peramban, dan feed dibatasi `BATAS_NOTIFIKASI` kejadian terbaru.
 */
export const JENIS_NOTIFIKASI = ["build", "versi", "promosi", "aksi"] as const;
export type JenisNotifikasi = (typeof JENIS_NOTIFIKASI)[number];

/** "" = tidak berlaku; UI tidak boleh mengarang Sukses/Gagal dari nilai kosong. */
export const HASIL_NOTIFIKASI = ["sukses", "gagal", "jalan", ""] as const;
export type HasilNotifikasi = (typeof HASIL_NOTIFIKASI)[number];

export interface NotifikasiItem {
  /** Kunci stabil untuk "sudah dibaca", mis. `run:cek-cek:76`. */
  id: string;
  ts: string;
  jenis: JenisNotifikasi;
  app: string;
  pelaku: string;
  judul: string;
  detail: string;
  versi: string;
  /** Versi sebelumnya bila kejadian ini menaikkan versi; "" bila tidak ada. */
  versi_sebelum: string;
  hasil: HasilNotifikasi;
  tautan: string;
}

export interface NotifikasiRingkas {
  hari_ini: number;
  gagal: number;
  versi_naik: number;
}

export interface NotifikasiPayload {
  generated_at: string;
  items: NotifikasiItem[];
  ringkas: NotifikasiRingkas;
  /**
   * Waktu buka terakhir halaman Notifikasi oleh akun yang meminta; "" berarti
   * belum pernah. Diisi lapisan API dari sesi, jadi feed yang disusun CLI tetap
   * sah tanpa kunci ini.
   */
  terakhir_dibaca?: string;
}

/** Berapa kejadian terbaru yang disajikan; lebih dari ini dipotong. */
export const BATAS_NOTIFIKASI = 200;

const JENIS = new Set<string>(JENIS_NOTIFIKASI);
const HASIL = new Set<string>(HASIL_NOTIFIKASI);

export function isJenisNotifikasi(value: unknown): value is JenisNotifikasi {
  return typeof value === "string" && JENIS.has(value);
}

export function isHasilNotifikasi(value: unknown): value is HasilNotifikasi {
  return typeof value === "string" && HASIL.has(value);
}

export function isNotifikasiItem(value: unknown): value is NotifikasiItem {
  return (
    hasKeys(value, [
      "id",
      "ts",
      "jenis",
      "app",
      "pelaku",
      "judul",
      "detail",
      "versi",
      "versi_sebelum",
      "hasil",
      "tautan",
    ]) &&
    isString(value.id) &&
    isString(value.ts) &&
    isJenisNotifikasi(value.jenis) &&
    isString(value.app) &&
    isString(value.pelaku) &&
    isString(value.judul) &&
    isString(value.detail) &&
    isString(value.versi) &&
    isString(value.versi_sebelum) &&
    isHasilNotifikasi(value.hasil) &&
    isString(value.tautan)
  );
}

export function isNotifikasiRingkas(value: unknown): value is NotifikasiRingkas {
  return (
    hasKeys(value, ["hari_ini", "gagal", "versi_naik"]) &&
    isCount(value.hari_ini) &&
    isCount(value.gagal) &&
    isCount(value.versi_naik)
  );
}

export function isNotifikasiPayload(value: unknown): value is NotifikasiPayload {
  return (
    hasKeys(value, ["generated_at", "items", "ringkas"], ["terakhir_dibaca"]) &&
    isString(value.generated_at) &&
    Array.isArray(value.items) &&
    value.items.every(isNotifikasiItem) &&
    isNotifikasiRingkas(value.ringkas) &&
    (value.terakhir_dibaca === undefined || isString(value.terakhir_dibaca))
  );
}

export function validateNotifikasiPayload(raw: unknown): NotifikasiPayload {
  if (!isNotifikasiPayload(raw)) throw new Error("invalid Autore notifikasi payload");
  return raw;
}

/** Label aksi audit → kalimat yang terbaca operator. Aksi tak dikenal ditulis apa adanya. */
const LABEL_AKSI: Record<string, string> = {
  deploy: "Deploy",
  scan: "Pindai keamanan",
  "quick-start": "Quick start",
  connect: "Sambung repo",
  remove: "Hapus aplikasi",
  "settings-users": "Ubah pengguna & role",
  "settings-lingkungan": "Ubah lingkungan",
  approve: "Setujui rilis",
  promote: "Promosi production",
  rollback: "Rollback",
};

/** Aksi yang `target`-nya memang id aplikasi; sisanya aksi sistem (app kosong). */
const AKSI_BER_APP = new Set([
  "deploy",
  "scan",
  "quick-start",
  "connect",
  "remove",
  "approve",
  "promote",
  "rollback",
]);

export type BarisNotifikasiAudit = {
  ts: string;
  login: string;
  action: string;
  target: string;
  exit: number | null;
};

export type SumberNotifikasi = {
  runs: RunsPayload;
  events: ReleaseEvent[];
  audit: BarisNotifikasiAudit[];
  /** Waktu acuan ringkasan "hari ini"; dipakai tes agar deterministik. */
  sekarang?: string;
};

const STATUS_BUILD: Record<string, { judul: string; hasil: HasilNotifikasi }> = {
  passed: { judul: "lulus", hasil: "sukses" },
  failed: { judul: "gagal", hasil: "gagal" },
  running: { judul: "sedang jalan", hasil: "jalan" },
  dilewati: { judul: "dilewati", hasil: "" },
};

function itemDariRun(run: RunsPayload["runs"][number], versiSebelum: string): NotifikasiItem {
  const petunjuk = STATUS_BUILD[run.status] ?? { judul: run.status, hasil: "" as HasilNotifikasi };
  const versi = run.versi ?? "";
  const naik = versi !== "" && versiSebelum !== "" && versi !== versiSebelum;
  return {
    id: `run:${run.app}:${run.number}`,
    ts: run.started_at,
    jenis: "build",
    app: run.app,
    pelaku: run.author ?? "",
    judul: `Build #${run.number} ${petunjuk.judul}`,
    // Subjek commit menjelaskan "kerja apa"; sha hanya dipakai bila build itu
    // belum punya catatan rilis. Bidangnya diisi API dari ledger.
    detail: run.commit_subject?.trim() || (run.commit_sha ?? "").slice(0, 7),
    versi,
    versi_sebelum: naik ? versiSebelum : "",
    hasil: petunjuk.hasil,
    tautan: "/pipeline",
  };
}

function itemDariDeploy(ev: ReleaseEvent, versiSebelum: string): NotifikasiItem {
  const versi = ev.versi ?? "";
  const naik = versi !== "" && versiSebelum !== "" && versi !== versiSebelum;
  const produksi = ev.environment === "production";
  const judul = naik
    ? `Versi ${ev.app} naik ${versiSebelum} → ${versi} (${ev.environment || "staging"})`
    : produksi
      ? `Promosi ${ev.app} ke production — versi ${versi || "tidak dideklarasikan"}`
      : `Deploy ${ev.environment || "staging"} ${ev.app} — versi ${versi || "tidak dideklarasikan"}`;
  return {
    id: `event:${ev.id}`,
    ts: ev.ts,
    jenis: produksi ? "promosi" : "versi",
    app: ev.app,
    pelaku: ev.actor ?? "",
    judul,
    detail: ev.commit_subject ?? "",
    versi,
    versi_sebelum: naik ? versiSebelum : "",
    hasil: ev.outcome === "success" ? "sukses" : ev.outcome ? "gagal" : "",
    tautan: produksi ? "/applications" : "/pipeline",
  };
}

function itemDariKeputusan(ev: ReleaseEvent): NotifikasiItem {
  const jenis: JenisNotifikasi = "promosi";
  return {
    id: `event:${ev.id}`,
    ts: ev.ts,
    jenis,
    app: ev.app,
    pelaku: ev.actor ?? "",
    judul:
      ev.kind === "approved"
        ? `Rilis ${ev.app} disetujui (${ev.environment || "staging"})`
        : `Rilis ${ev.app} ditolak: ${ev.error || "tanpa alasan"}`,
    detail: ev.error ?? "",
    versi: ev.versi ?? "",
    versi_sebelum: "",
    hasil: ev.kind === "approved" ? "sukses" : "gagal",
    tautan: "/applications",
  };
}

function itemDariEvent(ev: ReleaseEvent, versiSebelum: string): NotifikasiItem | null {
  if (ev.kind === "deploy_result") return itemDariDeploy(ev, versiSebelum);
  if (ev.kind === "build_failed") {
    return {
      id: `event:${ev.id}`,
      ts: ev.ts,
      jenis: "build",
      app: ev.app,
      pelaku: ev.actor ?? "",
      judul: `Build #${ev.build_number} gagal`,
      detail: ev.error || ev.commit_subject || "",
      versi: ev.versi ?? "",
      versi_sebelum: "",
      hasil: "gagal",
      tautan: "/pipeline",
    };
  }
  if (ev.kind === "approved" || ev.kind === "rejected") return itemDariKeputusan(ev);
  return null;
}

function itemDariAudit(baris: BarisNotifikasiAudit): NotifikasiItem {
  const label = LABEL_AKSI[baris.action] ?? baris.action;
  return {
    id: `audit:${baris.ts}:${baris.action}:${baris.target}`,
    ts: baris.ts,
    jenis: "aksi",
    app: AKSI_BER_APP.has(baris.action) ? baris.target : "",
    pelaku: baris.login,
    judul: baris.target ? `${label}: ${baris.target}` : label,
    detail: "",
    versi: "",
    versi_sebelum: "",
    hasil: baris.exit === 0 ? "sukses" : baris.exit === null ? "" : "gagal",
    tautan: "/audit",
  };
}

/** Build dibaca urut waktu supaya versi sebelumnya per aplikasi diketahui. */
function itemDariRuns(runs: RunsPayload["runs"]): NotifikasiItem[] {
  const versiTerakhir = new Map<string, string>();
  const urut = [...runs].sort((a, b) => a.started_at.localeCompare(b.started_at));
  const hasil: NotifikasiItem[] = [];
  for (const run of urut) {
    const sebelumnya = versiTerakhir.get(run.app) ?? "";
    hasil.push(itemDariRun(run, sebelumnya));
    if (run.versi) versiTerakhir.set(run.app, run.versi);
  }
  return hasil;
}

/**
 * Event rilis dibaca urut waktu supaya versi sebelumnya per aplikasi diketahui:
 * `active_before` hanya membawa id deployment + digest, bukan nomor versi.
 */
function itemDariEvents(events: ReleaseEvent[]): NotifikasiItem[] {
  const versiTerakhir = new Map<string, string>();
  const urut = [...events].sort((a, b) => a.ts.localeCompare(b.ts));
  const hasil: NotifikasiItem[] = [];
  for (const ev of urut) {
    const sebelumnya = versiTerakhir.get(ev.app) ?? "";
    const item = itemDariEvent(ev, sebelumnya);
    if (item) hasil.push(item);
    if (ev.kind === "deploy_result" && ev.versi) versiTerakhir.set(ev.app, ev.versi);
  }
  return hasil;
}

function ringkasHariIni(items: NotifikasiItem[], sekarang: string): NotifikasiRingkas {
  const hari = sekarang.slice(0, 10);
  const hariIni = items.filter((i) => i.ts.slice(0, 10) === hari);
  const transisi = new Set(
    hariIni
      .filter((i) => i.versi_sebelum !== "" && i.versi !== i.versi_sebelum)
      .map((i) => `${i.app}|${i.versi_sebelum}|${i.versi}`),
  );
  return {
    hari_ini: hariIni.length,
    gagal: hariIni.filter((i) => i.hasil === "gagal").length,
    versi_naik: transisi.size,
  };
}

/** Gabungkan tiga sumber jadi satu feed terbaru-duluan; dipotong `BATAS_NOTIFIKASI`. */
export function susunNotifikasi(sumber: SumberNotifikasi): NotifikasiPayload {
  // Jenkins dan event rilis sama-sama mencatat build gagal yang sama; kalau run
  // Jenkins adalah run gagal dengan app + nomor yang sama, event-nya dilewati
  // supaya tidak muncul dua kartu.
  const runGagal = new Set(
    sumber.runs.runs
      .filter((run) => run.status === "failed")
      .map((run) => `${run.app}:${run.number}`),
  );
  const events = sumber.events.filter(
    (event) =>
      !(event.kind === "build_failed" && runGagal.has(`${event.app}:${event.build_number}`)),
  );
  const items = [
    ...itemDariRuns(sumber.runs.runs),
    ...itemDariEvents(events),
    ...sumber.audit.map(itemDariAudit),
  ]
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .slice(0, BATAS_NOTIFIKASI);

  const sekarang = sumber.sekarang ?? new Date().toISOString();
  return { generated_at: sekarang, items, ringkas: ringkasHariIni(items, sekarang) };
}
