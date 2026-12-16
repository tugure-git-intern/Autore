import { type CabangBuild, type CabangPayload, validateCabang } from "@autore/contracts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { ambilPullRequest, type HasilPullRequest } from "./pull-request";

const execFileAsync = promisify(execFile);

/**
 * Satu menit, sama dengan riwayat build: Jenkins dipanggil paling banyak sekali
 * per aplikasi per menit walau beberapa tab terbuka.
 */
const CACHE_MS = 60_000;

/** Runner menerima argv, bukan perintah bebas — pengujian bisa menyuntiknya. */
export type RunCabang = (argv: readonly string[]) => Promise<string>;

/** Sumber PR GitHub; disuntik di tes supaya tidak ada panggilan jaringan. */
export type AmbilPrCabang = () => Promise<HasilPullRequest>;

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
 * Satu baris per cabang (build terbaru). Riwayat build tetap ada di Jenkins;
 * dashboard hanya perlu "cabang ini hijau atau tidak", dan dua baris dengan nama
 * cabang sama tidak menambah informasi.
 */
export function ringkasPerCabang(cabang: readonly CabangBuild[]): CabangBuild[] {
  const terlihat = new Set<string>();
  const hasil: CabangBuild[] = [];
  for (const baris of cabang) {
    if (terlihat.has(baris.nama)) continue;
    terlihat.add(baris.nama);
    hasil.push(baris);
  }
  return hasil;
}

/**
 * Tempelkan PR ke baris cabang yang namanya cocok. GitHub yang tidak terbaca
 * cukup membuat barisnya tanpa PR — daftar build cabang tidak boleh hilang
 * hanya karena sumber kedua mati.
 */
export async function tempelPullRequest(
  data: CabangPayload,
  pr: AmbilPrCabang,
): Promise<CabangPayload> {
  const cabang = ringkasPerCabang(data.cabang);
  if (cabang.length === 0) return { ...data, cabang };

  const hasil = await pr();
  if (hasil.status !== "ok") return { ...data, cabang };

  const peta = new Map(
    hasil.data
      .filter((item) => item.app === data.app && item.cabang)
      .map((item) => [item.cabang, item]),
  );
  return {
    ...data,
    cabang: cabang.map((baris) => {
      const cocok = peta.get(baris.nama);
      if (!cocok) return baris;
      return {
        ...baris,
        pull_request: {
          nomor: cocok.nomor,
          judul: cocok.judul,
          penulis: cocok.penulis,
          url: cocok.url,
        },
      };
    }),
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
  pr: AmbilPrCabang = () => ambilPullRequest(),
): Promise<{ data: CabangPayload; stale: boolean }> {
  const cap = now();
  const sebelumnya = lastGood.get(app);
  if (sebelumnya && cap - (lastGoodAt.get(app) ?? 0) < CACHE_MS) {
    return { data: sebelumnya, stale: false };
  }

  let dasar: CabangPayload;
  try {
    dasar = validateCabang(JSON.parse(await runner(argCabang(app))));
  } catch {
    if (sebelumnya) return { data: sebelumnya, stale: true };
    return { data: emptyCabang(app, cap), stale: true };
  }

  const data = await tempelPullRequest(dasar, pr);
  lastGood.set(app, data);
  lastGoodAt.set(app, cap);
  return { data, stale: false };
}
