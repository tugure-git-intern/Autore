import { execFile } from "node:child_process";
import { join } from "node:path";

import type { IsiPerubahan, PerubahanBerkas, PetaPerubahan } from "@autore/contracts";

import { jalurWorkspace } from "./workspace";

/**
 * Daftar berkas yang berubah di tiap commit, dibaca dari salinan repo yang sudah
 * ada di workspace (`<app>/.git`) — bukan dari GitHub. Dua sebab: tidak ada kuota
 * yang habis, dan halaman tetap terisi walau GitHub sedang tak bisa dibaca.
 *
 * Semua kegagalan ditelan: rekap kerja adalah halaman pembaca, bukan gerbang.
 * Salinan repo hilang atau git tidak ada berarti pekerjaannya tampil tanpa
 * rincian, bukan halaman galat.
 */

export type ExecGit = (cwd: string, args: readonly string[], masukan?: string) => Promise<string>;

const TIMEOUT_MS = 10_000;
const MAX_BUFFER = 4 * 1024 * 1024;
const BATAS_SHA_PER_APP = 200;

/** Jeda minimum antar `git fetch` untuk satu salinan repo. */
const FETCH_CACHE_MS = 5 * 60_000;

/** Kapan terakhir tiap salinan repo ditarik; kunci = direktori salinan. */
const tarikTerakhir = new Map<string, number>();

/** Jalankan git di direktori salinan repo; disuntik di tes supaya tak butuh git nyata. */
export const execGit: ExecGit = (cwd, args, masukan) =>
  new Promise((selesai, gagal) => {
    const anak = execFile(
      "git",
      [...args],
      { cwd, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER },
      (galat, stdout) => {
        if (galat) gagal(galat);
        else selesai(stdout);
      },
    );
    anak.stdin?.end(masukan ?? "");
  });

const STATUS_GIT: Record<string, PerubahanBerkas["status"]> = {
  A: "ditambah",
  M: "diubah",
  D: "dihapus",
  T: "diubah",
  R: "dinamai",
  C: "dinamai",
};

/** Jumlah baris satu berkas; `null` kalau git menulis `-` (berkas biner). */
export type AngkaBaris = { tambah: number | null; hapus: number | null };

/** Git menulis `-` untuk berkas biner; itu bukan nol baris, jadi dibiarkan kosong. */
function angkaAtauNull(teks: string): number | null {
  return /^\d+$/.test(teks) ? Number(teks) : null;
}

/**
 * `git log --name-status` menulis `A\tberkas`, `M\tberkas`, atau
 * `R100\tlama\tbaru`; untuk penggantian nama yang dipakai nama barunya.
 * Angka barisnya belum ada di sini — itu tugas `uraiAngkaBaris` dari `--numstat`,
 * karena git tidak mau menulis kedua bagian itu dalam satu panggilan.
 */
export function uraiPerubahan(keluaran: string): Map<string, PerubahanBerkas[]> {
  const peta = new Map<string, PerubahanBerkas[]>();
  let sekarang: PerubahanBerkas[] | undefined;

  for (const baris of keluaran.split("\n")) {
    if (baris.startsWith("\u0001")) {
      sekarang = [];
      peta.set(baris.slice(1).trim(), sekarang);
      continue;
    }
    if (!sekarang) continue;
    const bagian = baris.split("\t");
    if (bagian.length < 2) continue;
    const status = STATUS_GIT[bagian[0].slice(0, 1)];
    if (!status) continue;
    sekarang.push({ status, berkas: bagian[bagian.length - 1], tambah: null, hapus: null });
  }
  return peta;
}

/** Angka baris per SHA per berkas, dari `git log --numstat`: `<tambah>\t<hapus>\t<berkas>`. */
export function uraiAngkaBaris(keluaran: string): Map<string, Map<string, AngkaBaris>> {
  const peta = new Map<string, Map<string, AngkaBaris>>();
  let sekarang: Map<string, AngkaBaris> | undefined;

  for (const baris of keluaran.split("\n")) {
    if (baris.startsWith("\u0001")) {
      sekarang = new Map();
      peta.set(baris.slice(1).trim(), sekarang);
      continue;
    }
    if (!sekarang) continue;
    const [tambah, hapus, ...berkas] = baris.split("\t");
    if (berkas.length === 0) continue;
    sekarang.set(berkas.join("\t"), { tambah: angkaAtauNull(tambah), hapus: angkaAtauNull(hapus) });
  }
  return peta;
}

/**
 * Tarik ref terbaru dulu. Salinan workspace sering ketinggalan dari GitHub: commit
 * yang SUDAH dibangun Jenkins (jadi pasti ada di remote) belum tentu ada di salinan
 * lokal, dan rinciannya tampak "belum tersedia" padahal commitnya ada.
 *
 * Dibatasi sekali per app per `FETCH_CACHE_MS` — sekali per request berarti tiap
 * pembaca halaman menunggu jaringan. Kegagalannya ditelan, termasuk kehabisan
 * waktu: salinan lokal tetap dipakai apa adanya, bukan halaman galat. Jaringan
 * yang lambat hanya membuat rinciannya ketinggalan, bukan hilang.
 */
