import {
  foldReleaseEvents,
  parseReleaseEvents,
  releaseId,
  susunBuktiRilis,
  type BarisAuditBukti,
  type BuktiRilis,
} from "@autore/contracts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { bacaAudit, type BarisAuditLengkap } from "./audit";
import { bacaLingkungan, type KonfigLingkungan } from "./lingkungan";

/**
 * Dokumen bukti satu rilis untuk audit. Turunan dari ledger dan catatan audit
 * yang sudah ada: tidak ada berkas yang ditulis dan tidak ada baris audit baru
 * (halaman pembacanya read-only).
 */

const execFileAsync = promisify(execFile);

/** Argumen tetap: tidak ada potongan permintaan HTTP yang masuk ke argv. */
export const BUKTI_RELEASE_ARGS = ["release", "status", "--json"] as const;

/** Baris audit yang dibaca untuk mencari pelaku; lebih tua dari ini tak dipakai. */
export const BATAS_AUDIT_BUKTI = 200;

export type JalankanCliBukti = (argv: readonly string[]) => Promise<string>;
export type BacaAuditBukti = () => Promise<BarisAuditLengkap[]>;

async function jalankanCli(argv: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync(process.env.AUTORE_BIN || "autore", [...argv], {
    encoding: "utf8",
    env: process.env,
    shell: false,
    timeout: 20_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout;
}

/**
 * `null` = rilis itu memang tidak ada di ledger (route membalas 404), beda dari
 * CLI gagal yang melempar (route membalas 502).
 *
 * Tanpa cache: dokumen dibuka satu per satu, langkahnya membaca berkas ledger
 * lokal — bukan Jenkins — dan `cetak_pada` harus waktu permintaan itu, bukan
 * waktu cache.
 */
export async function getBuktiRilis(
  app: string,
  idRilis: string,
  dicetakOleh: string,
  jalankan: JalankanCliBukti = jalankanCli,
  audit: BacaAuditBukti = () => bacaAudit(BATAS_AUDIT_BUKTI),
  konfig: (app: string) => KonfigLingkungan = bacaLingkungan,
  now: () => number = Date.now,
): Promise<BuktiRilis | null> {
  // Satu panggilan CLI: event aplikasi ini dipakai dua kali — untuk mencari
  // rilis di hasil fold dan untuk timeline rilis itu sendiri.
  const events = parseReleaseEvents(JSON.parse(await jalankan(BUKTI_RELEASE_ARGS))).events.filter(
    (event) => event.app === app,
  );
  const milikRilis = events.filter((event) => releaseId(event) === idRilis);
  if (milikRilis.length === 0) return null;

  const release = foldReleaseEvents(events, konfig(app).productionTarget).releases.find(
    (item) => item.id === idRilis,
  );
  if (!release) return null;

  const baris = (await audit()).map(
    (item): BarisAuditBukti => ({
      ts: item.ts,
      login: item.login,
      action: item.action,
      target: item.target,
      lingkungan: item.lingkungan,
    }),
  );

  return susunBuktiRilis({
    release,
    events: milikRilis,
    // Versi yang sama dibangun berkali-kali; perjalanan butuh event build lain
    // dari aplikasi yang sama. Tidak ada panggilan CLI tambahan: `events` sudah
    // berisi semua event aplikasi ini.
    semua_events: events,
    audit: baris,
    dicetak_oleh: dicetakOleh,
    cetak_pada: new Date(now()).toISOString(),
  });
}
