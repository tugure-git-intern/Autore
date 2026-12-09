import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  NAMA_APP_SAH,
  type EnvironmentsPayload,
  type EnvironmentsSaveBody,
  type LingkunganApp,
} from "@autore/contracts";
import { catatAudit, type BarisAudit } from "./audit";
import { jalurLingkungan } from "./lingkungan";
import { bacaPeta, tulisPeta, validasiPeta, type PetaLingkungan } from "./lingkungan-berkas";
import { bacaRegistry } from "./registry";
import type { Identitas } from "./session";
import { jalurWorkspace } from "./workspace";

/**
 * Halaman Pengaturan → Lingkungan: logika di luar HTTP, supaya route Hono tetap
 * tipis dan aturannya bisa diuji tanpa cookie. Batas keras (admin, rate limit)
 * dipasang di route; modul ini yang memutuskan bentuk data, revisi, penolakan
 * port kembar, dan jejak audit.
 *
 * App yang boleh muncul = folder di workspace ∪ `registry.tsv` ∪ isi berkas.
 * Dua sumber pertama penting karena `autore quick-start` tidak menulis registry;
 * entri berkas selalu ikut supaya app yang sudah dikonfigurasi tidak pernah
 * hilang dari halaman.
 */

export type HasilSimpanLingkungan =
  | { ok: true; status: 200; backup: string; apps: LingkunganApp[] }
  | { ok: false; status: 400 | 409 | 500; error: string };

export type LingkunganHandler = {
  baca(aktor: Identitas): Promise<EnvironmentsPayload>;
  simpan(aktor: Identitas, body: EnvironmentsSaveBody): Promise<HasilSimpanLingkungan>;
};

/** Batas panjang anotasi audit; perubahan raksasa dipotong, sisanya dihitung. */
const BATAS_ANOTASI = 300;

/**
 * Selisih peta lama → baru untuk `target` audit: `+app:staging=8319`,
 * `app:production=8320→8321`, `-app:staging`. Tanpa ini audit hanya menyebut
 * jumlah app, jadi "siapa memindahkan port app apa" hilang.
 */
function selisih(lama: PetaLingkungan, baru: PetaLingkungan): string {
  const bagian: string[] = [];
  const kunci = (nama: string, lingkungan: string, port: number) => `${nama}:${lingkungan}=${port}`;

  for (const nama of [...baru.keys()].sort((a, b) => a.localeCompare(b))) {
    for (const lingkungan of ["staging", "production"] as const) {
      const sesudah = baru.get(nama)?.[lingkungan] ?? null;
      const sebelum = lama.get(nama)?.[lingkungan] ?? null;
      if (sesudah === null) {
        if (sebelum !== null) bagian.push(`-${kunci(nama, lingkungan, sebelum.deploy_port)}`);
        continue;
      }
      if (sebelum === null) bagian.push(`+${kunci(nama, lingkungan, sesudah.deploy_port)}`);
      else if (sebelum.deploy_port !== sesudah.deploy_port) {
        bagian.push(`${nama}:${lingkungan}=${sebelum.deploy_port}→${sesudah.deploy_port}`);
      }
    }
  }
  for (const nama of [...lama.keys()].sort((a, b) => a.localeCompare(b))) {
    if (baru.has(nama)) continue;
    for (const lingkungan of ["staging", "production"] as const) {
      const sebelum = lama.get(nama)?.[lingkungan] ?? null;
      if (sebelum !== null) bagian.push(`-${kunci(nama, lingkungan, sebelum.deploy_port)}`);
    }
  }

  const ambil: string[] = [];
  let panjang = 0;
  for (const b of bagian) {
    if (panjang + b.length + 1 > BATAS_ANOTASI) break;
    ambil.push(b);
    panjang += b.length + 1;
  }
  if (ambil.length === 0) return "";
  const sisa = bagian.length - ambil.length;
  return sisa > 0 ? `${ambil.join(" ")} …(+${sisa} lagi)` : ambil.join(" ");
}

