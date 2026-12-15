import { type CabangPayload, validateCabang } from "@autore/contracts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Satu menit, sama dengan riwayat build: Jenkins dipanggil paling banyak sekali
 * per aplikasi per menit walau beberapa tab terbuka.
 */
const CACHE_MS = 60_000;

/** Runner menerima argv, bukan perintah bebas — pengujian bisa menyuntiknya. */
export type RunCabang = (argv: readonly string[]) => Promise<string>;

/** Argumen tetap: potongan dari permintaan HTTP tidak pernah masuk ke argv. */
export function argCabang(app: string): readonly string[] {
  return ["cabang", "daftar", "--app", app, "--json"];
}

const lastGood = new Map<string, CabangPayload>();
const lastGoodAt = new Map<string, number>();

async function runCabangCli(argv: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync(process.env.AUTORE_BIN || "autore", [...argv], {
    encoding: "utf8",
    env: process.env,
    shell: false,
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

/** Dipakai saat CLI gagal: "belum ada job cabang", bukan angka karangan. */
export function emptyCabang(app: string, now: number = Date.now()): CabangPayload {
  return {
    app,
    job: `${app}-cabang`,
    ada_job: false,
    generated_at: new Date(now).toISOString(),
    cabang: [],
  };
}

/**
 * Cache per aplikasi + data terakhir yang baik saat CLI gagal, jadi endpoint ini
 * tidak pernah 5xx hanya karena Jenkins diam.
 */
export async function getCabang(
  app: string,
  runner: RunCabang = runCabangCli,
  now: () => number = Date.now,
): Promise<{ data: CabangPayload; stale: boolean }> {
  const cap = now();
  const sebelumnya = lastGood.get(app);
  if (sebelumnya && cap - (lastGoodAt.get(app) ?? 0) < CACHE_MS) {
    return { data: sebelumnya, stale: false };
  }

  try {
    const data = validateCabang(JSON.parse(await runner(argCabang(app))));
    lastGood.set(app, data);
    lastGoodAt.set(app, cap);
    return { data, stale: false };
  } catch {
    if (sebelumnya) return { data: sebelumnya, stale: true };
    return { data: emptyCabang(app, cap), stale: true };
  }
}
