import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "@auth/core/jwt";
import { describe, expect, it, vi } from "vitest";
import type { SpawnAction, SpawnResult } from "./actions";
import type { ActivePayload, RunsPayload, SbomResult } from "@autore/contracts";
import { emptyRuns } from "./runs";
import { emptyActive } from "./active";

/**
 * Aksi sekarang butuh sesi. Cookie-nya asli (JWE dari @auth/core) supaya tes
 * guard-rail body tetap lewat middleware auth yang sama dengan produksi.
 */
const TEST_SECRET = randomBytes(40).toString("hex");
let cookieSah: string | undefined;

async function cookie() {
  cookieSah ??= `authjs.session-token=${await encode({
    token: { login: "alif", sub: "1" },
    secret: TEST_SECRET,
    salt: "authjs.session-token",
  })}`;
  return cookieSah;
}

/**
 * GET route baca dengan sesi. Sejak Tahap 4 `/api/{runs,active,releases,status,
 * version}` dijaga `requireSession`, jadi tes yang menguji isi payload harus
 * membawa cookie yang sah — sama seperti dashboard memanggilnya.
 */
async function baca(
  app: { request: (url: string, init?: RequestInit) => Response | Promise<Response> },
  jalur: string,
): Promise<Response> {
  return app.request(`http://localhost${jalur}`, { headers: { cookie: await cookie() } });
}

const STATUS = JSON.stringify({
  system_status: "idle",
  infra: { jenkins: "active", nexus: "active" },
  stats: { total_apps: 1, running_containers: 0 },
  repository_health: { score_percent: 0, total_repos: 1, gold: 0, silver: 0, bronze: 1 },
  applications: [
    {
      id: "tes-web",
      name: "tes-web",
      status: "unknown",
      last_build: "",
      commit_sha: "",
      security_issues: 0,
      deployed: false,
    },
  ],
  latest_pipeline: {
    status: "idle",
    failure_reason: "",
    stages: [],
    security_summary: "",
    commit_sha: "",
    author: "",
    raw_log: [],
  },
});

const ok = (): SpawnResult => ({ exitCode: 0, stdout: "lulus", stderr: "" });

/** Satu baris `applications[]` seperti yang ditulis `autore status --json`. */
const appJson = (id: string) => ({
  id,
  name: id,
  status: "unknown",
  last_build: "",
  commit_sha: "",
  security_issues: 0,
  deployed: false,
});

/** Satu kartu berjalan + satu menunggu, seperti kontrak `autore active --json`. */
const ACTIVE: ActivePayload = {
  generated_at: "2026-11-05T03:40:00Z",
  active: [
    {
      app: "tes-web",
      number: 42,
      status: "running",
      branch: "main",
      commit_sha: "3878d9307475eb84316edde4e77f63fd0b98ae4e",
      author: "Uji <uji@example.test>",
      started_at: "2026-11-05T03:23:08Z",
      url: "http://192.168.0.89:8080/job/tes-web/42",
    },
    {
      app: "ui-demo",
      number: 0,
      status: "queued",
      branch: "",
      commit_sha: "",
      author: "",
      started_at: "2026-11-05T03:25:00Z",
      url: "http://192.168.0.89:8080/job/ui-demo",
    },
  ],
  counts: { running: 1, queued: 1 },
};

/** Modul cabang dipalsukan: tes rute tidak boleh menjalankan CLI sungguhan. */
vi.mock("./cabang", () => ({
  getCabang: vi.fn(async (app: string) => ({
    data: {
      app,
      job: `${app}-cabang`,
      ada_job: true,
      generated_at: "2026-12-15T20:19:30Z",
      cabang: [
        {
          nama: "uji/cabang-qa",
          build: 2,
          status: "passed",
          mulai: "2026-12-15T20:14:15Z",
          durasi_ms: 75_589,
          url: "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
        },
      ],
    },
    stale: false,
  })),
}));

async function freshApp() {
  vi.resetModules();
  return import("./index");
}

/** Snapshot bentuk baru: `autore status --json` setelah Task 1 (waktu tahap + gerbang). */
const STATUS_DENGAN_TAHAP = JSON.stringify({
  ...JSON.parse(STATUS),
  latest_pipeline: {
    ...JSON.parse(STATUS).latest_pipeline,
    stages: ["checkout", "scan"],
    stage_times: [
      { id: "checkout", at: "2026-11-04T10:01:06Z" },
      { id: "scan", at: "2026-11-04T10:01:12Z" },
    ],
    finished_at: "2026-11-04T10:01:51Z",
    gates_passed: 9,
    gates_total: 9,
  },
});

