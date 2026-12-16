import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ambilPullRequest,
  lupakanCachePullRequest,
  petaRepo,
  type FetchImpl,
} from "./pull-request";

const APP = "cek";
const REPO = "https://github.com/MAliffadlan/cek.git";

/** Workspace sementara: ledger nyata tidak boleh tersentuh tes. */
function workspace(event: Array<Record<string, unknown>>): string {
  const dir = mkdtempSync(join(tmpdir(), "autore-pr-"));
  const segmen = join(dir, "release-state");
  mkdirSync(segmen);
  const isi = event.map((item, i) => JSON.stringify({ id: `evt-${i}`, ...item })).join("\n");
  writeFileSync(join(segmen, "2026-12.jsonl"), `${isi}\n`, "utf8");
  return dir;
}

const prApi = (nomor: number, extra: Record<string, unknown> = {}) => ({
  number: nomor,
  title: `Perbaikan ${nomor}`,
  html_url: `https://github.com/MAliffadlan/cek/pull/${nomor}`,
  created_at: "2026-12-10T03:00:00Z",
  draft: false,
  user: { login: "budi" },
  head: { ref: "uji/cabang-qa" },
  ...extra,
});

function jawab(isi: unknown, status = 200): FetchImpl {
  return async () =>
    ({ ok: status >= 200 && status < 300, status, json: async () => isi }) as Response;
}

beforeEach(() => lupakanCachePullRequest());

describe("peta app ke repo dari ledger", () => {
  it("mengambil owner/repo dari repo_url yang sudah direkam ledger", () => {
    const ws = workspace([{ app: APP, repo_url: REPO, ts: "2026-12-10T00:00:00Z" }]);
    const peta = petaRepo(ws);
    expect(peta.get(APP)).toEqual({ owner: "MAliffadlan", repo: "cek" });
  });

  it("melewati app yang tidak diizinkan, ledger tanpa repo_url, dan URL bukan GitHub", () => {
    const ws = workspace([
      { app: "cek", repo_url: REPO, ts: "2026-12-10T00:00:00Z" },
      { app: "lain", repo_url: "https://github.com/a/lain.git", ts: "2026-12-10T00:00:00Z" },
      { app: "tanpa", repo_url: "", ts: "2026-12-10T00:00:00Z" },
      { app: "bukan", repo_url: "https://gitlab.com/a/b.git", ts: "2026-12-10T00:00:00Z" },
    ]);
    const peta = petaRepo(ws, (app) => app === APP);
    expect([...peta.keys()]).toEqual([APP]);
  });

  it("event terbaru menang saat repo aplikasi pindah", () => {
    const ws = workspace([
      { app: APP, repo_url: "https://github.com/lama/cek.git", ts: "2026-12-01T00:00:00Z" },
      { app: APP, repo_url: REPO, ts: "2026-12-10T00:00:00Z" },
    ]);
    expect(petaRepo(ws).get(APP)).toEqual({ owner: "MAliffadlan", repo: "cek" });
  });

  it("clone lokal menutup app yang belum pernah build (belum ada di ledger)", () => {
    const ws = workspace([]);
    // `kol` sudah didaftarkan (clone ada) tapi belum pernah build: ledger kosong.
    mkdirSync(join(ws, "kol", ".git"), { recursive: true });
    writeFileSync(
      join(ws, "kol", ".git", "config"),
      '[remote "origin"]\n\turl = https://github.com/tugure-reasuransi/kol.git\n',
      "utf8",
    );
    expect(petaRepo(ws).get("kol")).toEqual({ owner: "tugure-reasuransi", repo: "kol" });
  });

  it("ledger menang atas clone saat app pindah repo", () => {
    const ws = workspace([
      { app: APP, repo_url: REPO, ts: "2026-12-10T00:00:00Z" },
    ]);
    mkdirSync(join(ws, APP, ".git"), { recursive: true });
    writeFileSync(
      join(ws, APP, ".git", "config"),
      '[remote "origin"]\n\turl = https://github.com/lama/cek.git\n',
      "utf8",
    );
    expect(petaRepo(ws).get(APP)).toEqual({ owner: "MAliffadlan", repo: "cek" });
  });

  it("clone dengan remote bukan GitHub dilewati", () => {
    const ws = workspace([]);
    mkdirSync(join(ws, "lain", ".git"), { recursive: true });
    writeFileSync(
      join(ws, "lain", ".git", "config"),
      '[remote "origin"]\n\turl = git@gitlab.com:a/b.git\n',
      "utf8",
    );
    expect(petaRepo(ws).size).toBe(0);
  });

  it("workspace tanpa folder release-state menghasilkan peta kosong, bukan error", () => {
    const kosong = mkdtempSync(join(tmpdir(), "autore-pr-"));
    expect(petaRepo(kosong).size).toBe(0);
  });
});

