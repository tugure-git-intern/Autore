import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "@auth/core/jwt";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./index";
import { loadReleases, runReleaseStatus, type ReleaseLoader } from "./releases";

/** `/api/releases` butuh sesi sejak Tahap 4; cookie-nya JWE asli @auth/core. */
const SECRET = randomBytes(40).toString("hex");
const sesi = () =>
  encode({ token: { login: "alif", sub: "1" }, secret: SECRET, salt: "authjs.session-token" });
const denganSesi = async (init: RequestInit = {}): Promise<RequestInit> => ({
  ...init,
  headers: { ...(init.headers as Record<string, string> | undefined), cookie: `authjs.session-token=${await sesi()}` },
});

const COMMIT = "a".repeat(40);
const DIGEST = "sha256:" + "1".repeat(64);

const EVENTS = {
  version: 1,
  events: [
    {
      id: "req-1",
      ts: "2026-11-13T04:00:00Z",
      kind: "requested",
      app: "tes-testing",
      environment: "staging",
      request_id: "req-1",
      commit: COMMIT,
      build_number: 1,
      actor: "operator",
    },
    {
      id: "deploy-1",
      ts: "2026-11-13T04:01:00Z",
      kind: "deploy_result",
      app: "tes-testing",
      environment: "staging",
      request_id: "req-1",
      commit: COMMIT,
      build_number: 1,
      digest: DIGEST,
      deployment_id: "dep-1",
      outcome: "success",
      active_before: null,
      active_after: { deployment_id: "dep-1", digest: DIGEST },
      health: "ok",
    },
  ],
};

function appDengan(loader: ReleaseLoader) {
  return createApp(
    async () => "{}",
    {} as never,
    undefined,
    { secret: SECRET, allowed: ["alif"] },
    undefined,
    undefined,
    () => 0,
    async () => [],
    loader,
  );
}

describe("GET /api/releases", () => {
  it("membaca event dan mengembalikan fold staging tanpa menulis apa pun", async () => {
    const run = vi.fn(async () => JSON.stringify(EVENTS));
    const hasil = await loadReleases("tes-testing", run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(hasil.data.environments.find((env) => env.nama === "staging")?.active_deployment_id).toBe("dep-1");
    expect(hasil.data.releases[0]?.status).toBe("menunggu_persetujuan");
  });

  it("mengurutkan rilis terbaru di atas", async () => {
    const build2 = EVENTS.events.map((event) => ({
      ...event,
      id: event.id.replace("-1", "-2"),
      request_id: "req-2",
      build_number: 2,
      ts: event.ts.replace("04:0", "05:0"),
    }));
    const run = vi.fn(async () => JSON.stringify({ version: 1, events: [...EVENTS.events, ...build2] }));
    const hasil = await loadReleases("tes-testing", run);
    expect(hasil.data.releases.map((release) => release.id)).toEqual([
      `tes-testing:${COMMIT}:2`,
      `tes-testing:${COMMIT}:1`,
    ]);
  });

  it("menolak 401 tanpa sesi sebelum menyentuh CLI", async () => {
    const loader = vi.fn(async () => {
      throw new Error("tidak boleh dipanggil");
    });
    const app = appDengan(loader);

    const response = await app.request("http://localhost/api/releases?app=tes-testing");

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ ok: false, status: 401 });
    expect(loader).not.toHaveBeenCalled();
  });

  it("mengembalikan 400 tanpa app dan 502 saat CLI gagal", async () => {
    const app = appDengan(async () => {
      throw new Error("gagal");
    });
    expect((await app.request("http://localhost/api/releases", await denganSesi())).status).toBe(400);
    expect(
      (await app.request("http://localhost/api/releases?app=tes-testing", await denganSesi())).status,
    ).toBe(502);
  });

  it("tidak menyediakan endpoint POST release", async () => {
    const app = appDengan(async () => ({
      data: { releases: [], deployments: [], environments: [], diabaikan: [] },
      stale: false,
    }));
    const response = await app.request(
      "http://localhost/api/releases",
      await denganSesi({ method: "POST" }),
    );
    expect(response.status).toBe(404);
  });
});

describe("runReleaseStatus", () => {
  it.skipIf(process.platform === "win32")(
    "membaca keluaran CLI yang melewati batas buffer bawaan 1 MiB",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "autore-release-"));
      const bin = join(dir, "autore-palsu");
      writeFileSync(
        bin,
        `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ version: 1, events: [] }) + " ".repeat(1024 * 1024));\n`,
      );
      chmodSync(bin, 0o755);
      vi.stubEnv("AUTORE_BIN", bin);
      try {
        const stdout = await runReleaseStatus();
        expect(stdout.length).toBeGreaterThan(1024 * 1024);
      } finally {
        vi.unstubAllEnvs();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
