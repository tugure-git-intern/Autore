import {
  parseReleaseEvents,
  susunNotifikasi,
  validateRuns,
  type NotifikasiPayload,
} from "@autore/contracts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { bacaAudit, type BarisAuditLengkap } from "./audit";
import { gabungKerja } from "./runs";

const execFileAsync = promisify(execFile);

/**
 * Feed notifikasi dashboard. Tiga sumber yang sudah ada dibaca apa adanya —
 * riwayat build Jenkins, event rilis, catatan audit — lalu digabung kontrak.
 * Tidak ada berkas baru yang ditulis: feed ini turunan, bukan simpanan.
 */

/** Argumen tetap: tidak ada potongan dari permintaan HTTP yang masuk ke argv. */
export const NOTIFIKASI_RUNS_ARGS = ["runs", "--json", "--days", "7", "--limit", "50"] as const;
export const NOTIFIKASI_RELEASE_ARGS = ["release", "status", "--json"] as const;

/** Batas baris audit yang dibaca; lebih tua dari ini tidak masuk feed. */
export const BATAS_AUDIT_NOTIFIKASI = 200;

/** Cache 30 detik: `runs` dan `release status` sama-sama menembak Jenkins/disk. */
const CACHE_MS = 30_000;

export type JalankanCli = (argv: readonly string[]) => Promise<string>;
export type BacaAuditNotifikasi = () => Promise<BarisAuditLengkap[]>;

let lastGood: NotifikasiPayload | undefined;
let lastGoodAt = 0;

async function jalankanCli(argv: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync(process.env.AUTORE_BIN || "autore", [...argv], {
    encoding: "utf8",
    env: process.env,
    shell: false,
    timeout: 20_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

/** Feed kosong: panel menulis "belum ada aktivitas", bukan angka karangan. */
export function notifikasiKosong(now: number = Date.now()): NotifikasiPayload {
  return {
    generated_at: new Date(now).toISOString(),
    items: [],
    ringkas: { hari_ini: 0, gagal: 0, versi_naik: 0 },
  };
}

/**
 * CLI gagal → data terakhir yang baik ditandai `stale`; kalau belum pernah ada,
 * feed kosong. Endpoint tidak pernah 5xx karena Jenkins diam.
 */
export async function getNotifikasi(
  jalankan: JalankanCli = jalankanCli,
  audit: BacaAuditNotifikasi = () => bacaAudit(BATAS_AUDIT_NOTIFIKASI),
  now: () => number = Date.now,
): Promise<{ data: NotifikasiPayload; stale: boolean }> {
  const cap = now();
  if (lastGood && cap - lastGoodAt < CACHE_MS) return { data: lastGood, stale: false };

  try {
    const [runsKeluar, releaseKeluar, baris] = await Promise.all([
      jalankan(NOTIFIKASI_RUNS_ARGS),
      jalankan(NOTIFIKASI_RELEASE_ARGS),
      audit(),
    ]);
    // Event rilis sudah dibaca di sini, jadi menempelkan subjek commit + versi
    // ke tiap build tidak menambah satu pun pemanggilan CLI.
    const events = parseReleaseEvents(JSON.parse(releaseKeluar)).events;
    const dasar = validateRuns(JSON.parse(runsKeluar));
    const data = susunNotifikasi({
      runs: { ...dasar, runs: gabungKerja(dasar.runs, events) },
      events,
      audit: baris.map((b) => ({
        ts: b.ts,
        login: b.login,
        action: b.action,
        target: b.target,
        exit: b.exit,
      })),
      sekarang: new Date(cap).toISOString(),
    });
    lastGood = data;
    lastGoodAt = cap;
    return { data, stale: false };
  } catch {
    if (lastGood) return { data: lastGood, stale: true };
    return { data: notifikasiKosong(cap), stale: true };
  }
}

/** Untuk pengujian: lupakan cache modul supaya satu tes tidak mewarisi tes lain. */
export function lupakanCacheNotifikasi(): void {
  lastGood = undefined;
  lastGoodAt = 0;
}
