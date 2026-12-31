import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { catatAudit, type PencatatAudit } from "./audit";
import { bacaRegistry, catatAplikasi, tulisRegistryAtomik } from "./registry";
import { aksiBerjalan, ambilKunci, pemegangKunci } from "./kunci";
import { promisify } from "node:util";
import { argvQuickStart, peringatanDariOutput, repoDariOutput, type QuickStartInput } from "./quick-start";
import { argvConnect, tahapGagalDariOutput, type ConnectInput } from "./connect";
import { argvHapusApp, bersihkanAnsi } from "./hapus-app";
import type { Identitas } from "./session";
import { loadDashboardStatus, resetStatusCache, type RunAutore } from "./status";

const execFileAsync = promisify(execFile);

export type SpawnResult = { exitCode: number; stdout: string; stderr: string };
export type SpawnOptions = {
  shell: false;
  timeout: number;
  cwd: string;
  env: NodeJS.ProcessEnv;
};
/** Menyelesaikan hasil untuk exit code apa pun; melempar dengan `code` "ETIMEDOUT"/"ENOENT" saat gagal jalan. */
export type SpawnAction = (file: string, args: string[], options: SpawnOptions) => Promise<SpawnResult>;

export type ActionKind = "deploy" | "scan" | "quick-start" | "connect" | "remove";

/**
 * Jenis aksi yang dijalankan lewat `run` (tanpa lock khusus quick-start/connect).
 * Tipe sempit + tabel dispatch: tanpa itu jenis asing (mis. "remove") lolos ke
 * `else` dan diam-diam menjalankan scan.
 */
export type KindJalankan = "deploy" | "scan";

export type ActionResult =
  | {
      ok: true;
      status: 200;
      action: ActionKind;
      target: string;
      /** Hanya quick-start/connect: URL repo GitHub yang dibaca dari keluaran CLI. */
      repo?: string;
      /** Hanya quick-start/connect: peringatan CLI (mis. repo belum punya /health), bila ada. */
      peringatan?: string;
      output: string;
    }
  | {
      ok: false;
      status: 400 | 404 | 409 | 422 | 503 | 504;
      error: string;
      output?: string;
      /** Hanya connect: folder sisa percobaan sebelumnya bisa dilanjutkan (`--resume`). */
      bisaLanjut?: true;
      /** Hanya connect: halaman Collaborators repo, kalau push ditolak karena izin. */
      undangUrl?: string;
      /** Hanya connect: akun GitHub yang perlu diundang. */
      undangAkun?: string;
    };

/** Id aplikasi dari registry: cukup ketat untuk menolak "/", "..", spasi, dan NUL. */
const APP_ID = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Nama app dari `registry.tsv` mentah: kolom pertama tiap baris, tanpa syarat
 * kolom lain ada atau portnya angka. `bacaRegistry` membuang baris legacy dan
 * baris ber-port rusak, sedangkan CLI `hapus-app` justru menghapus baris seperti
 * itu — daftar ini yang dipakai gerbang hapus supaya API tidak lebih ketat
 * daripada CLI, dan app paling perlu dibersihkan tidak malah ditolak.
 */
function namaDiRegistry(isi: string): string[] {
  return isi
    .split("\n")
    .map((baris) => baris.split("\t")[0].trim())
    .filter((nama) => nama !== "");
}

const MAX_OUTPUT = 4_000;
const MAX_BUFFER = 1024 * 1024;
const TIMEOUT: Record<ActionKind, number> = {
  deploy: 180_000,
  scan: 60_000,
  "quick-start": 180_000,
  connect: 180_000,
  remove: 120_000,
};

/**
 * Cangkang tipis di atas `execFile`: satu tempat yang tahu cara menerjemahkan
 * exit code, timeout, dan perintah-hilang menjadi hasil/kegagalan yang bisa dibaca.
 * `shell: false` di sini bukan pilihan gaya — argv tidak pernah lewat shell.
 */
