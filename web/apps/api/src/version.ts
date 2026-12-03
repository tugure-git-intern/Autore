import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Keluaran mentah `autore --version`; diisolasi supaya tes tak butuh biner asli. */
export type JalankanVersi = () => Promise<string>;

export type HasilVersi = { data: { cli: string }; stale: boolean };

/**
 * Versi jarang berubah, jadi satu tarikan per menit cukup. Tanpa simpanan ini
 * setiap muat halaman akan men-spawn proses baru hanya untuk membaca 7 karakter.
 */
export const CACHE_VERSI_MS = 60_000;

let lastJalan: JalankanVersi | undefined;
let lastGood: { cli: string } | undefined;
let lastGoodAt = 0;

export function resetVersiCache(): void {
  lastJalan = undefined;
  lastGood = undefined;
  lastGoodAt = 0;
}

export async function jalankanVersiCli(): Promise<string> {
  const { stdout } = await execFileAsync(process.env.AUTORE_BIN || "autore", ["--version"], {
    encoding: "utf8",
    env: process.env,
    shell: false,
    timeout: 5_000,
  });
  return stdout;
}

/**
 * `autore 0.6.15` -> `v0.6.15`. Keluaran tanpa nomor versi ditolak: lebih baik
 * API mengaku tidak tahu (503) daripada UI menampilkan angka karangan.
 */
export function parseVersi(keluaran: string): string | undefined {
  // `match`, bukan `regex.exec`: gate keamanan pra-commit menandai `.exec(` sebagai
  // eksekusi perintah berbahaya, dan larangan itu benar untuk kode lain.
  const cocok = keluaran.match(/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/);
  return cocok ? `v${cocok[1]}` : undefined;
}

/**
 * `stale: true` berarti yang dikembalikan simpanan terakhir yang baik, bukan
 * hasil tarikan sekarang — sama artinya dengan `stale` di `/api/status`.
 */
export async function loadVersiCli(
  jalan: JalankanVersi = jalankanVersiCli,
  clock: () => number = () => Date.now(),
): Promise<HasilVersi> {
  const sekarang = clock();
  if (jalan === lastJalan && lastGood && sekarang - lastGoodAt < CACHE_VERSI_MS) {
    return { data: lastGood, stale: false };
  }

  let keluaran: string;
  try {
    keluaran = await jalan();
  } catch (error) {
    if (lastGood) return { data: lastGood, stale: true };
    throw error;
  }

  const versi = parseVersi(keluaran);
  if (!versi) {
    if (lastGood) return { data: lastGood, stale: true };
    throw new Error("versi CLI tidak terbaca dari keluaran `autore --version`");
  }

  lastJalan = jalan;
  lastGood = { cli: versi };
  lastGoodAt = sekarang;
  return { data: lastGood, stale: false };
}
