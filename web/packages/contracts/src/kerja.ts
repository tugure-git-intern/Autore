import { hasKeys, isCount, isString } from "./guards";
import type { RunRecord, RunStatus } from "./runs";

/**
 * Rekap kerja per developer: siapa mengerjakan build apa. Semua turunan dari
 * riwayat build Jenkins + catatan rilis yang sudah ada — halaman ini tidak
 * menyimpan berkas dan tidak menulis apa pun.
 *
 * Peringatan yang wajib tampil di UI: `penulis` adalah penulis commit terakhir
 * (`git log -1 --pretty=%an <%ae>`), bukan akun login dashboard. Ini bukan absensi.
 */

/** Satu build milik satu penulis commit. */
export type BarisKerja = {
  app: string;
  nomor: number;
  status: RunStatus;
  ts: string;
  commit_sha: string;
  /** Subjek commit; kosong bila build itu belum punya catatan rilis. */
  detail: string;
  versi: string;
  tautan: string;
};

export type VersiAplikasi = { app: string; versi: string };

export type KerjaDeveloper = {
  /** Apa adanya dari Jenkins, mis. "Alif <alif@tugu-re.com>". */
  penulis: string;
  jumlah_build: number;
  jumlah_aplikasi: number;
  jumlah_gagal: number;
  /** Versi terakhir yang terlihat per aplikasi, urut nama app. */
  versi: VersiAplikasi[];
  /** Terbaru dulu. */
  baris: BarisKerja[];
};

/** Satu PR terbuka dari GitHub, dipetakan ke aplikasi lewat `repo_url` di ledger. */
export type PullRequestRingkas = {
  app: string;
  nomor: number;
  judul: string;
  penulis: string;
  url: string;
  dibuat_pada: string;
  draft: boolean;
};

/**
 * Hasil pembacaan GitHub. Tiga nilai sengaja dibedakan supaya halaman bisa
 * membedakan "tidak ada PR" dari "tidak bisa membaca GitHub" — dua hal berbeda.
 */
export type StatusPullRequest = "ok" | "belum_dikonfigurasi" | "gagal";

export type KerjaPayload = {
  generated_at: string;
  /** PR terbuka per aplikasi; kosong kalau `pull_request_status` bukan "ok". */
  pull_requests: PullRequestRingkas[];
  pull_request_status: StatusPullRequest;
  /**
   * Rentang tanggal yang benar-benar ada di data — bukan angka jarak yang
   * dipatok. Kalau retensi Jenkins berubah, halaman ikut sendiri.
   */
  rentang: { dari: string; sampai: string };
  developers: KerjaDeveloper[];
  /** Build yang tidak bisa diatribusikan (penulis kosong). */
  tanpa_penulis: number;
  total_build: number;
};

/** Tanda strip untuk rentang kosong — bukan tanggal karangan. */
export const TANPA_TANGGAL = "—";

/** Waktu terbaru per aplikasi yang punya versi; versi kosong tidak menimpa. */
function versiPerAplikasi(baris: readonly BarisKerja[]): VersiAplikasi[] {
  const peta = new Map<string, { ts: string; versi: string }>();
  for (const item of baris) {
    if (!item.versi) continue;
    const lama = peta.get(item.app);
    if (!lama || item.ts > lama.ts) peta.set(item.app, { ts: item.ts, versi: item.versi });
  }
  return [...peta.entries()]
    .map(([app, isi]) => ({ app, versi: isi.versi }))
    .sort((kiri, kanan) => kiri.app.localeCompare(kanan.app));
}

/**
 * Kelompokkan build per penulis commit. Penulis kosong tidak dibuatkan kartu —
 * ia hanya dihitung di `tanpa_penulis`, supaya halaman tidak menampilkan
 * developer tanpa nama.
 */