async function tarikTerbaru(git: ExecGit, dir: string, sekarang: number = Date.now()): Promise<void> {
  if (sekarang - (tarikTerakhir.get(dir) ?? 0) < FETCH_CACHE_MS) return;
  // Ditandai sebelum menunggu jaringan: percobaan yang gagal pun jangan diulang
  // di tiap request berikutnya.
  tarikTerakhir.set(dir, sekarang);
  try {
    await git(dir, ["fetch", "--prune", "--quiet", "origin"]);
  } catch {
    // sengaja ditelan; lihat catatan di atas.
  }
}

/**
 * Hanya SHA yang benar-benar ada di salinan repo yang boleh masuk `git log`:
 * satu SHA asing membuat git berhenti dengan "bad object" dan menghapus rincian
 * seluruh app itu. `cat-file --batch-check` menjawab "missing" tanpa gagal.
 */
async function shaAda(git: ExecGit, dir: string, shas: readonly string[]): Promise<string[]> {
  const unik = [...new Set(shas.filter((sha) => sha !== ""))].slice(0, BATAS_SHA_PER_APP);
  if (unik.length === 0) return [];

  const keluaran = await git(dir, ["cat-file", "--batch-check"], `${unik.join("\n")}\n`);
  // Keluaran cat-file: `<sha> commit <ukuran>`, atau `<sha> missing` — satu baris
  // per masukan, berurutan. Dicocokkan menurut URUTAN, bukan menurut teks sha-nya:
  // git menulis bentuk panjangnya walau yang dimasukkan sha pendek (7 huruf), dan
  // riwayat build memang menyimpan sha pendek. Dulu pencocokannya lewat teks,
  // jadi commit yang jelas ada di salinan repo dijawab "tidak ada".
  const baris = keluaran.split("\n");
  return unik.filter((_sha, urutan) => {
    const bagian = (baris[urutan] ?? "").trim().split(" ");
    return bagian[1] === "commit";
  });
}

/** SHA per app → daftar berkas yang berubah di commit itu. */
export async function bacaPerubahan(
  shaPerApp: ReadonlyMap<string, readonly string[]>,
  git: ExecGit = execGit,
  workspace: () => string = jalurWorkspace,
): Promise<PetaPerubahan> {
  const peta = new Map<string, PerubahanBerkas[]>();

  const tugas = [...shaPerApp.entries()]
    .filter(([, shas]) => shas.some((sha) => sha !== ""))
    .map(async ([app, shas]) => {
      const dir = join(workspace(), app);
      await tarikTerbaru(git, dir);
      const ada = await shaAda(git, dir, shas);
      if (ada.length === 0) return;
      const keluaran = await git(dir, [
        "log",
        "--no-walk",
        "--name-status",
        "--format=%x01%H",
        ...ada,
      ]);
      // Angka baris itu pelengkap: kalau panggilan numstat-nya gagal (git tua, repo
      // rusak), daftar berkasnya jangan ikut hilang — biarkan angkanya kosong.
      let angka = new Map<string, Map<string, AngkaBaris>>();
      try {
        angka = uraiAngkaBaris(
          await git(dir, ["log", "--no-walk", "--numstat", "--format=%x01%H", ...ada]),
        );
      } catch {
        // sengaja ditelan; lihat catatan di atas.
      }
      for (const [sha, perubahan] of uraiPerubahan(keluaran)) {
        const perBerkas = angka.get(sha);
        peta.set(
          sha,
          perubahan.map((item) => ({
            ...item,
            tambah: perBerkas?.get(item.berkas)?.tambah ?? null,
            hapus: perBerkas?.get(item.berkas)?.hapus ?? null,
          })),
        );
      }
    });

  await Promise.allSettled(tugas);
  return peta;
}

/** Ukuran teks isi perubahan yang dikirim ke dashboard; lebih dari ini dipotong. */
const BATAS_ISI = 200_000;

/**
 * Isi perubahan satu commit — baris kodenya, bukan cuma daftar berkasnya.
 * Dipotong di batas baris: baris yang terbelah tengah lebih menyesatkan daripada
 * tidak ada, dan sisanya ditandai `dipotong` supaya halaman bilang apa adanya.
 *
 * `null` = commit itu tidak ada di salinan repo (belum ditarik, atau sudah
 * hilang). Beda dari commit yang isinya memang kosong — yang itu tetap punya
 * teks kosong, bukan null.
 */
export async function bacaIsiPerubahan(
  app: string,
  sha: string,
  path?: string,
  git: ExecGit = execGit,
  workspace: () => string = jalurWorkspace,
): Promise<IsiPerubahan | null> {
  const dir = join(workspace(), app);
  await tarikTerbaru(git, dir);
  const [ada] = await shaAda(git, dir, [sha]);
  if (!ada) return null;

  const berkas = path?.trim() || undefined;
  const keluaran = await git(dir, [
    "show",
    "--patch",
    "--no-color",
    "--no-ext-diff",
    // Kepala commit sudah tampil di laci; yang diminta di sini isinya saja.
    "--format=",
    ada,
    ...(berkas ? ["--", berkas] : []),
  ]);
  if (keluaran.length <= BATAS_ISI) return { sha: ada, teks: keluaran, dipotong: false };

  const potong = keluaran.lastIndexOf("\n", BATAS_ISI);
  return {
    sha: ada,
    teks: keluaran.slice(0, potong > 0 ? potong : BATAS_ISI),
    dipotong: true,
  };
}