export async function spawnAutore(
  file: string,
  args: string[],
  options: SpawnOptions,
): Promise<SpawnResult> {
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      shell: options.shell,
      timeout: options.timeout,
      cwd: options.cwd,
      env: options.env,
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    const failure = error as {
      code?: unknown;
      killed?: boolean;
      signal?: string | null;
      stdout?: string;
      stderr?: string;
    };
    if (failure.killed || failure.signal) {
      throw Object.assign(new Error(`${file} melewati batas waktu`), { code: "ETIMEDOUT" });
    }
    if (typeof failure.code === "number") {
      return { exitCode: failure.code, stdout: failure.stdout ?? "", stderr: failure.stderr ?? "" };
    }
    throw Object.assign(new Error(`gagal menjalankan ${file}`), { code: failure.code ?? "ESPAWN" });
  }
}

function capped(text: string): string {
  return text.length <= MAX_OUTPUT ? text : text.slice(0, MAX_OUTPUT);
}

function failed(status: 400 | 404 | 409 | 422 | 503 | 504, error: string, output?: string): ActionResult {
  return output === undefined ? { ok: false, status, error } : { ok: false, status, error, output };
}

/**
 * Baris terakhir CLI yang bukan data progres, tanpa kode warna. CLI sudah menulis
 * sebab yang spesifik (mis. "Push ditolak GitHub (403): akun ... tidak punya izin
 * tulis"), jadi pesan 422 meneruskannya alih-alih hanya menyebut nama tahap.
 */
export function alasanDariOutput(output: string): string {
  const baris = output
    .split("\n")
    .map((isi) => bersihkanAnsi(isi).trim())
    .filter((isi) => isi !== "" && !isi.startsWith("@@AUTORE "));
  return baris.length ? baris[baris.length - 1].slice(0, 400) : "";
}

/**
 * Pesan 422 untuk quick-start/connect. Tahap gagal dari CLI (`jenkins`, `kirim`, ...)
 * disebut supaya user tahu bagian mana yang harus diulang: push yang sudah sukses tidak
 * boleh terlihat seperti kegagalan total dan sebaliknya. Sebab dari CLI ditempel di
 * belakangnya: "gagal di tahap kirim" saja tidak memberi tahu apa yang harus diperbaiki.
 */
export function pesanGagalBaru(kind: "quick-start" | "connect", exitCode: number, output: string): string {
  const tahap = tahapGagalDariOutput(output);
  const alasan = alasanDariOutput(output);
  const ringkas = tahap
    ? `${kind} gagal di tahap ${tahap} (kode ${exitCode})`
    : `${kind} keluar dengan kode ${exitCode}`;
  return alasan ? `${ringkas}: ${alasan}` : ringkas;
}

/** URL remote `origin` dari checkout yang sudah ada, atau null kalau tak terbaca. */
async function asalRepoCheckout(dir: string): Promise<string | null> {
  const isi = await readFile(join(dir, ".git", "config"), "utf8").catch(() => "");
  // `match`, bukan `exec`: gate keamanan repo memblokir pemanggilan exec().
  const cocok = isi.match(/^[ \t]*url[ \t]*=[ \t]*(\S+)[ \t]*$/m);
  return cocok ? cocok[1] : null;
}

/**
 * `git@github.com:o/r.git`, `ssh://git@github.com/o/r` dan `https://github.com/o/r`
 * menunjuk repo yang sama. Dipakai supaya folder sisa percobaan hanya dilanjutkan
 * kalau memang repo yang sama — bukan menimpa checkout repo lain yang kebetulan
 * bernama sama.
 */
function samaRepo(a: string, b: string): boolean {
  const norm = (u: string) =>
    u
      .trim()
      .replace(/^git@([^:]+):/, "https://$1/")
      .replace(/^ssh:\/\/git@/, "https://")
      .replace(/\.git$/, "")
      .replace(/\/+$/, "")
      .toLowerCase();
  return norm(a) === norm(b);
}

/**
 * Petunjuk izin untuk kegagalan connect: kalau GitHub menolak push karena akun
 * bot belum jadi collaborator, dashboard bisa menawarkan tautan undang langsung
 * ke halaman yang benar. Tanpa ini user harus mencari sendiri repo -> Settings ->
 * Collaborators, dan pesan "403" saja tidak memberi tahu langkah itu.
 */
