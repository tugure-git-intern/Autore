import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { PullRequestRingkas, StatusPullRequest } from "@autore/contracts";
import { REPO_GITHUB } from "./connect";
import { jalurWorkspace } from "./workspace";

/** Sama dengan `kerja.ts`: satu menit cukup, dan 11 repo tetap jauh di bawah batas. */
const CACHE_MS = 60_000;

/** Jumlah PR yang diambil per repo; halaman ringkas, bukan daftar lengkap. */
const PER_PAGE = 10;

const NAMA_SEGMEN = "release-state";

export type AppRepo = { app: string; owner: string; repo: string };

export type HasilPullRequest = {
  data: PullRequestRingkas[];
  status: StatusPullRequest;
};

/**
 * Token GitHub dibaca dari `~/.config/autore/github.token` (0600), bukan `web/.env`:
 * `.env` hidup di dalam pohon repo dan gerbang keamanan menolak secret di sana.
 * `GITHUB_TOKEN` di environment tetap menang supaya unit bisa menimpanya.
 */
function tokenGithub(env: NodeJS.ProcessEnv = process.env): string {
  const dariEnv = env.GITHUB_TOKEN?.trim();
  if (dariEnv) return dariEnv;
  const beranda = env.HOME ?? "";
  if (!beranda) return "";
  try {
    return readFileSync(join(beranda, ".config", "autore", "github.token"), "utf8").trim();
  } catch {
    return "";
  }
}

export type FetchImpl = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<Response>;

type PrApi = {
  number: number;
  title: string;
  html_url: string;
  created_at: string;
  draft?: boolean;
  user?: { login?: string } | null;
  /** `ref` = nama cabang asal PR; dipakai mencocokkan build cabang. */
  head?: { ref?: string } | null;
};

const URL_REMOTE = /^\s*url\s*=\s*(\S+)\s*$/;

/**
 * Repo tiap app dari clone lokal di workspace (`<app>/.git/config`).
 *
 * Ledger saja tidak cukup: ia hanya merekam app yang SUDAH pernah build, jadi app
 * yang sedang dikerjakan pertama kali - justru yang paling perlu dilihat QA -
 * tidak punya entri. Clone lokal ada sejak app didaftarkan.
 */
function petaDariClone(
  workspace: string,
  hanyaApp?: (app: string) => boolean,
): Map<string, { owner: string; repo: string }> {
  const peta = new Map<string, { owner: string; repo: string }>();
  let entri: string[];
  try {
    entri = readdirSync(workspace);
  } catch {
    return peta;
  }
  for (const app of entri) {
    if (hanyaApp && !hanyaApp(app)) continue;
    let config: string;
    try {
      config = readFileSync(join(workspace, app, ".git", "config"), "utf8");
    } catch {
      continue;
    }
    const baris = config.split("\n").find((isi) => URL_REMOTE.test(isi));
    const url = baris?.match(URL_REMOTE)?.[1] ?? "";
    const cocok = url.match(REPO_GITHUB);
    if (!cocok) continue;
    peta.set(app, { owner: cocok[1], repo: cocok[2] });
  }
  return peta;
}

/**
 * Peta app → repo. Clone lokal jadi dasar (lengkap), ledger menimpanya (lebih baru
 * kalau app pernah pindah repo). Keduanya sudah ada; tidak ada konfigurasi ketiga.
 */
export function petaRepo(
  workspace: string,
  hanyaApp?: (app: string) => boolean,
): Map<string, { owner: string; repo: string }> {
  const peta = new Map<string, { owner: string; repo: string; ts: string }>();
  for (const [app, isi] of petaDariClone(workspace, hanyaApp)) {
    peta.set(app, { ...isi, ts: "" });
  }
  const dir = join(workspace, NAMA_SEGMEN);
  let berkas: string[];
  try {
    berkas = readdirSync(dir).filter((nama) => nama.endsWith(".jsonl")).sort();
  } catch {
    return new Map(
      [...peta.entries()].map(([app, isi]) => [app, { owner: isi.owner, repo: isi.repo }]),
    );
  }
  for (const nama of berkas) {
    let isi: string;
    try {
      isi = readFileSync(join(dir, nama), "utf8");
    } catch {
      continue;
    }
    for (const baris of isi.split("\n")) {
      const teks = baris.trim();
      if (!teks) continue;
      let entri: { app?: unknown; repo_url?: unknown; ts?: unknown };
      try {
        entri = JSON.parse(teks) as typeof entri;
      } catch {
        continue;
      }
      const app = typeof entri.app === "string" ? entri.app : "";
      const url = typeof entri.repo_url === "string" ? entri.repo_url : "";
      const ts = typeof entri.ts === "string" ? entri.ts : "";
      if (!app || !url) continue;
      if (hanyaApp && !hanyaApp(app)) continue;
      const cocok = url.match(REPO_GITHUB);
      if (!cocok) continue;
      const lama = peta.get(app);
      if (lama && lama.ts >= ts) continue;
      peta.set(app, { owner: cocok[1], repo: cocok[2], ts });
    }
  }
  return new Map(
    [...peta.entries()].map(([app, isi]) => [app, { owner: isi.owner, repo: isi.repo }]),
  );
}

