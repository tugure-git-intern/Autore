import {
  parseReleaseEvents,
  type ReleaseEvent,
  type RunRecord,
  type RunsPayload,
  validateRuns,
} from "@autore/contracts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { runReleaseStatus } from "./releases";

const execFileAsync = promisify(execFile);

/** Argumen tetap: tidak ada potongan dari permintaan HTTP yang masuk ke argv. */
export const RUNS_ARGS = ["runs", "--json", "--days", "7", "--limit", "50"] as const;

/**
 * Jendela lebar untuk rekap kerja. Jenkins membuang build lama lewat
 * `buildDiscarder 30`, jadi "semua" artinya semua yang masih disimpan; `--limit`
 * besar hanya memastikan tidak ada yang terpotong oleh batas CLI.
 */
export const KERJA_RUNS_ARGS = ["runs", "--json", "--days", "36500", "--limit", "5000"] as const;

const CACHE_MS = 60_000;
const HARI_MS = 86_400_000;

/** Runner menerima argv, bukan perintah bebas — pengujian bisa menyuntiknya tanpa proses nyata. */
export type RunRuns = (argv: readonly string[]) => Promise<string>;

let lastGood: RunsPayload | undefined;
let lastGoodAt = 0;

/** Runner CLI mentah; dipakai ulang `kerja.ts` dengan argumen jendela lebar. */
export async function runRunsCli(argv: readonly string[] = RUNS_ARGS): Promise<string> {
  const { stdout } = await execFileAsync(process.env.AUTORE_BIN || "autore", [...argv], {
    encoding: "utf8",
    env: process.env,
    shell: false,
    timeout: 15_000,
    // Rekap kerja meminta seluruh riwayat; array `daily` pada --days 36500 saja
    // sudah 1,6 MB, jadi batas 1 MB bawaan Node memotongnya.
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

/**
 * Jendela nol untuk hari-hari yang belum punya build. Dikirim saat CLI belum bisa
 * dijalankan: grafik menampilkan sumbu kosong, bukan angka karangan.
 */
export function emptyRuns(now: number = Date.now()): RunsPayload {
  const hariIni = Math.floor(now / HARI_MS);
  return {
    generated_at: new Date(now).toISOString(),
    window_days: 7,
    runs: [],
    daily: Array.from({ length: 7 }, (_, i) => ({
      date: new Date((hariIni - (6 - i)) * HARI_MS).toISOString().slice(0, 10),
      passed: 0,
      failed: 0,
    })),
    totals: { passed: 0, failed: 0, running: 0, dilewati: 0 },
  };
}

/**
 * Cache 60 detik: Jenkins dipanggil paling banyak sekali per menit walau ada
 * beberapa tab terbuka. CLI gagal → data terakhir yang baik ditandai `stale`;
 * tanpa itu, jendela kosong. Endpoint tidak pernah 5xx karena Jenkins diam.
 */
/** Pembaca event rilis; pengujian menyuntik ini supaya tidak memanggil CLI. */
export type BacaEvents = () => Promise<readonly ReleaseEvent[]>;

export async function bacaEvents(rilis: () => Promise<string> = runReleaseStatus): Promise<readonly ReleaseEvent[]> {
  return parseReleaseEvents(JSON.parse(await rilis()) as unknown).events;
}

/**
 * Tempelkan subjek commit + versi ke tiap build. Kunci join `app:build_number`,
 * bukan nomor build saja: dua aplikasi sama-sama punya build #1.
 *
 * Sumbernya ledger rilis yang sudah ada — Jenkins tidak menyimpan daftar
 * perubahan karena pipeline melakukan clone sendiri di dalam stage.
 */
export function gabungKerja(
  runs: readonly RunRecord[],
  events: readonly ReleaseEvent[],
): RunRecord[] {
  const peta = new Map<string, { commit_subject: string; versi: string }>();
  const kunci = (app: string, build: number) => `${app}:${build}`;

  // `deploy_result` yang sukses adalah fakta terakhir satu build; `build_failed`
  // hanya dipakai kalau build itu memang tidak pernah terpasang.
  for (const ev of events) {
    if (ev.kind === "deploy_result" && ev.outcome === "success") {
      peta.set(kunci(ev.app, ev.build_number), {
        commit_subject: ev.commit_subject ?? "",
        versi: ev.versi ?? "",
      });
    }
  }
  for (const ev of events) {
    if (ev.kind !== "build_failed") continue;
    const k = kunci(ev.app, ev.build_number);
    if (peta.has(k)) continue;
    peta.set(k, { commit_subject: ev.commit_subject ?? "", versi: ev.versi ?? "" });
  }

  return runs.map((run) => {
    const kerja = peta.get(kunci(run.app, run.number));
    return kerja ? { ...run, ...kerja } : run;
  });
}

let eventsCache: readonly ReleaseEvent[] | undefined;
let eventsCacheAt = 0;

export async function bacaEventsTerCache(): Promise<readonly ReleaseEvent[]> {
  if (eventsCache && Date.now() - eventsCacheAt < CACHE_MS) return eventsCache;
  const events = await bacaEvents();
  eventsCache = events;
  eventsCacheAt = Date.now();
  return events;
}

/**
 * Riwayat build yang sudah dilengkapi kerja. Ledger yang gagal dibaca bukan
 * alasan riwayat kosong: bidang kerja hanya tidak muncul, build tetap tampil.
 */
export async function getRunsLengkap(
  baca: () => Promise<{ data: RunsPayload; stale: boolean }> = () => getRuns(),
  events: BacaEvents = bacaEventsTerCache,
): Promise<{ data: RunsPayload; stale: boolean }> {
  const hasil = await baca();
  try {
    const kerja = await events();
    return {
      data: { ...hasil.data, runs: gabungKerja(hasil.data.runs, kerja) },
      stale: hasil.stale,
    };
  } catch {
    return hasil;
  }
}

export async function getRuns(
  runner: RunRuns = runRunsCli,
  now: () => number = Date.now,
): Promise<{ data: RunsPayload; stale: boolean }> {
  const cap = now();
  if (lastGood && cap - lastGoodAt < CACHE_MS) return { data: lastGood, stale: false };

  try {
    const data = validateRuns(JSON.parse(await runner(RUNS_ARGS)));
    lastGood = data;
    lastGoodAt = cap;
    return { data, stale: false };
  } catch {
    if (lastGood) return { data: lastGood, stale: true };
    return { data: emptyRuns(cap), stale: true };
  }
}