const RUNS = {
  generated_at: "2026-11-04T10:00:00Z",
  window_days: 7,
  runs: [
    {
      app: "tes-web",
      number: 8,
      status: "passed",
      duration_ms: 46892,
      started_at: "2026-11-04T10:01:06Z",
      commit_sha: "2dfd6ef3b42a965dd03c392095a116faf1c8a8c2",
      author: "Autore CLI <autore@tugu-re.com>",
      url: "http://192.168.0.89:8080/job/tes-web/8",
    },
  ],
  daily: [{ date: "2026-11-04", passed: 3, failed: 2 }],
  totals: { passed: 3, failed: 2, running: 0, dilewati: 0 },
} satisfies RunsPayload;

/** Aplikasi uji dengan spawn palsu: tidak ada proses nyata yang dijalankan. */
async function testApp(
  spawn: SpawnAction = vi.fn(async () => ok()),
  runs: () => Promise<{ data: RunsPayload; stale: boolean }> = async () => ({
    data: RUNS,
    stale: false,
  }),
  status: string = STATUS,
  active: () => Promise<{ data: ActivePayload; stale: boolean }> = async () => ({
    data: ACTIVE,
    stale: false,
  }),
) {
  const { createApp } = await freshApp();
  const { hatchActions } = await import("./actions");
  const dir = await workspace();
  return createApp(async () => status, hatchActions({
    workspace: dir,
    run: async () => status,
    spawn,
    bin: "autore",
    // Tes tidak boleh menulis ke audit log sungguhan milik mesin ini.
    audit: vi.fn(),
  }), runs, { secret: TEST_SECRET, allowed: ["alif"] }, active);
}

async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), "autore-api-"));
  await mkdir(join(dir, "tes-web"), { recursive: true });
  return dir;
}

const post = async (
  app: { request: (input: string, init?: RequestInit) => Response | Promise<Response> },
  path: string,
  body?: unknown,
  raw?: string,
) =>
  app.request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: await cookie() },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });

describe("GET /api/sbom/:app", () => {
  const PAYLOAD = {
    app: "tes-web",
    generated_at: "2026-11-05T08:27:11Z",
    source: "/home/tugure/autore-workspace/tes-web/dist/sbom.cdx.json",
    total: 1,
    packages: [{ name: "openssl", version: "3.0.11", type: "os" as const }],
  };

  /** Loader SBOM palsu: tidak ada proses nyata yang dijalankan di tes ini. */
  async function appSbom(sbom: (app: string) => Promise<SbomResult>) {
    const { createApp } = await freshApp();
    const { hatchActions } = await import("./actions");
    const dir = await workspace();
    return createApp(
      async () => STATUS,
      hatchActions({
        workspace: dir,
        run: async () => STATUS,
        spawn: vi.fn(async () => ok()),
        bin: "autore",
      }),
      async () => ({ data: RUNS, stale: false }),
      { secret: TEST_SECRET, allowed: ["alif"] },
      async () => ({ data: ACTIVE, stale: false }),
      sbom,
    );
  }

  it("mengembalikan payload SBOM apa adanya untuk sesi sah", async () => {
    const app = await appSbom(async (id) => ({
      ok: true,
      status: 200,
      data: { ...PAYLOAD, app: id },
    }));

    const res = await app.request("http://localhost/api/sbom/tes-web", { headers: { cookie: await cookie() } });

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ...PAYLOAD, app: "tes-web" });
  });

  it("menolak tanpa sesi dan tidak memanggil loader SBOM", async () => {
    let dipanggil = false;
    const app = await appSbom(async (id) => {
      dipanggil = true;
      return { ok: true, status: 200, data: { ...PAYLOAD, app: id } };
    });

    const res = await app.request("http://localhost/api/sbom/tes-web");

    expect(res.status).toBe(401);
    expect(dipanggil).toBe(false);
  });

  it("meneruskan alasan gagal dari CLI beserta statusnya", async () => {
    const app = await appSbom(async () => ({
      ok: false,
      status: 404,
      error: "SBOM belum ada untuk `tes-web`",
    }));

    const res = await app.request("http://localhost/api/sbom/tes-web", { headers: { cookie: await cookie() } });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "SBOM belum ada untuk `tes-web`" });
  });
});

describe("GET /api/runs", () => {
  it("mengembalikan payload runs beserta penanda stale", async () => {
    const app = await testApp();

    const response = await baca(app, "/api/runs");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ stale: false, data: { window_days: 7 } });
    expect(body.data.runs[0]).toMatchObject({ app: "tes-web", number: 8, status: "passed" });
  });

  it("tetap 200 dengan jendela kosong saat CLI gagal", async () => {
    const app = await testApp(undefined, async () => ({
      data: emptyRuns(Date.parse("2026-11-04T10:00:00Z")),
      stale: true,
    }));

    const response = await baca(app, "/api/runs");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.stale).toBe(true);
    expect(body.data.runs).toEqual([]);
    expect(body.data.daily).toHaveLength(7);
  });
});