describe("pembacaan PR terbuka", () => {
  it("tanpa token: belum_dikonfigurasi dan tidak ada request", async () => {
    let dipanggil = 0;
    const hasil = await ambilPullRequest({
      token: "",
      workspace: workspace([{ app: APP, repo_url: REPO, ts: "2026-12-10T00:00:00Z" }]),
      fetchImpl: async () => {
        dipanggil += 1;
        return { ok: true, status: 200, json: async () => [] } as Response;
      },
    });
    expect(hasil).toEqual({ data: [], status: "belum_dikonfigurasi" });
    expect(dipanggil).toBe(0);
  });

  it("memetakan PR ke app-nya, termasuk penanda draft", async () => {
    const hasil = await ambilPullRequest({
      token: "t",
      workspace: workspace([{ app: APP, repo_url: REPO, ts: "2026-12-10T00:00:00Z" }]),
      fetchImpl: jawab([prApi(12), prApi(13, { draft: true })]),
    });
    expect(hasil.status).toBe("ok");
    expect(hasil.data).toHaveLength(2);
    expect(hasil.data[0]).toMatchObject({
      app: APP,
      nomor: 12,
      penulis: "budi",
      draft: false,
      cabang: "uji/cabang-qa",
    });
    expect(hasil.data[1]).toMatchObject({ nomor: 13, draft: true });
  });

  it("HTTP 401 jadi status gagal tanpa throw", async () => {
    const hasil = await ambilPullRequest({
      token: "t",
      workspace: workspace([{ app: APP, repo_url: REPO, ts: "2026-12-10T00:00:00Z" }]),
      fetchImpl: jawab({ message: "Bad credentials" }, 401),
    });
    expect(hasil).toEqual({ data: [], status: "gagal" });
  });

  it("satu repo gagal tidak membuang PR repo lain", async () => {
    const ws = workspace([
      { app: "cek", repo_url: REPO, ts: "2026-12-10T00:00:00Z" },
      { app: "lain", repo_url: "https://github.com/a/lain.git", ts: "2026-12-10T00:00:00Z" },
    ]);
    const hasil = await ambilPullRequest({
      token: "t",
      workspace: ws,
      fetchImpl: async (url) =>
        url.includes("/a/lain/")
          ? ({ ok: false, status: 404, json: async () => ({}) } as Response)
          : ({ ok: true, status: 200, json: async () => [prApi(12)] } as Response),
    });
    expect(hasil.status).toBe("ok");
    expect(hasil.data.map((item) => item.app)).toEqual([APP]);
  });

  it("cache menahan request kedua dalam satu menit", async () => {
    let dipanggil = 0;
    const opsi = {
      token: "t",
      workspace: workspace([{ app: APP, repo_url: REPO, ts: "2026-12-10T00:00:00Z" }]),
      fetchImpl: async () => {
        dipanggil += 1;
        return { ok: true, status: 200, json: async () => [prApi(12)] } as Response;
      },
      now: () => 1_000_000,
    };
    await ambilPullRequest(opsi);
    await ambilPullRequest(opsi);
    expect(dipanggil).toBe(1);
  });

  it("ledger tanpa repo sama sekali: ok dan kosong, bukan gagal", async () => {
    const hasil = await ambilPullRequest({
      token: "t",
      workspace: mkdtempSync(join(tmpdir(), "autore-pr-")),
    });
    expect(hasil).toEqual({ data: [], status: "ok" });
  });
});
