import { hasExactKeys, hasKeys } from "./guards";

/**
 * Kontrak halaman Pengaturan → Lingkungan. Satu bentuk dipakai API (yang menulis
 * `environments.json`) dan dashboard (yang menyuntingnya), supaya UI tidak
 * menebak bentuk jawaban server.
 *
 * Nama kunci mengikuti berkasnya apa adanya (`target`, `deploy_port`) supaya
 * berkasnya tetap bisa dibaca dan disunting tangan.
 */

export type EntriLingkungan = { target: string; deploy_port: number };

export type LingkunganApp = {
  nama: string;
  /** true = app punya folder di workspace atau tercatat di `registry.tsv`. */
  terdaftar: boolean;
  staging: EntriLingkungan | null;
  production: EntriLingkungan | null;
};

export type LingkunganAppKirim = Omit<LingkunganApp, "terdaftar">;

/** `revisi` = sidik isi berkas; PUT wajib mengirim balik agar suntingan tidak saling menimpa. */
export type EnvironmentsPayload = { revisi: string; apps: LingkunganApp[] };

export type EnvironmentsSaveBody = { revisi: string; apps: LingkunganAppKirim[] };

/** Nama app = nama folder di workspace: huruf kecil, angka, `-`/`_`/`.`. */
export const NAMA_APP_SAH = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Batas panjang target: host, IP:port, atau label seperti `vps-staging`. */
export const TARGET_MAKS = 200;

export function targetSah(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    value.trim().length <= TARGET_MAKS &&
    !/\s/.test(value.trim())
  );
}

export function portSah(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535;
}

/** `container_port` milik berkas dan tidak disunting di halaman ini; dua kunci lain wajib benar. */
export function isEntriLingkungan(value: unknown): value is EntriLingkungan {
  if (!hasKeys(value, ["target", "deploy_port"], ["container_port"])) return false;
  const item = value as { target: unknown; deploy_port: unknown };
  return targetSah(item.target) && portSah(item.deploy_port);
}

export function isLingkunganApp(value: unknown): value is LingkunganApp {
  if (!hasExactKeys(value, ["nama", "terdaftar", "staging", "production"])) return false;
  const app = value as { nama: unknown; terdaftar: unknown; staging: unknown; production: unknown };
  return (
    typeof app.nama === "string" &&
    NAMA_APP_SAH.test(app.nama) &&
    typeof app.terdaftar === "boolean" &&
    (app.staging === null || isEntriLingkungan(app.staging)) &&
    (app.production === null || isEntriLingkungan(app.production))
  );
}

export function isEnvironmentsPayload(value: unknown): value is EnvironmentsPayload {
  if (!hasExactKeys(value, ["revisi", "apps"])) return false;
  const body = value as { revisi: unknown; apps: unknown };
  return (
    typeof body.revisi === "string" && Array.isArray(body.apps) && body.apps.every(isLingkunganApp)
  );
}

/** Bentuk kiriman PUT: sama dengan payload, tanpa kolom `terdaftar` (server yang memutuskan). */
export function isEnvironmentsSaveBody(value: unknown): value is EnvironmentsSaveBody {
  if (!hasExactKeys(value, ["revisi", "apps"])) return false;
  const body = value as { revisi: unknown; apps: unknown };
  if (typeof body.revisi !== "string" || !Array.isArray(body.apps)) return false;
  return body.apps.every(
    (app) =>
      hasExactKeys(app, ["nama", "staging", "production"]) && isLingkunganApp({ ...app, terdaftar: true }),
  );
}