export function hatchLingkungan(
  options: {
    jalur?: () => string;
    daftarApp?: () => Promise<string[]>;
    audit?: (baris: BarisAudit) => Promise<void>;
  } = {},
): LingkunganHandler {
  const jalur = options.jalur ?? (() => jalurLingkungan());
  const audit = options.audit ?? catatAudit;

  /** Nama app dari folder workspace + `registry.tsv`; folder `.kunci`/`backup` diabaikan. */
  const daftarApp =
    options.daftarApp ??
    (async () => {
      const workspace = jalurWorkspace();
      const nama: string[] = [];
      const isi = await readFile(join(workspace, "registry.tsv"), "utf8").catch(() => "");
      for (const baris of bacaRegistry(isi)) nama.push(baris.nama);
      const isiDir = await readdir(workspace, { withFileTypes: true }).catch(() => []);
      for (const entri of isiDir) {
        if (entri.isDirectory() && NAMA_APP_SAH.test(entri.name)) nama.push(entri.name);
      }
      return nama;
    });

  const daftar = async (peta: PetaLingkungan): Promise<{ apps: LingkunganApp[]; terdaftar: Set<string> }> => {
    const dikenal = await daftarApp();
    const terdaftar = new Set(dikenal);
    const semua = new Set([...dikenal, ...peta.keys()]);
    const apps = [...semua]
      .sort((a, b) => a.localeCompare(b))
      .map((nama) => ({
        nama,
        terdaftar: terdaftar.has(nama),
        staging: peta.get(nama)?.staging ?? null,
        production: peta.get(nama)?.production ?? null,
      }));
    return { apps, terdaftar };
  };

  const catat = (aktor: Identitas, target: string, exit: number) =>
    audit({ login: aktor.login, email: aktor.email, action: "settings-lingkungan", target, exit });

  return {
    async baca() {
      const { peta, revisi } = await bacaPeta(jalur());
      return { revisi, apps: (await daftar(peta)).apps };
    },

    async simpan(aktor, body) {
      const bentuk = validasiPeta(body.apps);
      if (!bentuk.ok) {
        await catat(aktor, "lingkungan:tidak-sah", 1);
        return { ok: false, status: 400, error: bentuk.error };
      }

      const sekarang = await bacaPeta(jalur());
      // Nama app harus sesuatu yang nyata: folder workspace atau baris registry.
      // Entri berkas lama tetap boleh disunting walau appnya sudah dihapus.
      const { terdaftar } = await daftar(sekarang.peta);
      for (const nama of bentuk.peta.keys()) {
        if (!terdaftar.has(nama) && !sekarang.peta.has(nama)) {
          await catat(aktor, `lingkungan:app-tak-dikenal ${nama}`, 1);
          return {
            ok: false,
            status: 400,
            error: `app "${nama}" tidak ada di workspace maupun registry; buat aplikasinya dulu lewat quick-start.`,
          };
        }
      }

      // Revisi basi = ada yang menyimpan lebih dulu; menimpa diam-diam berarti
      // suntingan admin lain hilang, jadi ditolak dan UI memuat ulang.
      if (sekarang.revisi !== body.revisi) {
        await catat(aktor, "lingkungan:revisi-basi", 1);
        return { ok: false, status: 409, error: "Berkas berubah sejak dibuka; muat ulang lalu ulangi." };
      }

      let backup: string;
      try {
        backup = await tulisPeta(bentuk.peta, jalur(), sekarang.mentah);
      } catch (error) {
        await catat(aktor, "lingkungan:tulis-gagal", 1);
        return { ok: false, status: 500, error: `Gagal menulis environments.json: ${String(error)}` };
      }

      const anotasi = selisih(sekarang.peta, bentuk.peta);
      await catat(aktor, `lingkungan:${bentuk.peta.size}${anotasi ? ` ${anotasi}` : ""}`, 0);
      const { peta } = await bacaPeta(jalur());
      return { ok: true, status: 200, backup, apps: (await daftar(peta)).apps };
    },
  };
}