/** Satu repo: PR terbuka ringkas. Gagal apa pun → daftar kosong, bukan throw. */
async function ambilSatu(
  app: string,
  owner: string,
  repo: string,
  token: string,
  fetchImpl: FetchImpl,
): Promise<PullRequestRingkas[] | null> {
  const url = `https://api.github.com/repos/${owner}/${repo}/pulls?state=open&per_page=${PER_PAGE}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "autore-dashboard",
      },
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  let isi: unknown;
  try {
    isi = await res.json();
  } catch {
    return null;
  }
  if (!Array.isArray(isi)) return null;
  const hasil: PullRequestRingkas[] = [];
  for (const item of isi as PrApi[]) {
    if (typeof item?.number !== "number") continue;
    hasil.push({
      app,
      nomor: item.number,
      judul: typeof item.title === "string" ? item.title : "",
      penulis: item.user?.login ?? "",
      url: typeof item.html_url === "string" ? item.html_url : "",
      dibuat_pada: typeof item.created_at === "string" ? item.created_at : "",
      draft: item.draft === true,
      cabang: typeof item.head?.ref === "string" ? item.head.ref : "",
    });
  }
  return hasil;
}

let lastGood: PullRequestRingkas[] | undefined;
let lastGoodAt = 0;

/** Untuk pengujian: lupakan cache modul supaya satu tes tidak mewarisi tes lain. */
export function lupakanCachePullRequest(): void {
  lastGood = undefined;
  lastGoodAt = 0;
}

/**
 * PR terbuka semua aplikasi yang punya repo di ledger.
 *
 * Visibilitas, bukan gerbang: kegagalan GitHub tidak boleh menjatuhkan halaman
 * `/kerja`. Status "gagal" dikembalikan supaya halaman bisa mengatakannya.
 */
export async function ambilPullRequest(
  opsi: {
    workspace?: string;
    token?: string;
    fetchImpl?: FetchImpl;
    now?: () => number;
    hanyaApp?: (app: string) => boolean;
  } = {},
): Promise<HasilPullRequest> {
  const token = opsi.token ?? tokenGithub();
  if (!token) return { data: [], status: "belum_dikonfigurasi" };

  const cap = (opsi.now ?? Date.now)();
  if (lastGood && cap - lastGoodAt < CACHE_MS) return { data: lastGood, status: "ok" };

  const peta = petaRepo(opsi.workspace ?? jalurWorkspace(), opsi.hanyaApp);
  if (peta.size === 0) return { data: [], status: "ok" };

  const fetchImpl = opsi.fetchImpl ?? (globalThis.fetch as FetchImpl);
  // Paralel: 11 repo × ~200 ms berurutan akan menahan halaman setengah detik lebih lama.
  const bagian = await Promise.all(
    [...peta.entries()].map(([app, isi]) =>
      ambilSatu(app, isi.owner, isi.repo, token, fetchImpl),
    ),
  );
  // Satu repo gagal bukan alasan membuang yang lain: hanya kalau SEMUA gagal
  // statusnya "gagal", dan data terakhir yang baik tetap dipakai.
  const berhasil = bagian.filter((item): item is PullRequestRingkas[] => item !== null);
  if (berhasil.length === 0) {
    if (lastGood) return { data: lastGood, status: "gagal" };
    return { data: [], status: "gagal" };
  }
  const data = berhasil.flat();
  lastGood = data;
  lastGoodAt = cap;
  return { data, status: "ok" };
}
