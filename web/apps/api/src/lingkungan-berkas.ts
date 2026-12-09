import { createHash } from "node:crypto";
import { copyFile, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isEntriLingkungan,
  NAMA_APP_SAH,
  type EntriLingkungan,
  type LingkunganAppKirim,
} from "@autore/contracts";

/**
 * Sisi tulis `environments.json`: satu berkas untuk semua app, letaknya sebelah
 * ledger supaya satu workspace satu kebenaran.
 *
 * Aturan tulis mengikuti `allowlist-berkas.ts` — backup dulu, tulis ke berkas
 * sementara di folder yang sama, fsync, lalu rename. Bedanya: entri yang sudah
 * ada dipertahankan apa adanya (kunci tambahan seperti `container_port` tidak
 * hilang hanya karena halaman ini tidak menampilkannya).
 */

export type PetaLingkungan = Map<
  string,
  { staging: EntriLingkungan | null; production: EntriLingkungan | null }
>;

export type HasilBacaPeta = {
  peta: PetaLingkungan;
  /** Isi mentah berkas; dipakai menyalin kunci yang tidak dikelola halaman ini. */
  mentah: Record<string, unknown>;
  /** Sidik isi mentah; berubah kalau berkas disentuh siapa pun. */
  revisi: string;
  /** true = berkas belum ada (bukan galat; belum ada app yang dikonfigurasi). */
  baru: boolean;
};

export function sidik(isi: string): string {
  return createHash("sha256").update(isi).digest("hex").slice(0, 16);
}

const record = (nilai: unknown): Record<string, unknown> =>
  typeof nilai === "object" && nilai !== null && !Array.isArray(nilai)
    ? (nilai as Record<string, unknown>)
    : {};

/**
 * Baca seluruh berkas. Entri yang tidak sah dibuang (jadi `null`), bukan
 * menggagalkan pembacaan: berkas catatan yang rusak sebagian tidak boleh
 * mengunci halaman.
 */
export async function bacaPeta(jalur: string): Promise<HasilBacaPeta> {
  let isi: string;
  try {
    isi = await readFile(jalur, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { peta: new Map(), mentah: {}, revisi: sidik(""), baru: true };
    }
    throw error;
  }

  let mentah: Record<string, unknown>;
  try {
    mentah = record(JSON.parse(isi) as unknown);
  } catch {
    return { peta: new Map(), mentah: {}, revisi: sidik(isi), baru: false };
  }

  const peta: PetaLingkungan = new Map();
  for (const [nama, nilai] of Object.entries(mentah)) {
    if (!NAMA_APP_SAH.test(nama)) continue;
    const app = record(nilai);
    const entri = (kandidat: unknown) =>
      isEntriLingkungan(kandidat)
        ? { target: kandidat.target.trim(), deploy_port: kandidat.deploy_port }
        : null;
    peta.set(nama, {
      staging: entri(app.staging),
      production: entri(app.production),
    });
  }
  return { peta, mentah, revisi: sidik(isi), baru: false };
}

export type HasilValidasiPeta =
  | { ok: true; peta: PetaLingkungan }
  | { ok: false; error: string };

/**
 * Validasi kiriman UI. Port wajib unik di seluruh berkas: port deploy adalah
 * port host, jadi dua app yang memakai port sama tidak akan bisa hidup
 * bersamaan — kesalahan ini ditolak di sini, bukan menunggu container gagal
 * start sesudah pipeline jalan.
 */
export function validasiPeta(apps: readonly LingkunganAppKirim[]): HasilValidasiPeta {
  const peta: PetaLingkungan = new Map();
  const portDipakai = new Map<number, string>();

  for (const app of apps) {
    if (!NAMA_APP_SAH.test(app.nama)) {
      return { ok: false, error: `nama app tidak sah: "${app.nama}"` };
    }
    if (peta.has(app.nama)) return { ok: false, error: `app ganda: ${app.nama}` };

    for (const nama of ["staging", "production"] as const) {
      const entri = app[nama];
      if (entri === null) continue;
      const sebelumnya = portDipakai.get(entri.deploy_port);
      if (sebelumnya !== undefined) {
        return {
          ok: false,
          error: `port ${entri.deploy_port} dipakai dua tempat: ${sebelumnya} dan ${app.nama} (${nama})`,
        };
      }
      portDipakai.set(entri.deploy_port, `${app.nama} (${nama})`);
    }

    peta.set(app.nama, { staging: app.staging, production: app.production });
  }
  return { ok: true, peta };
}

/** Kunci yang dikelola halaman ini; kunci lain disalin dari berkas lama. */
const KUNCI_KELOLA = ["deploy_port", "target"];

/**
 * Tulis atomik + backup, kunci diurutkan supaya diff berkas tetap kecil saat
 * disunting tangan. Mengembalikan jalur backup agar UI bisa menyebutnya.
 */
export async function tulisPeta(
  peta: ReadonlyMap<string, { staging: EntriLingkungan | null; production: EntriLingkungan | null }>,
  jalur: string,
  mentahLama: Record<string, unknown> = {},
): Promise<string> {
  const dokumen: Record<string, unknown> = {};
  for (const nama of [...peta.keys()].sort((a, b) => a.localeCompare(b))) {
    const app = peta.get(nama)!;
    const lama = record(record(mentahLama)[nama]);
    const entri: Record<string, unknown> = {};
    for (const lingkungan of ["production", "staging"] as const) {
      const baru = app[lingkungan];
      if (baru === null) continue;
      const isi: Record<string, unknown> = {};
      for (const [kunci, nilai] of Object.entries(record(lama[lingkungan]))) {
        if (!KUNCI_KELOLA.includes(kunci)) isi[kunci] = nilai;
      }
      isi.deploy_port = baru.deploy_port;
      isi.target = baru.target;
      entri[lingkungan] = Object.fromEntries(
        Object.entries(isi).sort(([a], [b]) => a.localeCompare(b)),
      );
    }
    if (Object.keys(entri).length > 0) dokumen[nama] = entri;
  }

  const isi = `${JSON.stringify(dokumen, null, 2)}\n`;
  const backup = `${jalur}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;

  try {
    await copyFile(jalur, backup);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const sementara = join(dirname(jalur), `.${Date.now()}.environments.tmp`);
  const berkas = await open(sementara, "w", 0o644);
  try {
    await berkas.writeFile(isi, "utf8");
    await berkas.sync();
  } finally {
    await berkas.close();
  }
  try {
    await rename(sementara, jalur);
  } catch (error) {
    await rm(sementara, { force: true });
    throw error;
  }
  return backup;
}
