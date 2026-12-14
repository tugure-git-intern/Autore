import {
  gabungKerja,
  type BacaEvents,
  bacaEventsTerCache,
  KERJA_RUNS_ARGS,
  type RunRuns,
  runRunsCli,
} from "./runs";
import { susunKerja, type KerjaPayload, validateRuns } from "@autore/contracts";

const CACHE_MS = 60_000;

let lastGood: KerjaPayload | undefined;
let lastGoodAt = 0;

/** Untuk pengujian: lupakan cache modul supaya satu tes tidak mewarisi tes lain. */
export function lupakanCacheKerja(): void {
  lastGood = undefined;
  lastGoodAt = 0;
}

/** Payload kosong: halaman menampilkan "belum ada build", bukan angka karangan. */
function kosong(now: number): KerjaPayload {
  return susunKerja([], new Date(now).toISOString());
}

/**
 * Rekap per developer. Memakai `autore runs` dengan jendela lebar: Jenkins hanya
 * menyimpan 30 build terakhir per aplikasi, jadi "semua" berarti semua yang masih
 * ada di Jenkins. Array `daily` sengaja tidak dipakai — pada `--days 36500` ia
 * membengkak jadi 1,6 MB dan halaman ini tidak punya grafik harian.
 *
 * CLI gagal → data terakhir yang baik ditandai `stale`; tanpa itu, payload kosong.
 * Endpoint tidak pernah 5xx karena Jenkins diam.
 */
export async function getKerja(
  runner: RunRuns = runRunsCli,
  events: BacaEvents = bacaEventsTerCache,
  now: () => number = Date.now,
): Promise<{ data: KerjaPayload; stale: boolean }> {
  const cap = now();
  if (lastGood && cap - lastGoodAt < CACHE_MS) return { data: lastGood, stale: false };

  try {
    const runs = validateRuns(JSON.parse(await runner(KERJA_RUNS_ARGS))).runs;
    let kerja = runs;
    try {
      kerja = gabungKerja(runs, await events());
    } catch {
      // Ledger gagal dibaca bukan alasan rekap kosong: penulis tetap tampil,
      // hanya subjek commit dan versinya yang kosong.
    }
    const data = susunKerja(kerja, new Date(cap).toISOString());
    lastGood = data;
    lastGoodAt = cap;
    return { data, stale: false };
  } catch {
    if (lastGood) return { data: lastGood, stale: true };
    return { data: kosong(cap), stale: true };
  }
}