export function petunjukIzin(
  output: string,
  repo: string,
): { undangUrl?: string; undangAkun?: string } {
  // `match`, bukan `exec`: gate keamanan repo memblokir pemanggilan exec().
  const teks = bersihkanAnsi(output);
  const akun = teks.match(/denied to ([A-Za-z0-9-]+)/)?.[1];
  if (!akun) return {};
  const cocok = teks.match(/https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)/);
  const owner = cocok?.[1];
  const nama = (cocok?.[2] ?? repo.split("/").pop() ?? "").replace(/\.git$/, "");
  if (!owner || !nama) return { undangAkun: akun };
  return { undangUrl: `https://github.com/${owner}/${nama}/settings/access`, undangAkun: akun };
}

export type Actions = ReturnType<typeof hatchActions>;

/**
 * Aksi yang boleh dijalankan dashboard. TypeScript tidak pernah menyusun argv dari
 * teks yang datang dari browser: id aplikasi hanya dipakai sebagai kunci pencarian,
 * dan path selalu dibentuk di sini dari `workspace` yang dikonfigurasi unit.
 */
/** Aplikasi dianggap nyata kalau CLI meninggalkan foldernya di workspace. */
async function folderAda(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Aplikasi yang dibuat lewat dashboard WAJIB masuk `registry.tsv`, karena daftar
 * aplikasi di dashboard dibaca dari file itu. Gagal mencatat tidak boleh
 * menyembunyikan hasil aksinya, jadi pesannya cuma ditempel ke keluaran.
 */
async function catatKeRegistry(workspace: string, dir: string, nama: string): Promise<string> {
  if (!(await folderAda(dir))) return "";
  try {
    return `terdaftar di registry (port ${await catatAplikasi(workspace, nama, { dir })})`;
  } catch (error) {
    return `gagal menambah "${nama}" ke registry.tsv: ${String(error)}`;
  }
}

/**
 * Argv `deploy`: target selalu per-aplikasi (lihat `run`), dan identitas sesi —
 * kalau ada — jadi author commit di repo aplikasi (audit trail). Tanpa identitas
 * CLI memakai bot `Autore CLI` supaya pemakaian dari terminal tidak berubah.
 */
export function argvDeploy(dir: string, author?: Identitas): string[] {
  const args = ["deploy", "--path", dir];
  if (author) args.push("--author-name", author.nama, "--author-email", author.email);
  return args;
}

type PerakitArgv = (dir: string, author?: Identitas) => string[];

const ARGV_JALANKAN: Record<KindJalankan, PerakitArgv> = {
  deploy: (dir, author) => argvDeploy(dir, author),
  scan: (dir) => ["scan", "--no-docker", "--path", dir],
};

export function hatchActions(deps: {
  workspace: string;
  run: RunAutore;
  spawn: SpawnAction;
  bin?: string;
  /** Jejak aksi; default menulis JSONL ke `~/.local/state/autore/audit.log`. */
  audit?: PencatatAudit;
  /** Org tujuan repo baru; default dari `AUTORE_DEFAULT_ORG`. */
  orgBawaan?: string;
}) {
  const bin = deps.bin || process.env.AUTORE_BIN || "autore";
  const orgBawaan = (deps.orgBawaan ?? process.env.AUTORE_DEFAULT_ORG ?? "").trim();
  const workspace = deps.workspace.trim();
  const audit = deps.audit ?? catatAudit;
  // Kunci tulis tinggal di kunci.ts supaya deploy, scan, quick-start, dan approval
  // berbagi SATU ruang kunci per aplikasi (K2) — bukan satu map per modul, yang
  // akan membuat approve dan deploy bisa menyentuh aplikasi sama bersamaan.

  async function resolveTarget(
    id: string,
  ): Promise<{ ok: true; dir: string } | { ok: false; status: 400 | 404 | 503; error: string }> {
    if (!APP_ID.test(id)) {
      return { ok: false, status: 400, error: `id aplikasi tidak sah: ${JSON.stringify(id)}` };
    }

    let listed: string[];
    try {
      const status = await loadDashboardStatus(deps.run);
      // Data basi berarti `autore status` sedang gagal: untuk aksi yang mengubah
      // sistem, daftar lama tidak cukup — lebih baik menolak daripada menebak.
      if (status.stale) {
        return { ok: false, status: 503, error: "daftar aplikasi basi (autore status gagal)" };
      }
      listed = status.data.applications.map((app) => app.id);
    } catch {
      return { ok: false, status: 503, error: "daftar aplikasi tidak bisa dibaca dari autore status" };
    }
    if (!listed.includes(id)) {
      const isiRegistry = await readFile(join(workspace, "registry.tsv"), "utf8").catch(() => "");
      const terdaftar = bacaRegistry(isiRegistry).map((item) => item.nama);
      if (!terdaftar.includes(id)) {
        return { ok: false, status: 404, error: `aplikasi "${id}" tidak terdaftar` };
      }
    }

    // Lapis ketiga: path hasil gabungan tetap harus satu tingkat di bawah workspace.
    const dir = join(workspace, id);
    if (dirname(resolve(dir)) !== resolve(workspace)) {
      return { ok: false, status: 400, error: `path aplikasi keluar dari workspace: ${id}` };
    }
    try {
      if (!(await stat(dir)).isDirectory()) {
        return { ok: false, status: 404, error: `direktori aplikasi "${id}" bukan direktori` };
      }
    } catch {
      return { ok: false, status: 404, error: `direktori aplikasi "${id}" tidak ditemukan` };
    }
    return { ok: true, dir };
  }

  /**
   * Buang baris `registry.tsv` yang ditambahkan percobaan yang gagal.
   *
   * CLI sudah membatalkan entrinya sendiri, tapi itu tidak berlaku kalau prosesnya
   * dibunuh (timeout). Baris milik aplikasi lain tidak disentuh: yang dihapus hanya
   * nama ini, dan hanya kalau namanya memang belum ada sebelum aksi dijalankan.
   */
  async function buangBarisRegistryBaru(
    workspace: string,
    nama: string,
    sebelum: string,
  ): Promise<string> {
    if (namaDiRegistry(sebelum).includes(nama)) return "";
    const path = join(workspace, "registry.tsv");
    const sesudah = await readFile(path, "utf8").catch(() => null);
    if (sesudah === null) return "";
    const sisa = sesudah
      .split("\n")
      .filter((baris) => baris.split("\t")[0].trim() !== nama)
      .join("\n");
    if (sisa === sesudah) return "";
    try {
      await tulisRegistryAtomik(workspace, sisa);
      return `entri registry "${nama}" dibatalkan karena aksi gagal`;
    } catch {
      return "";
    }
  }

  /**
   * App dianggap ada untuk keperluan hapus kalau punya baris `registry.tsv` ATAU
   * muncul di `autore status`. Folder TIDAK diperiksa: app yatim (folder sudah
   * hilang) justru yang paling perlu dibersihkan, sedangkan `resolveTarget` akan
   * menolaknya.
   *
   * "tidak-ada" hanya disimpulkan bila KEDUA sumber terbaca. Registry gagal dibaca
   * atau status gagal = kita tidak tahu; menjawab 404 di keadaan itu menyuruh user
   * percaya app-nya sudah hilang padahal mungkin masih ada.
   */
  type KeberadaanApp = "ada" | "tidak-ada" | "tidak-bisa-dipastikan";

  async function keberadaanApp(id: string): Promise<KeberadaanApp> {
    let namaRegistry: string[] = [];
    let registryTerbaca = true;
    try {
      namaRegistry = namaDiRegistry(await readFile(join(workspace, "registry.tsv"), "utf8"));
    } catch (error) {
      // ENOENT = workspace belum pernah menulis registry, jadi "terbaca kosong".
      registryTerbaca = (error as { code?: unknown }).code === "ENOENT";
    }
    if (namaRegistry.includes(id)) return "ada";

    const st = await loadDashboardStatus(deps.run).catch(() => null);
    // Data basi = `autore status` sedang gagal: `lastGood` masih memegang daftar lama,
    // dan untuk aksi permanen daftar itu tidak boleh memutuskan "tidak ada" (atau
    // meneruskan hapus ke CLI) — sama seperti `resolveTarget`, hanya basi = tidak tahu.
    const namaStatus = st && !st.stale ? st.data.applications.map((app) => app.id) : null;
    if (namaStatus?.includes(id)) return "ada";
    return registryTerbaca && namaStatus ? "tidak-ada" : "tidak-bisa-dipastikan";
  }

  async function run(
    kind: KindJalankan,
    appId?: string,
    author?: Identitas,
  ): Promise<ActionResult> {
    if (!workspace) {
      return failed(503, "AUTORE_WORKSPACE belum diset di unit API");
    }

    // Tipe sempit tidak menahan teks asing saat runtime (rute bisa mengirim apa
    // saja): jenis di luar tabel ditolak sebelum kunci diambil atau CLI dijalankan.
    // `Object.hasOwn`, bukan indeks langsung: "toString"/"__proto__" ada di rantai
    // prototipe dan lolos sebagai "fungsi" (atau meledak saat dipanggil).
    if (!Object.hasOwn(ARGV_JALANKAN, kind)) {
      return failed(400, `jenis aksi "${kind}" tidak dikenal`);
    }
    const rakitan = ARGV_JALANKAN[kind];

    // Target selalu dari permintaan: tidak ada aplikasi yang ditentukan server, karena
    // tombol di dashboard selalu menunjuk aplikasi yang sedang dibuka.
    const id = (appId ?? "").trim();
    if (!id) {
      return failed(
        400,
        kind === "deploy"
          ? "body harus memuat app id aplikasi yang akan di-deploy"
          : "body harus memuat app id aplikasi yang akan dipindai",
      );
    }
    // quick-start menyentuh registry dan Jenkins, bukan cuma satu folder: aturan
    // lama (aksi lain menunggu selama quick-start jalan) dipertahankan.
    const globalsedang = aksiBerjalan();
    if (globalsedang === "quick-start" || globalsedang === "connect") {
      return failed(409, `aksi ${globalsedang} masih berjalan, tunggu sampai selesai`);
    }
    const sedang = pemegangKunci(id);
    if (sedang) {
      return failed(409, `aksi ${sedang} masih berjalan, tunggu sampai selesai`);
    }

    const lepas = ambilKunci(id, kind);
    if (!lepas) {
      return failed(409, `aksi ${pemegangKunci(id) ?? kind} masih berjalan, tunggu sampai selesai`);
    }
    try {
      const target = await resolveTarget(id);
      if (!target.ok) return failed(target.status, target.error);

      const args = rakitan(target.dir, author);

      let res: SpawnResult;
      try {
        res = await deps.spawn(bin, args, {
          shell: false,
          timeout: TIMEOUT[kind],
          cwd: workspace,
          // Tanpa TTY, git tidak boleh menggantung menunggu password.
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        });
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        // `exit: -1` = tidak pernah ada exit code dari CLI. Jejak tetap dicatat:
        // percobaan yang gagal jalan justru yang paling perlu ditelusuri.
        await audit({
          login: author?.login ?? "",
          email: author?.email ?? "",
          action: kind,
          target: id,
          exit: -1,
        });
        return code === "ETIMEDOUT"
          ? failed(504, `aksi ${kind} melewati batas waktu ${TIMEOUT[kind] / 1000} detik`)
          : failed(503, `gagal menjalankan perintah autore: ${String(code ?? error)}`);
      }

      const output = capped([res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n"));
      // Dicatat sebelum hasil dikembalikan, termasuk saat gagal: "siapa menekan
      // tombol" harus tetap ada walau deploy-nya berakhir 422.
      resetStatusCache();
      await audit({
        login: author?.login ?? "",
        email: author?.email ?? "",
        action: kind,
        target: id,
        exit: res.exitCode,
      });
      return res.exitCode === 0
        ? { ok: true, status: 200, action: kind, target: id, output }
        : failed(422, `aksi ${kind} keluar dengan kode ${res.exitCode}`, output);
    } finally {
      lepas();
    }
  }

  /**
   * Alur 1-klik: kerangka pipeline, repo GitHub, push, daftar ke Jenkins, build pertama.
   * Lock `busy` dipakai bersama deploy/scan - dua push ke repo yang sama tidak bisa
   * diselamatkan di sisi klien.
   *
   * `author` = identitas dari sesi dashboard; jadi author commit di repo (audit trail).
   */
  async function buatBaru(
    kind: "quick-start" | "connect",
    nama: string,
    args: string[],
    author?: Identitas,
    lanjut = false,
    urlRepo?: string,
  ): Promise<ActionResult> {
    if (!workspace) {
      return failed(503, "AUTORE_WORKSPACE belum diset di unit API");
    }
    const berjalan = aksiBerjalan();
    if (berjalan) {
      return failed(409, `aksi ${berjalan} masih berjalan, tunggu sampai selesai`);
    }

    const dir = join(workspace, nama);
    if (dirname(resolve(dir)) !== resolve(workspace)) {
      return failed(400, `nama aplikasi keluar dari workspace: ${nama}`);
    }
    let folderAdaSebelumnya = false;
    try {
      folderAdaSebelumnya = (await stat(dir)).isDirectory();
    } catch {
      // Belum ada: itu keadaan yang diinginkan.
    }
    if (folderAdaSebelumnya && !lanjut) {
      if (kind === "quick-start") {
        return failed(409, `folder aplikasi "${nama}" sudah ada di workspace`);
      }
      // `connect` pada folder yang sudah ada hampir selalu berarti percobaan
      // sebelumnya berhenti di tengah (mis. push ditolak 403) dan meninggalkan
      // checkout. Dulu API menjawab 409 "lanjutkan atau hapus" — padahal aplikasi
      // itu tidak muncul di dashboard (tidak ada di registry), jadi pertanyaannya
      // membingungkan dan berulang tiap kali user mencoba lagi.
      // Sekarang: kalau repo-nya sama, lanjutkan sendiri lewat `--resume`. Kalau
      // folder itu ternyata berisi repo LAIN, jangan ditimpa — minta nama lain.
      const terdaftar = bacaRegistry(
        await readFile(join(workspace, "registry.tsv"), "utf8").catch(() => ""),
      ).some((baris) => baris.nama === nama);
      if (terdaftar) {
        return failed(
          409,
          `aplikasi "${nama}" sudah terdaftar; hapus dulu aplikasinya kalau mau menyambungkan ulang`,
        );
      }
      const repoLama = await asalRepoCheckout(dir);
      if (repoLama && urlRepo && !samaRepo(repoLama, urlRepo)) {
        return failed(
          409,
          `folder "${nama}" berisi checkout repo lain (${repoLama}); pakai nama aplikasi lain atau hapus foldernya`,
        );
      }
      lanjut = true;
      if (!args.includes("--resume")) args.push("--resume");
    }

    // Kunci per aplikasi (K2): aplikasi lama atau sedang deploy juga ikut menahan
    // nama ini. Spawn yang benar-benar jalan sudah ditolak `aksiBerjalan` di atas.
    const lepas = ambilKunci(nama, kind);
    if (!lepas) {
      return failed(
        409,
        `aksi ${pemegangKunci(nama) ?? kind} masih berjalan, tunggu sampai selesai`,
      );
    }
    try {
      // Dibaca SEBELUM spawn: CLI (dan mock di tes) bisa menulis baris registry di
      // tengah aksi, jadi sesudah proses selesai tidak bisa lagi dibedakan mana baris
      // yang baru. Yang perlu diketahui: apakah nama ini sudah terdaftar sebelumnya.
      const registrySebelum = await readFile(join(workspace, "registry.tsv"), "utf8").catch(
        () => "",
      );
      let res: SpawnResult;
      try {
        res = await deps.spawn(bin, args, {
          shell: false,
          timeout: TIMEOUT[kind],
          cwd: workspace,
          env: {
            ...process.env,
            // Tanpa TTY, git tidak boleh menggantung menunggu password.
            GIT_TERMINAL_PROMPT: "0",
            AUTORE_PROGRESS: "json",
          },
        });
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        // Sama seperti `run`/`remove`: percobaan yang tidak sempat jalan tetap
        // meninggalkan jejak siapa yang menekan tombol (`exit: -1` = tidak pernah
        // ada exit code dari CLI).
        await audit({
          login: author?.login ?? "",
          email: author?.email ?? "",
          action: kind,
          target: nama,
          exit: -1,
        });
        if (code === "ETIMEDOUT") {
          return failed(
            504,
            `${kind} melewati batas waktu ${TIMEOUT[kind] / 1000} detik. ` +
              "Prosesnya mungkin masih jalan di Jenkins - periksa daftar pipeline sebelum mengulang.",
          );
        }
        return failed(503, `gagal menjalankan perintah autore: ${String(code ?? error)}`);
      }

      // Registri hanya ditulis kalau aplikasinya benar-benar nyata. Dulu baris
      // `registry.tsv` ditulis tanpa melihat exit code, jadi connect yang ditolak
      // GitHub di tahap push tetap muncul di dashboard sebagai aplikasi — padahal
      // tidak ada kode yang terkirim dan tidak ada job Jenkins.
      // Pengecualian: gagal di tahap `jenkins` berarti clone+push sudah sukses, jadi
      // repo-nya ada dan aplikasinya memang layak tampil (tinggal daftarkan job).
      const tahapGagal = res.exitCode === 0 ? null : tahapGagalDariOutput(res.stdout);
      const aplikasiNyata =
        res.exitCode === 0 || kind === "quick-start" || tahapGagal === "jenkins";
      const catatan = aplikasiNyata
        ? await catatKeRegistry(workspace, dir, nama)
        : await buangBarisRegistryBaru(workspace, nama, registrySebelum);
      const peringatan = peringatanDariOutput(res.stdout);
      resetStatusCache();
      const output = capped(
        [res.stdout.trim(), res.stderr.trim(), catatan].filter(Boolean).join("\n"),
      );
      await audit({
        login: author?.login ?? "",
        email: author?.email ?? "",
        action: kind,
        target: nama,
        exit: res.exitCode,
      });
      return res.exitCode === 0
        ? {
            ok: true,
            status: 200,
            action: kind,
            target: nama,
            repo: repoDariOutput(output),
            ...(peringatan ? { peringatan } : {}),
            output,
          }
        : failed(422, pesanGagalBaru(kind, res.exitCode, output), output);
    } finally {
      lepas();
    }
  }

  async function quickStart(input: QuickStartInput, author?: Identitas): Promise<ActionResult> {
    // Org kosong berarti org bawaan unit, bukan akun pemilik token. Connect tidak
    // ikut: repo itu sudah ada di GitHub, jadi pemiliknya tidak ditentukan di sini.
    const nilai = orgBawaan && !input.org ? { ...input, org: orgBawaan } : input;
    return buatBaru("quick-start", nilai.nama, argvQuickStart(workspace, nilai, author), author);
  }

  /** Repo dev yang sudah ada: clone → pipeline bila belum ada → push → daftar Jenkins. */
  async function connect(input: ConnectInput, author?: Identitas): Promise<ActionResult> {
    const hasil = await buatBaru(
      "connect",
      input.nama,
      argvConnect(workspace, input, author),
      author,
      input.lanjut === true,
      input.repo,
    );
    if (hasil.ok) return hasil;
    // Penolakan izin GitHub bukan kegagalan kode: tunjukkan halaman yang harus dibuka
    // supaya user tidak menebak di mana tombol undang collaborator berada.
    const petunjuk = petunjukIzin(hasil.output ?? hasil.error, input.repo);
    return Object.keys(petunjuk).length ? { ...hasil, ...petunjuk } : hasil;
  }

  /**
   * Hapus app permanen: job Jenkins + container + baris registry + folder.
   *
   * Beda dari deploy/scan, folder app boleh SUDAH hilang (app yatim) — jadi
   * `resolveTarget` tidak dipakai, ia menuntut folder ada. Keberadaan app cukup
   * dibuktikan lewat `appTerdaftar` (registry atau `autore status`).
   *
   * `konfirmasi` wajib sama persis dengan nama app: aksi permanen, salah ketik
   * harus berhenti sebelum CLI dipanggil.
   */
  async function remove(app: string, konfirmasi: string, author?: Identitas): Promise<ActionResult> {
    if (!workspace) {
      return failed(503, "AUTORE_WORKSPACE belum diset di unit API");
    }

    const id = (app ?? "").trim();
    if (!APP_ID.test(id)) {
      return failed(400, `id aplikasi tidak sah: ${JSON.stringify(id)}`);
    }
    if (konfirmasi !== id) {
      return failed(400, `konfirmasi tidak sama dengan nama aplikasi: ${JSON.stringify(konfirmasi)}`);
    }
    // remove menyentuh registry + Jenkins seperti quick-start, jadi aksi tulis
    // mana pun yang sedang berjalan cukup alasan untuk menolak.
    const berjalan = aksiBerjalan();
    if (berjalan) {
      return failed(409, `aksi ${berjalan} masih berjalan, tunggu sampai selesai`);
    }
    const sedang = pemegangKunci(id);
    if (sedang) {
      return failed(409, `aksi ${sedang} masih berjalan, tunggu sampai selesai`);
    }

    const lepas = ambilKunci(id, "remove");
    if (!lepas) {
      return failed(409, `aksi ${pemegangKunci(id) ?? "remove"} masih berjalan, tunggu sampai selesai`);
    }
    try {
      const ada = await keberadaanApp(id);
      if (ada === "tidak-bisa-dipastikan") {
        return failed(
          503,
          `tidak bisa memastikan keberadaan aplikasi "${id}": registry atau autore status gagal dibaca`,
        );
      }
      if (ada === "tidak-ada") {
        return failed(404, `aplikasi "${id}" tidak terdaftar`);
      }
      // Lapis path: gabungan tetap satu tingkat di bawah workspace (menahan "..").
      const dir = join(workspace, id);
      if (dirname(resolve(dir)) !== resolve(workspace)) {
        return failed(400, `path aplikasi keluar dari workspace: ${id}`);
      }

      let res: SpawnResult;
      try {
        res = await deps.spawn(bin, argvHapusApp(id, konfirmasi), {
          shell: false,
          timeout: TIMEOUT.remove,
          cwd: workspace,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        });
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        // Hapus itu permanen: walau CLI tidak sempat jalan, jejak "siapa menekan
        // tombol" harus ada (`exit: -1` = tidak pernah ada exit code dari CLI).
        await audit({
          login: author?.login ?? "",
          email: author?.email ?? "",
          action: "remove",
          target: id,
          exit: -1,
        });
        return code === "ETIMEDOUT"
          ? failed(504, `aksi remove melewati batas waktu ${TIMEOUT.remove / 1000} detik`)
          : failed(503, `gagal menjalankan perintah autore: ${String(code ?? error)}`);
      }

      // Keluaran hapus-app berwarna (escape ANSI + simbol ✔/✖): bersihkan dulu
      // supaya dashboard tidak menerima kode escape mentah.
      const output = capped(
        bersihkanAnsi([res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n")),
      );
      resetStatusCache();
      await audit({
        login: author?.login ?? "",
        email: author?.email ?? "",
        action: "remove",
        target: id,
        exit: res.exitCode,
      });
      return res.exitCode === 0
        ? { ok: true, status: 200, action: "remove", target: id, output }
        : failed(422, `aksi remove keluar dengan kode ${res.exitCode}`, output);
    } finally {
      lepas();
    }
  }

  return { run, quickStart, connect, remove };
}