export function susunKerja(
  runs: readonly RunRecord[],
  sekarang: string = new Date().toISOString(),
  pullRequests: readonly PullRequestRingkas[] = [],
  statusPullRequest: StatusPullRequest = "ok",
): KerjaPayload {
  const kelompok = new Map<string, BarisKerja[]>();
  let tanpaPenulis = 0;

  for (const run of runs) {
    const penulis = (run.author ?? "").trim();
    if (penulis === "") {
      tanpaPenulis += 1;
      continue;
    }
    const baris: BarisKerja = {
      app: run.app,
      nomor: run.number,
      status: run.status,
      ts: run.started_at,
      commit_sha: run.commit_sha ?? "",
      detail: (run.commit_subject ?? "").trim(),
      versi: (run.versi ?? "").trim(),
      tautan: run.url ?? "",
    };
    const daftar = kelompok.get(penulis);
    if (daftar) daftar.push(baris);
    else kelompok.set(penulis, [baris]);
  }

  const developers = [...kelompok.entries()]
    .map(([penulis, baris]): KerjaDeveloper => {
      const urut = [...baris].sort((kiri, kanan) => kanan.ts.localeCompare(kiri.ts));
      return {
        penulis,
        jumlah_build: urut.length,
        jumlah_aplikasi: new Set(urut.map((item) => item.app)).size,
        jumlah_gagal: urut.filter((item) => item.status === "failed").length,
        versi: versiPerAplikasi(urut),
        baris: urut,
      };
    })
    .sort(
      (kiri, kanan) =>
        kanan.jumlah_build - kiri.jumlah_build || kiri.penulis.localeCompare(kanan.penulis),
    );

  const waktu = runs.map((run) => run.started_at).filter((ts) => ts !== "");
  return {
    generated_at: sekarang,
    pull_requests: [...pullRequests].sort(
      (kiri, kanan) =>
        kiri.app.localeCompare(kanan.app) || kanan.nomor - kiri.nomor,
    ),
    pull_request_status: statusPullRequest,
    rentang: {
      dari: waktu.length > 0 ? waktu.reduce((a, b) => (a < b ? a : b)) : TANPA_TANGGAL,
      sampai: waktu.length > 0 ? waktu.reduce((a, b) => (a > b ? a : b)) : TANPA_TANGGAL,
    },
    developers,
    tanpa_penulis: tanpaPenulis,
    total_build: runs.length,
  };
}

/** Tanggal WIB tanpa jam — rentang dibaca "10 Des 2026 – 14 Des 2026". */
export function tanggalWib(ts: string): string {
  if (ts === TANPA_TANGGAL) return TANPA_TANGGAL;
  const nilai = Date.parse(ts);
  if (Number.isNaN(nilai)) return ts || TANPA_TANGGAL;
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeZone: "Asia/Jakarta",
  }).format(nilai);
}

function isVersiAplikasi(value: unknown): value is VersiAplikasi {
  return hasKeys(value, ["app", "versi"]) && isString(value.app) && isString(value.versi);
}

function isBarisKerja(value: unknown): value is BarisKerja {
  return (
    hasKeys(value, ["app", "nomor", "status", "ts", "commit_sha", "detail", "versi", "tautan"]) &&
    isString(value.app) &&
    isCount(value.nomor) &&
    isString(value.status) &&
    isString(value.ts) &&
    isString(value.commit_sha) &&
    isString(value.detail) &&
    isString(value.versi) &&
    isString(value.tautan)
  );
}

function isKerjaDeveloper(value: unknown): value is KerjaDeveloper {
  return (
    hasKeys(value, [
      "penulis",
      "jumlah_build",
      "jumlah_aplikasi",
      "jumlah_gagal",
      "versi",
      "baris",
    ]) &&
    isString(value.penulis) &&
    isCount(value.jumlah_build) &&
    isCount(value.jumlah_aplikasi) &&
    isCount(value.jumlah_gagal) &&
    Array.isArray(value.versi) &&
    value.versi.every(isVersiAplikasi) &&
    Array.isArray(value.baris) &&
    value.baris.every(isBarisKerja)
  );
}

function isPullRequestRingkas(value: unknown): value is PullRequestRingkas {
  return (
    hasKeys(value, ["app", "nomor", "judul", "penulis", "url", "dibuat_pada", "draft"]) &&
    isString(value.app) &&
    isCount(value.nomor) &&
    isString(value.judul) &&
    isString(value.penulis) &&
    isString(value.url) &&
    isString(value.dibuat_pada) &&
    typeof value.draft === "boolean"
  );
}

const STATUS_PR: readonly StatusPullRequest[] = ["ok", "belum_dikonfigurasi", "gagal"];

function isStatusPullRequest(value: unknown): value is StatusPullRequest {
  return typeof value === "string" && (STATUS_PR as readonly string[]).includes(value);
}

function isRentang(value: unknown): value is KerjaPayload["rentang"] {
  return hasKeys(value, ["dari", "sampai"]) && isString(value.dari) && isString(value.sampai);
}

export function isKerjaPayload(value: unknown): value is KerjaPayload {
  return (
    hasKeys(value, [
      "generated_at",
      "rentang",
      "developers",
      "tanpa_penulis",
      "total_build",
      "pull_requests",
      "pull_request_status",
    ]) &&
    isString(value.generated_at) &&
    isRentang(value.rentang) &&
    Array.isArray(value.pull_requests) &&
    value.pull_requests.every(isPullRequestRingkas) &&
    isStatusPullRequest(value.pull_request_status) &&
    Array.isArray(value.developers) &&
    value.developers.every(isKerjaDeveloper) &&
    isCount(value.tanpa_penulis) &&
    isCount(value.total_build)
  );
}

export function validateKerjaPayload(raw: unknown): KerjaPayload {
  if (!isKerjaPayload(raw)) throw new Error("invalid Autore kerja payload");
  return raw;
}