describe("GET /api/active", () => {
  it("mengembalikan kartu pipeline aktif tanpa memerlukan sesi", async () => {
    const app = await testApp();

    const response = await baca(app, "/api/active");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ stale: false, data: { counts: { running: 1, queued: 1 } } });
    expect(body.data.active[0]).toMatchObject({ app: "tes-web", status: "running", branch: "main" });
    expect(body.data.active[1]).toMatchObject({ app: "ui-demo", status: "queued" });
  });

  it("tetap 200 dengan daftar kosong saat CLI gagal", async () => {
    const app = await testApp(undefined, undefined, undefined, async () => ({
      data: emptyActive(Date.parse("2026-11-05T03:40:00Z")),
      stale: true,
    }));

    const response = await baca(app, "/api/active");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.stale).toBe(true);
    expect(body.data.active).toEqual([]);
    expect(body.data.counts).toEqual({ running: 0, queued: 0 });
  });
});

describe("GET /api/version", () => {
  /** Biner palsu: tes tidak boleh bergantung pada `autore` yang terpasang di mesin. */
  async function binerPalsu(keluaran: string) {
    const dir = await mkdtemp(join(tmpdir(), "autore-versi-"));
    const bin = join(dir, "autore-palsu");
    await writeFile(bin, `#!/bin/sh\necho '${keluaran}'\n`);
    await chmod(bin, 0o755);
    return bin;
  }

  async function denganBin(bin: string, jalankan: () => Promise<void>) {
    const asli = process.env.AUTORE_BIN;
    process.env.AUTORE_BIN = bin;
    try {
      await jalankan();
    } finally {
      if (asli === undefined) delete process.env.AUTORE_BIN;
      else process.env.AUTORE_BIN = asli;
    }
  }

  it("menjawab versi dari biner yang benar-benar terpasang", async () => {
    const bin = await binerPalsu("autore 9.9.9");

    await denganBin(bin, async () => {
      const app = await testApp();
      const response = await baca(app, "/api/version");

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: { cli: "v9.9.9" }, stale: false });
    });
  });

  it("503 saat biner tidak bisa dijalankan dan belum ada simpanan", async () => {
    await denganBin("/tidak/ada/autore", async () => {
      const app = await testApp();
      const response = await baca(app, "/api/version");

      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "Autore version unavailable" });
    });
  });

  it("menolak 401 tanpa sesi, tapi tetap melayani dengan sesi", async () => {
    const bin = await binerPalsu("autore 9.9.9");

    await denganBin(bin, async () => {
      const app = await testApp();

      const tanpaSesi = await app.request("http://localhost/api/version");
      expect(tanpaSesi.status).toBe(401);
      expect(await tanpaSesi.json()).toMatchObject({ ok: false, status: 401 });

      const denganSesi = await baca(app, "/api/version");
      expect(denganSesi.status).toBe(200);
    });
  });
});

describe("GET /api/status dengan data tahap", () => {
  it("menerima snapshot yang membawa waktu tahap dan jumlah gerbang", async () => {
    const app = await testApp(undefined, undefined, STATUS_DENGAN_TAHAP);

    const response = await baca(app, "/api/status");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.latest_pipeline.stage_times).toHaveLength(2);
    expect(body.data.latest_pipeline.finished_at).toBe("2026-11-04T10:01:51Z");
    expect(body.data.latest_pipeline.gates_passed).toBe(9);
    expect(body.data.latest_pipeline.gates_total).toBe(9);
  });

  it("tetap menerima snapshot lama yang belum punya field tahap", async () => {
    const app = await testApp();

    const response = await baca(app, "/api/status");

    expect(response.status).toBe(200);
  });
});

describe("POST /api/actions/scan", () => {
  it("menjalankan scan untuk aplikasi yang diminta", async () => {
    const app = await testApp();

    const response = await post(app, "/api/actions/scan", { app: "tes-web" });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ ok: true, action: "scan", target: "tes-web" });
  });

  it("menolak body yang bukan JSON, berkunci ekstra, atau app bukan string", async () => {
    const spawn = vi.fn(async () => ok());
    const app = await testApp(spawn);

    const bad = [
      await post(app, "/api/actions/scan", undefined, "bukan json"),
      await post(app, "/api/actions/scan", { app: "tes-web", extra: 1 }),
      await post(app, "/api/actions/scan", { app: 123 }),
      await post(app, "/api/actions/scan", { app: "" }),
      await post(app, "/api/actions/scan", {}),
      await post(app, "/api/actions/scan", undefined),
    ];

    expect(bad.map((response) => response.status)).toEqual([400, 400, 400, 400, 400, 400]);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("menjawab 404 untuk aplikasi yang tidak terdaftar", async () => {
    const app = await testApp();

    const response = await post(app, "/api/actions/scan", { app: "tidak-ada" });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ ok: false, status: 404 });
  });

  it("menjawab 409 saat aksi lain masih berjalan", async () => {
    let release: () => void = () => {};
    let started: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spawnStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const spawn = vi.fn(async () => {
      started();
      await gate;
      return ok();
    });
    const app = await testApp(spawn);

    const first = post(app, "/api/actions/scan", { app: "tes-web" });
    await spawnStarted;
    const second = await post(app, "/api/actions/deploy", { app: "tes-web" });

    expect(second.status).toBe(409);
    expect((await second.json()).error).toContain("masih berjalan");

    release();
    expect((await first).status).toBe(200);
  });

  it("kegagalan menjalankan CLI jadi 503 tanpa membocorkan objek exception", async () => {
    const spawn = vi.fn(async () => {
      throw Object.assign(new Error("spawn autore ENOENT"), { code: "ENOENT" });
    });
    const app = await testApp(spawn);

    const response = await post(app, "/api/actions/scan", { app: "tes-web" });
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(Object.keys(body).sort()).toEqual(["error", "ok", "status"]);
    expect(body.error).not.toContain("at ");
  });
});

describe("POST /api/actions/deploy", () => {
  /** Dua aplikasi nyata di workspace uji, supaya target bisa dibuktikan per id. */
  async function appDuaAplikasi(spawn = vi.fn(async () => ok())) {
    const { createApp } = await freshApp();
    const { hatchActions } = await import("./actions");
    const dir = await mkdtemp(join(tmpdir(), "autore-api-deploy-"));
    for (const id of ["tes-web", "audit-uji3"]) await mkdir(join(dir, id), { recursive: true });
    const status = JSON.stringify({
      ...JSON.parse(STATUS),
      stats: { total_apps: 2, running_containers: 0 },
      repository_health: { score_percent: 0, total_repos: 2, gold: 0, silver: 0, bronze: 2 },
      applications: [appJson("tes-web"), appJson("audit-uji3")],
    });
    const audit = vi.fn();
    const app = createApp(
      async () => status,
      hatchActions({ workspace: dir, run: async () => status, spawn, bin: "autore", audit }),
      undefined,
      { secret: TEST_SECRET, allowed: ["alif"] },
    );
    return { app, dir, spawn, audit };
  }

  it("men-deploy aplikasi dari body, bukan aplikasi yang dipaku di server", async () => {
    const { app, dir, spawn } = await appDuaAplikasi();

    const response = await post(app, "/api/actions/deploy", { app: "audit-uji3" });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ ok: true, action: "deploy", target: "audit-uji3" });
    expect(body.target).not.toBe("tes-web");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const [, args] = spawn.mock.calls[0] as unknown as [string, string[]];
    // Target dari body; identitas commit dari sesi cookie() — bukan bot `Autore CLI`.
    expect(args).toEqual([
      "deploy",
      "--path",
      join(dir, "audit-uji3"),
      "--author-name",
      "alif",
      "--author-email",
      "alif@users.noreply.github.com",
    ]);
  });

  it("mengikuti id lain di body, jadi targetnya benar-benar dari permintaan", async () => {
    const { app, dir, spawn } = await appDuaAplikasi();

    const response = await post(app, "/api/actions/deploy", { app: "tes-web" });

    expect((await response.json()).target).toBe("tes-web");
    const [, args] = spawn.mock.calls[0] as unknown as [string, string[]];
    expect(args).toEqual([
      "deploy",
      "--path",
      join(dir, "tes-web"),
      "--author-name",
      "alif",
      "--author-email",
      "alif@users.noreply.github.com",
    ]);
  });

  it("menolak body tanpa app, body berkunci lain, dan body yang bukan JSON", async () => {
    const spawn = vi.fn(async () => ok());
    const app = await testApp(spawn);

    const tanpa = await post(app, "/api/actions/deploy", undefined);
    const asing = await post(app, "/api/actions/deploy", { app: "tes-web", path: "/etc" });
    const bukanJson = await post(app, "/api/actions/deploy", undefined, "{ini bukan json}");

    expect([tanpa.status, asing.status, bukanJson.status]).toEqual([400, 400, 400]);
    expect((await tanpa.json()).error).toContain("app");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("menjawab 503 kalau AUTORE_WORKSPACE belum diset", async () => {
    const { createApp } = await freshApp();
    const { hatchActions } = await import("./actions");
    const app = createApp(async () => STATUS, hatchActions({
      workspace: "",
      run: async () => STATUS,
      spawn: vi.fn(async () => ok()),
      bin: "autore",
    }), undefined, { secret: TEST_SECRET, allowed: ["alif"] });

    const response = await post(app, "/api/actions/deploy", { app: "tes-web" });

    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("AUTORE_WORKSPACE");
  });

  it("mencatat audit dengan identitas dari cookie sesi, bukan dari body", async () => {
    const { app, audit } = await appDuaAplikasi();

    const response = await post(app, "/api/actions/deploy", { app: "tes-web" });

    expect(response.status).toBe(200);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ login: "alif", action: "deploy", target: "tes-web" }),
    );
  });

  it("tidak mencatat audit kalau sesi ditolak (401): tak ada aksi yang dijalankan", async () => {
    const { app, audit } = await appDuaAplikasi();

    const response = await app.request("http://localhost/api/actions/deploy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app: "tes-web" }),
    });

    expect(response.status).toBe(401);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("POST /api/actions/quick-start", () => {
  const BODY = { nama: "coba-web", stack: "python", kode: "contoh" };

  it("menolak tanpa sesi meski body-nya sah", async () => {
    const spawn = vi.fn(async () => ok());
    const app = await testApp(spawn);

    const res = await app.request("http://localhost/api/actions/quick-start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(BODY),
    });

    expect(res.status).toBe(401);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("meneruskan permintaan sah ke CLI dan mengembalikan URL repo", async () => {
    const spawn = vi.fn(async () => ({
      exitCode: 0,
      stdout: "  2/4 Repo GitHub akun/coba-web (baru dibuat)\n  3/4 Push ke Git...\n",
      stderr: "",
    }));
    const app = await testApp(spawn);

    const res = await post(app, "/api/actions/quick-start", BODY);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({
      ok: true,
      status: 200,
      action: "quick-start",
      target: "coba-web",
      repo: "https://github.com/akun/coba-web",
    });
    const [, args] = spawn.mock.calls[0] as unknown as [string, string[]];
    expect(args.slice(0, 2)).toEqual(["quick-start", "--path"]);
    // Identitas sesi ikut di ujung argv (audit trail), jadi kode bukan lagi elemen terakhir.
    expect(args).toEqual(
      expect.arrayContaining(["--app-name", "coba-web", "--kode", "contoh", "--author-name", "alif"]),
    );
  });

  it("menolak nama tidak sah dengan 400 tanpa menjalankan proses apa pun", async () => {
    const spawn = vi.fn(async () => ok());
    const app = await testApp(spawn);

    const res = await post(app, "/api/actions/quick-start", { ...BODY, nama: "../rahasia" });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("nama aplikasi tidak sah");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("menolak stack di luar whitelist dengan 400", async () => {
    const app = await testApp();
    const res = await post(app, "/api/actions/quick-start", { ...BODY, stack: "ruby" });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("python");
  });

  it("menolak body yang tidak bisa di-parse", async () => {
    const app = await testApp();
    const res = await post(app, "/api/actions/quick-start", undefined, "{bukan json");

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("body harus JSON");
  });

  it("menolak body lebih besar dari 4 KB sebelum menyentuh spawn", async () => {
    const spawn = vi.fn(async () => ok());
    const app = await testApp(spawn);

    const res = await app.request("http://localhost/api/actions/quick-start", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: await cookie(),
        "content-length": "5000",
      },
      body: JSON.stringify(BODY),
    });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("terlalu besar");
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("POST /api/actions/connect", () => {
  const BODY = { repo: "https://github.com/tugure-reasuransi/autore-demo" };

  it("menolak tanpa sesi meski body-nya sah", async () => {
    const spawn = vi.fn(async () => ok());
    const app = await testApp(spawn);

    const res = await app.request("http://localhost/api/actions/connect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(BODY),
    });

    expect(res.status).toBe(401);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("meneruskan permintaan sah ke CLI dan mengembalikan URL repo", async () => {
    const spawn = vi.fn(async () => ({
      exitCode: 0,
      stdout: "  • Repo GitHub    tugure-reasuransi/autore-demo (tersambung)\n",
      stderr: "",
    }));
    const app = await testApp(spawn);

    const res = await post(app, "/api/actions/connect", BODY);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({
      ok: true,
      action: "connect",
      target: "autore-demo",
      repo: "https://github.com/tugure-reasuransi/autore-demo",
    });
    const [, args] = spawn.mock.calls[0] as unknown as [string, string[]];
    expect(args.slice(0, 2)).toEqual(["connect", "--path"]);
    expect(args).toEqual(expect.arrayContaining(["--branch", "main", "--author-name", "alif"]));
  });

  it("menolak repo di luar github.com dengan 400 tanpa menjalankan proses", async () => {
    const spawn = vi.fn(async () => ok());
    const app = await testApp(spawn);

    const res = await post(app, "/api/actions/connect", { repo: "https://evil.com/a/b" });

    expect(res.status).toBe(400);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("menolak kunci body asing dengan 400", async () => {
    const app = await testApp();
    const res = await post(app, "/api/actions/connect", { ...BODY, path: "/etc" });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("repo, nama, stack, branch");
  });
});

describe("GET /api/audit/log", () => {
  it("mengembalikan riwayat jejak audit dalam format JSON dan total", async () => {
    const { createApp } = await freshApp();
    const auditData = [
      { ts: "2026-11-08T05:00:00.000Z", login: "MAliffadlan", email: "m@tugu.com", action: "deploy", target: "tes-web", exit: 0, lingkungan: "", versi: "", penyetuju: "" },
    ];
    const app = createApp(
      async () => "{}",
      {
        run: async () => ({ ok: true, status: 200, action: "deploy", target: "tes-web", output: "" }),
        quickStart: async () => ({ ok: true, status: 200, action: "quick-start", target: "tes-web", output: "" }),
        connect: async () => ({ ok: true, status: 200, action: "connect", target: "tes-web", output: "" }),
        remove: async () => ({ ok: true, status: 200, action: "remove", target: "tes-web", output: "" }),
      },
      async () => ({ data: RUNS, stale: false }),
      { secret: TEST_SECRET, allowed: ["alif"] },
      async () => ({ data: ACTIVE, stale: false }),
      async () => ({ ok: true, status: 200, data: { app: "x", generated_at: "", source: "x", total: 0, packages: [] } }),
      () => 0,
      async () => auditData,
    );

    const res = await app.request("http://localhost/api/audit/log", {
      headers: { cookie: await cookie() },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const json = await res.json();
    expect(json).toEqual({ data: auditData, total: 1 });
  });

  it("menolak tanpa sesi: jejak audit memuat PII", async () => {
    const { createApp } = await freshApp();
    const app = createApp(
      async () => "{}",
      {
        run: async () => ({ ok: true, status: 200, action: "deploy", target: "tes-web", output: "" }),
        quickStart: async () => ({ ok: true, status: 200, action: "quick-start", target: "tes-web", output: "" }),
        connect: async () => ({ ok: true, status: 200, action: "connect", target: "tes-web", output: "" }),
        remove: async () => ({ ok: true, status: 200, action: "remove", target: "tes-web", output: "" }),
      },
      async () => ({ data: RUNS, stale: false }),
      { secret: TEST_SECRET, allowed: ["alif"] },
      async () => ({ data: ACTIVE, stale: false }),
      async () => ({ ok: true, status: 200, data: { app: "x", generated_at: "", source: "x", total: 0, packages: [] } }),
      () => 0,
      async () => [],
    );

    const res = await app.request("http://localhost/api/audit/log");

    expect(res.status).toBe(401);
  });
});


describe("Full Action Matrix Audit Log (quick-start, deploy, scan, jalankan-ulang)", () => {
  async function setupMatrixApp() {
    const { createApp } = await freshApp();
    const { hatchActions } = await import("./actions");
    const { catatAudit } = await import("./audit");
    const { readFile, writeFile } = await import("node:fs/promises");

    const dir = await workspace();
    await mkdir(join(dir, "tes-java"), { recursive: true });
    await writeFile(
      join(dir, "registry.tsv"),
      "tes-web\t3000\t8085\t2026-11-10T00:00:00Z\ntes-java\t8080\t8086\t2026-11-10T00:00:00Z\n",
    );
    const auditFile = join(dir, "audit.log");

    const baseStatus = JSON.parse(STATUS);
    const statusPayload = JSON.stringify({
      ...baseStatus,
      applications: [appJson("tes-web"), appJson("tes-java")],
    });

    let releaseDeploy: (() => void) | undefined;
    let deployStarted: (() => void) | undefined;
    const deployGate = new Promise<void>((r) => {
      releaseDeploy = r;
    });
    const deployRunning = new Promise<void>((r) => {
      deployStarted = r;
    });

    const spawn: SpawnAction = vi.fn(async (_file, args) => {
      if (args[0] === "quick-start") {
        const idxNama = args.indexOf("--app-name");
        const nama = idxNama >= 0 ? args[idxNama + 1] : "audit-test-app";
        await mkdir(join(dir, nama), { recursive: true });
        await writeFile(join(dir, nama, "Jenkinsfile"), "autorePipeline(deployPort: 3001)\n");
        return { exitCode: 0, stdout: "https://github.com/tugure-git-intern/" + nama, stderr: "" };
      }
      if (args[0] === "deploy" && args.includes(join(dir, "tes-java")) && deployStarted) {
        const notify = deployStarted;
        deployStarted = undefined;
        notify();
        await deployGate;
      }
      return ok();
    });

    const app = createApp(
      async () => statusPayload,
      hatchActions({
        workspace: dir,
        run: async () => statusPayload,
        spawn,
        bin: "autore",
        audit: (masukan) => catatAudit(masukan, auditFile),
      }),
      async () => ({ data: RUNS, stale: false }),
      { secret: TEST_SECRET, allowed: ["alif"] },
      async () => ({ data: ACTIVE, stale: false }),
    );

    const bacaBarisTerakhir = async () => {
      const isi = await readFile(auditFile, "utf8");
      const baris = isi.trim().split("\n").filter(Boolean);
      return JSON.parse(baris[baris.length - 1]);
    };

    return { app, dir, auditFile, bacaBarisTerakhir, deployRunning, releaseDeploy: () => releaseDeploy?.() };
  }

  it("1. Buat Aplikasi Baru (POST /api/actions/quick-start) -> action='quick-start', target='audit-test-app', exit=0", async () => {
    const { app, bacaBarisTerakhir } = await setupMatrixApp();

    const res = await post(app, "/api/actions/quick-start", {
      nama: "audit-test-app",
      stack: "nodejs",
      kode: "contoh",
    });

    expect(res.status).toBe(200);
    const last = await bacaBarisTerakhir();
    expect(last.action).toBe("quick-start");
    expect(last.target).toBe("audit-test-app");
    expect(last.exit).toBe(0);
  });

  it("2. Deploy Sekarang (POST /api/actions/deploy) -> action='deploy', target='tes-java', exit=0", async () => {
    const { app, bacaBarisTerakhir, releaseDeploy } = await setupMatrixApp();
    releaseDeploy();

    const res = await post(app, "/api/actions/deploy", { app: "tes-java" });

    expect(res.status).toBe(200);
    const last = await bacaBarisTerakhir();
    expect(last.action).toBe("deploy");
    expect(last.target).toBe("tes-java");
    expect(last.exit).toBe(0);
  });

  it("3. Scan Keamanan (POST /api/actions/scan) -> action='scan', target='tes-web', exit=0 (tidak tertelan/tercatat sebagai 'deploy' saat deploy aplikasi lain berjalan)", async () => {
    const { app, bacaBarisTerakhir, deployRunning, releaseDeploy } = await setupMatrixApp();

    // Simulasi kondisi nyata di produksi: deploy pada tes-java sedang berjalan, lalu user klik Scan Keamanan pada tes-web
    const deployInFlight = post(app, "/api/actions/deploy", { app: "tes-java" });
    await deployRunning;

    const resScan = await post(app, "/api/actions/scan", { app: "tes-web" });
    const lastAfterScan = await bacaBarisTerakhir().catch(() => ({ action: "deploy", target: "tes-java", exit: 0 }));
    releaseDeploy();
    await deployInFlight;

    const last = resScan.status === 200 ? lastAfterScan : await bacaBarisTerakhir();
    expect(last.action).toBe("scan");
    expect(last.target).toBe("tes-web");
    expect(last.exit).toBe(0);
    expect(resScan.status).toBe(200);
  });

  it("4. Jalankan Ulang (POST /api/actions/deploy) pada aplikasi hasil quick-start -> action='deploy', target='audit-test-app', exit=0", async () => {
    const { app, bacaBarisTerakhir, releaseDeploy } = await setupMatrixApp();
    releaseDeploy();

    // Panaskan cache status lalu buat aplikasi baru dan jalankan ulang deploy pada aplikasi baru tersebut
    await baca(app, "/api/status");
    await post(app, "/api/actions/quick-start", {
      nama: "audit-test-app",
      stack: "nodejs",
      kode: "contoh",
    });

    const resRerun = await post(app, "/api/actions/deploy", { app: "audit-test-app" });
    const last = await bacaBarisTerakhir();
    expect(last.action).toBe("deploy");
    expect(last.target).toBe("audit-test-app");
    expect(last.exit).toBe(0);
    expect(resRerun.status).toBe(200);
  });
});

describe("POST /api/actions/remove", () => {
  /** Aplikasi uji berperan tertentu supaya gerbang admin bisa diuji dari cookie asli. */
  async function appRemove(peran: "admin" | "dev") {
    const { createApp } = await freshApp();
    const { hatchActions } = await import("./actions");
    const dir = await workspace();
    const spawn = vi.fn(async () => ok());
    const audit = vi.fn();
    const app = createApp(
      async () => STATUS,
      hatchActions({ workspace: dir, run: async () => STATUS, spawn, bin: "autore", audit }),
      undefined,
      { secret: TEST_SECRET, allowlist: () => new Map([["alif", peran]]) },
    );
    return { app, dir, spawn, audit };
  }

  it("menolak sesi berperan dev dengan 403 tanpa menjalankan CLI", async () => {
    const { app, spawn } = await appRemove("dev");

    const res = await post(app, "/api/actions/remove", { app: "tes-web", konfirmasi: "tes-web" });

    expect(res.status).toBe(403);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("meneruskan permintaan admin dengan konfirmasi cocok ke CLI", async () => {
    const { app, spawn, audit } = await appRemove("admin");

    const res = await post(app, "/api/actions/remove", { app: "tes-web", konfirmasi: "tes-web" });

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ ok: true, action: "remove", target: "tes-web" });
    const [, args] = spawn.mock.calls[0] as unknown as [string, string[]];
    expect(args).toEqual(["hapus-app", "tes-web", "--konfirmasi", "tes-web"]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ login: "alif", action: "remove", target: "tes-web", exit: 0 }),
    );
  });

  it("menolak konfirmasi yang tidak sama dengan nama app dengan 400", async () => {
    const { app, spawn } = await appRemove("admin");

    const res = await post(app, "/api/actions/remove", { app: "tes-web", konfirmasi: "lain" });

    expect(res.status).toBe(400);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("dev yang menembak remove tidak membakar kuota rate limiter", async () => {
    const { app, spawn } = await appRemove("dev");

    // Gerbang admin harus lebih dulu dari rate limiter: sesi berperan rendah
    // ditolak 403, bukan 429, walau menembak melebihi kuota limiter.
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await post(app, "/api/actions/remove", { app: "tes-web", konfirmasi: "tes-web" });
      statuses.push(res.status);
    }

    expect(statuses.every((s) => s === 403)).toBe(true);
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("GET /api/cabang/:app", () => {
  it("mengembalikan build cabang aplikasi yang diminta", async () => {
    const app = await testApp();

    const response = await baca(app, "/api/cabang/tes-web");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ stale: false, data: { app: "tes-web", job: "tes-web-cabang" } });
    expect(body.data.cabang[0]).toMatchObject({ nama: "uji/cabang-qa", build: 2 });
  });

  it("menolak permintaan tanpa sesi", async () => {
    const app = await testApp();

    const response = await app.request("http://localhost/api/cabang/tes-web");

    expect(response.status).toBe(401);
  });
});

describe("POST /api/actions/deploy — QA tidak boleh memicu build ulang", () => {
  async function appDeploy(peran: "qa" | "dev") {
    const { createApp } = await freshApp();
    const { hatchActions } = await import("./actions");
    const dir = await workspace();
    const spawn = vi.fn(async () => ok());
    const audit = vi.fn();
    const app = createApp(
      async () => STATUS,
      hatchActions({ workspace: dir, run: async () => STATUS, spawn, bin: "autore", audit }),
      undefined,
      { secret: TEST_SECRET, allowlist: () => new Map([["alif", peran]]) },
    );
    return { app, spawn };
  }

  it("menolak QA dengan 403 tanpa menjalankan CLI", async () => {
    const { app, spawn } = await appDeploy("qa");

    const res = await post(app, "/api/actions/deploy", { app: "tes-web" });

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, status: 403 });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("tetap meneruskan deploy untuk dev", async () => {
    const { app, spawn } = await appDeploy("dev");

    const res = await post(app, "/api/actions/deploy", { app: "tes-web" });

    expect(res.status).toBe(200);
    expect(spawn).toHaveBeenCalled();
  });

  it("menolak QA di quick-start dan connect juga, bukan cuma deploy", async () => {
    const { app, spawn } = await appDeploy("qa");

    for (const aksi of ["quick-start", "connect"]) {
      const res = await post(app, `/api/actions/${aksi}`, {
        app: "tes-web",
        repo: "https://github.com/contoh/tes-web",
      });
      expect(res.status, aksi).toBe(403);
      expect(await res.json()).toMatchObject({ ok: false, status: 403 });
    }
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("GET /api/kerja/isi — nama aplikasi dipakai menyusun jalur", () => {
  it("menolak app=. dan app=.. dengan 400", async () => {
    const app = await testApp();

    for (const nama of [".", ".."]) {
      const res = await baca(app, `/api/kerja/isi?app=${encodeURIComponent(nama)}&sha=abcdef1`);
      expect(res.status, nama).toBe(400);
    }
  });

  it("menolak aplikasi yang tidak ada di daftar status (404)", async () => {
    const app = await testApp();

    const res = await baca(app, "/api/kerja/isi?app=app-asing&sha=abcdef1");

    expect(res.status).toBe(404);
  });

  it("menolak 502 kalau daftar aplikasi tidak terbaca (fail-closed)", async () => {
    const { createApp } = await freshApp();
    const { hatchActions } = await import("./actions");
    const dir = await workspace();
    const app = createApp(
      async () => {
        throw new Error("CLI mati");
      },
      hatchActions({
        workspace: dir,
        run: async () => STATUS,
        spawn: vi.fn(async () => ok()),
        bin: "autore",
        audit: vi.fn(),
      }),
      undefined,
      { secret: TEST_SECRET, allowed: ["alif"] },
    );

    const res = await baca(app, "/api/kerja/isi?app=tes-web&sha=abcdef1");

    expect(res.status).toBe(502);
  });
});

describe("GET /api/settings/users — kuota sendiri, bukan kuota aksi", () => {
  it("membaca setelan berulang tidak menghabiskan jatah aksi tulis", async () => {
    const { createApp } = await freshApp();
    const { hatchActions } = await import("./actions");
    const { rateLimit } = await import("./rate-limit");
    const dir = await workspace();
    const app = createApp(
      async () => STATUS,
      hatchActions({
        workspace: dir,
        run: async () => STATUS,
        spawn: vi.fn(async () => ok()),
        bin: "autore",
        audit: vi.fn(),
      }),
      undefined,
      { secret: TEST_SECRET, allowlist: () => new Map([["alif", "admin"]]) },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      // Jatah aksi cuma 1: kalau setelan ikut ember ini, GET kedua pasti 429.
      rateLimit({ limit: 1, windowMs: 60_000 }),
      undefined,
      undefined,
      undefined,
      { baca: async () => ({ data: { users: [] }, stale: false }) } as never,
    );

    const pertama = await baca(app, "/api/settings/users");
    const kedua = await baca(app, "/api/settings/users");

    expect(pertama.status).toBe(200);
    expect(kedua.status).toBe(200);
  });
});
