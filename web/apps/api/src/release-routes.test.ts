import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { encode } from "@auth/core/jwt";
import type { Context, MiddlewareHandler } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReleaseEvent } from "@autore/contracts";
import type { ActionResult } from "./actions";
import { createApp, type ActiveLoader, type RunsLoader, type SbomLoader } from "./index";
import { lepasSemuaKunci } from "./kunci";
import { bacaPenanda, jalurPenanda } from "./antrean";
import { bacaLedgerMentah, hatchApprovals } from "./release-approval";
import { hatchRollback } from "./release-rollback";
import { hatchPromote } from "./release-promote";

const SECRET = randomBytes(40).toString("hex");
const COMMIT = "b".repeat(40);
const APP = "tes-testing";
const idRelease = (build: number) => `${APP}:${COMMIT}:${build}`;
const DIGEST = "sha256:" + "2".repeat(64);
const CATATAN = "Sudah dicek: diff dan hasil scan aman.";

/** Cookie asli dari `encode()`: jalur dekripsi JWE yang diuji sama dengan dashboard. */
const cookie = (login: string, role?: string) =>
  encode({
    token: role ? { login, role, sub: "1" } : { login, sub: "1" },
    secret: SECRET,
    salt: "authjs.session-token",
    maxAge: 3600,
  });

function ev(overrides: Partial<ReleaseEvent> = {}): ReleaseEvent {
  return {
    id: "evt-1",
    ts: "2026-11-13T04:00:00Z",
    kind: "requested",
    app: APP,
    environment: "staging",
    request_id: "req-1",
    commit: COMMIT,
    build_number: 1,
    actor: "operator",
    ...overrides,
  };
}

/** Rantai sampai staging sehat: release berakhir di menunggu_persetujuan. */
function menungguPersetujuan(build: number): ReleaseEvent[] {
  return [
    ev({ id: `req-${build}`, build_number: build }),
    ev({ id: `build-${build}`, kind: "build_started", build_number: build }),
    ev({ id: `digest-${build}`, kind: "digest_verified", digest: DIGEST, build_number: build }),
    ev({
      id: `deploy-stg-${build}`,
      kind: "deploy_result",
      digest: DIGEST,
      deployment_id: `dep-stg-${build}`,
      outcome: "success",
      health: "ok",
      active_before: null,
      active_after: { deployment_id: `dep-stg-${build}`, digest: DIGEST },
      build_number: build,
    }),
  ];
}

function ledgerTemp(events: ReleaseEvent[]): string {
  const dir = mkdtempSync(join(tmpdir(), "autore-rute-"));
  const berkas = join(dir, "release-state.json");
  writeFileSync(berkas, JSON.stringify({ version: 1, events }, null, 2), "utf8");
  return berkas;
}

/** Ledger gabungan (berkas lama + segmen), persis seperti yang dibaca produksi. */
/** Ledger gabungan (berkas lama + segmen), persis seperti yang dibaca produksi. */
function eventsDi(berkas: string): ReleaseEvent[] {
  return bacaLedgerMentah(berkas).events as ReleaseEvent[];
}

/**
 * Kartu dibuka lewat halaman antrean: syarat gerbang approve. Ditulis langsung
 * ke penanda di workspace yang sama dengan ledger, tanpa perlu UI.
 */
function tandaiKartuDibuka(berkas: string, login: string, id: string): void {
  const dir = dirname(berkas);
  const jalur = jalurPenanda(dir);
  const penanda = existsSync(jalur)
    ? (JSON.parse(readFileSync(jalur, "utf8")) as Record<string, unknown>)
    : {};
  penanda[`${login}:${id}`] = { login, pada: "2026-11-13T04:59:00Z" };
  vi.stubEnv("AUTORE_WORKSPACE", dir);
  writeFileSync(jalur, JSON.stringify(penanda, null, 2), "utf8");
}

// Loader di luar sasaran tes: tipenya cukup, isinya kosong supaya tidak menyentuh
// jaringan atau berkas sungguhan.
const runsLoader = (async () => ({ data: {} as never, stale: false })) as unknown as RunsLoader;
const activeLoader = (async () => ({ data: {} as never, stale: false })) as unknown as ActiveLoader;
const sbomLoader = (async () => ({ data: {} as never, stale: false })) as unknown as SbomLoader;

/** Rate limit dilewati: beberapa request berurutan dalam satu tes bukan sasaran di sini. */
const tanpaLimit = (async (_c: Context, next: () => Promise<void>) => {
  await next();
}) as unknown as MiddlewareHandler;

function api(
  berkas: string,
  panggilanPromote: string[][] = [],
  muatBukti?: (app: string, id: string, oleh: string) => Promise<unknown>,
) {
  const run = async (kind: "deploy" | "scan" | "quick-start" | "connect" | "remove"): Promise<ActionResult> => ({
    ok: true,
    status: 200,
    action: kind,
    target: APP,
    output: "lulus",
  });
  return createApp(
    undefined,
    {
      run,
      quickStart: async () => ({
        ok: true,
        status: 200,
        action: "quick-start",
        target: APP,
        output: "lulus",
      }),
      connect: async () => ({
        ok: true,
        status: 200,
        action: "connect",
        target: APP,
        output: "lulus",
      }),
      remove: async () => ({
        ok: true,
        status: 200,
        action: "remove",
        target: APP,
        output: "lulus",
      }),
    },
    runsLoader,
    { secret: SECRET },
    activeLoader,
    sbomLoader,
    () => 0,
    undefined,
    undefined,
    tanpaLimit,
    hatchApprovals({ ledger: () => berkas, clock: () => "2026-11-13T05:00:00Z" }),
    // Rollback diuji sampai batas spawn: tidak menyentuh Jenkins sungguhan.
    hatchRollback({
      ledger: () => berkas,
      bin: "autore",
      spawn: async () => ({ code: 0, stderr: "" }),
    }),
    hatchPromote({
      ledger: () => berkas,
      bin: "autore",
      spawn: async (_bin, args) => {
        panggilanPromote.push(args);
        return { code: 0, stderr: "" };
      },
    }),
    undefined,
    undefined,
    undefined,
    undefined,
    muatBukti as never,
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  lepasSemuaKunci();
});

describe("gerbang role endpoint approval", () => {
  it("dev ditolak approve (403) dan tidak ada event tertulis", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:dev");
    const app = api(berkas);

    const tolak = await app.request(`http://localhost/api/releases/${idRelease(1)}/approve`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
      body: JSON.stringify({ catatan: CATATAN }),
    });
    expect(tolak.status).toBe(403);

    // Login yang sama tetap boleh aksi tulis biasa: dev hanya kurang untuk approval.
    const deploy = await app.request("http://localhost/api/actions/deploy", {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi")}`, "content-type": "application/json" },
      body: JSON.stringify({ app: APP }),
    });
    expect(deploy.status).toBe(200);
    expect(eventsDi(berkas).filter((event) => event.kind === "approved")).toHaveLength(0);
  });

  it("qa boleh approve walau tokennya tidak membawa role", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    tandaiKartuDibuka(berkas, "budi", idRelease(1));
    const res = await api(berkas).request(`http://localhost/api/releases/${idRelease(1)}/approve`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
      body: JSON.stringify({ catatan: CATATAN }),
    });

    expect(res.status).toBe(200);
    expect(eventsDi(berkas).filter((event) => event.kind === "approved")).toHaveLength(1);
  });

  it("admin boleh approve", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "tugure-git-intern:admin");
    tandaiKartuDibuka(berkas, "Tugure-Git-Intern", idRelease(1));
    const res = await api(berkas).request(`http://localhost/api/releases/${idRelease(1)}/approve`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("Tugure-Git-Intern")}` },
      body: JSON.stringify({ catatan: CATATAN }),
    });

    expect(res.status).toBe(200);
    expect(eventsDi(berkas)[4]).toMatchObject({ kind: "approved", actor: "Tugure-Git-Intern" });
  });

  it("role di token tidak dipercaya: token ber-role admin ditolak bila allowlist bilang dev", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:dev");
    const res = await api(berkas).request(`http://localhost/api/releases/${idRelease(1)}/approve`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi", "admin")}` },
      body: JSON.stringify({ catatan: CATATAN }),
    });

    expect(res.status).toBe(403);
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("login di luar whitelist ditolak 403", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "orang-lain:admin");
    const res = await api(berkas).request(`http://localhost/api/releases/${idRelease(1)}/approve`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
      body: JSON.stringify({ catatan: CATATAN }),
    });

    expect(res.status).toBe(403);
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("promosi dev -> qa berlaku pada request berikutnya tanpa login ulang", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:dev");
    const app = api(berkas);
    const sesi = `authjs.session-token=${await cookie("budi")}`;
    const jalur = `http://localhost/api/releases/${idRelease(1)}/approve`;
    tandaiKartuDibuka(berkas, "budi", idRelease(1));

    expect((await app.request(jalur, { method: "POST", headers: { cookie: sesi } })).status).toBe(403);

    // Cookie yang sama, tanpa login ulang: allowlist dibaca ulang tiap request.
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    expect(
      (
        await app.request(jalur, {
          method: "POST",
          headers: { cookie: sesi },
          body: JSON.stringify({ catatan: CATATAN }),
        })
      ).status,
    ).toBe(200);
  });

  it("demosi admin -> dev menolak request tulis berikutnya tanpa login ulang", async () => {
    const berkas = ledgerTemp([...menungguPersetujuan(1), ...menungguPersetujuan(2)]);
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:admin");
    const app = api(berkas);
    const sesi = `authjs.session-token=${await cookie("budi")}`;

    // Build 2 yang sedang aktif di staging: build 1 sudah digantikan.
    tandaiKartuDibuka(berkas, "budi", idRelease(2));
    const pertama = await app.request(`http://localhost/api/releases/${idRelease(2)}/approve`, {
      method: "POST",
      headers: { cookie: sesi },
      body: JSON.stringify({ catatan: CATATAN }),
    });
    expect(pertama.status).toBe(200);

    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:dev");
    const kedua = await app.request(`http://localhost/api/releases/${idRelease(1)}/approve`, {
      method: "POST",
      headers: { cookie: sesi },
      body: JSON.stringify({ catatan: CATATAN }),
    });
    expect(kedua.status).toBe(403);
    expect(eventsDi(berkas).filter((event) => event.kind === "approved")).toHaveLength(1);
  });

  it("tanpa AUTH_SECRET tetap 503 walau allowlist mengizinkan", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:admin");
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    const app = api(berkas);
    // `auth.secret` eksplisit di tes ini diisi SECRET, jadi 503 hanya bisa datang
    // dari unit tanpa rahasia: buktikan lewat app kedua yang tidak diberi rahasia.
    const tanpaRahasia = createApp(
      undefined,
      {
        run: async () => ({ ok: true, status: 200, action: "deploy", target: APP, output: "lulus" }),
        quickStart: async () => ({
          ok: true,
          status: 200,
          action: "quick-start",
          target: APP,
          output: "lulus",
        }),
        connect: async () => ({
          ok: true,
          status: 200,
          action: "connect",
          target: APP,
          output: "lulus",
        }),
        remove: async () => ({
          ok: true,
          status: 200,
          action: "remove",
          target: APP,
          output: "lulus",
        }),
      },
      runsLoader,
      {},
      activeLoader,
      sbomLoader,
    );
    const res = await tanpaRahasia.request(`http://localhost/api/releases/${idRelease(1)}/approve`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
      body: JSON.stringify({ catatan: CATATAN }),
    });

    expect(res.status).toBe(503);
    expect(eventsDi(berkas)).toHaveLength(4);
    expect(app).toBeTruthy();
  });
});

describe("endpoint reject", () => {
  it("tanpa alasan 400, alasan kosong 400, dan tidak ada event ditulis", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    const app = api(berkas);
    const sesi = `authjs.session-token=${await cookie("budi")}`;
    const jalur = `http://localhost/api/releases/${idRelease(1)}/reject`;

    for (const body of [undefined, {}, { alasan: "" }, { alasan: "   " }, { alasan: 42 }]) {
      const res = await app.request(jalur, {
        method: "POST",
        headers: { cookie: sesi, "content-type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      expect(res.status).toBe(400);
    }
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("reject sah mengubah status jadi ditolak dan mencatat alasan di ledger", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    const res = await api(berkas).request(`http://localhost/api/releases/${idRelease(1)}/reject`, {
      method: "POST",
      headers: {
        cookie: `authjs.session-token=${await cookie("budi")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ alasan: "Regresi pembayaran klaim." }),
    });

    expect(res.status).toBe(200);
    expect(eventsDi(berkas)[4]).toMatchObject({
      kind: "rejected",
      error: "Regresi pembayaran klaim.",
      actor: "budi",
    });
  });

  it("dev ditolak reject (403)", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:dev");
    const res = await api(berkas).request(`http://localhost/api/releases/${idRelease(1)}/reject`, {
      method: "POST",
      headers: {
        cookie: `authjs.session-token=${await cookie("budi")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ alasan: "tidak setuju" }),
    });

    expect(res.status).toBe(403);
    expect(eventsDi(berkas)).toHaveLength(4);
  });
});

describe("approve bersamaan lewat HTTP", () => {
  it("dua approve paralel hanya menulis satu event", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa,siti:admin");
    tandaiKartuDibuka(berkas, "budi", idRelease(1));
    tandaiKartuDibuka(berkas, "siti", idRelease(1));
    const app = api(berkas);
    const jalur = `http://localhost/api/releases/${idRelease(1)}/approve`;
    tandaiKartuDibuka(berkas, "budi", idRelease(1));
    const [a, b] = await Promise.all([
      app.request(jalur, {
        method: "POST",
        headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
        body: JSON.stringify({ catatan: CATATAN }),
      }),
      app.request(jalur, {
        method: "POST",
        headers: { cookie: `authjs.session-token=${await cookie("siti")}` },
        body: JSON.stringify({ catatan: CATATAN }),
      }),
    ]);

    expect([a.status, b.status]).toEqual([200, 200]);
    expect(eventsDi(berkas).filter((event) => event.kind === "approved")).toHaveLength(1);
  });
});

describe("rollback lewat HTTP", () => {
  /** Dua release promosi penuh: build 2 aktif di staging+production, build 1 jadi target lama. */
  function duaRelease(digest1 = DIGEST, digest2 = "sha256:" + "3".repeat(64)): ReleaseEvent[] {
    const satu = (build: number, digest: string): ReleaseEvent[] => [
      ...menungguPersetujuan(build).map((event) =>
        event.kind === "digest_verified" || event.kind === "deploy_result"
          ? { ...event, digest, active_after: { deployment_id: `dep-stg-${build}`, digest } }
          : event,
      ),
      ev({ id: `approve-${build}`, kind: "approved", build_number: build, actor: "budi" }),
      ev({
        id: `deploy-prod-${build}`,
        kind: "deploy_result",
        environment: "production",
        digest,
        deployment_id: `dep-prod-${build}`,
        outcome: "success",
        active_before: null,
        active_after: { deployment_id: `dep-prod-${build}`, digest },
        build_number: build,
        health: "ok",
      }),
    ];
    return [...satu(1, digest1), ...satu(2, digest2)];
  }

  const kirim = async (berkas: string, build: number, body: unknown, login = "budi") => {
    const sesi = `authjs.session-token=${await cookie(login)}`;
    return api(berkas).request(`http://localhost/api/releases/${idRelease(build)}/rollback`, {
      method: "POST",
      headers: {
        cookie: sesi,
        "content-type": "application/json",
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  };

  it("R40 body tanpa environment ditolak 400 tanpa menyentuh ledger", async () => {
    const berkas = ledgerTemp(duaRelease());
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    const awal = eventsDi(berkas).length;

    for (const body of [{}, { environment: "Prod" }, "bukan json"]) {
      const res = await kirim(berkas, 2, body);
      expect(res.status).toBe(400);
    }
    expect(eventsDi(berkas)).toHaveLength(awal);
  });

  it("R41 dev ditolak rollback (403) dan tidak ada event tertulis", async () => {
    const berkas = ledgerTemp(duaRelease());
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:dev");
    const awal = eventsDi(berkas).length;

    const res = await kirim(berkas, 2, { environment: "staging" });
    expect(res.status).toBe(403);
    expect(eventsDi(berkas)).toHaveLength(awal);
  });

  it("R42 release tidak dikenal 404, tanpa deployment sehat sebelumnya 409", async () => {
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    const asing = ledgerTemp(duaRelease());
    expect((await kirim(asing, 9, { environment: "staging" })).status).toBe(404);

    const sepi = ledgerTemp(menungguPersetujuan(1));
    expect((await kirim(sepi, 1, { environment: "staging" })).status).toBe(409);
    expect(eventsDi(sepi)).toHaveLength(4);
  });

  it("R43 rollback staging mengembalikan 202 + job + target digest lama", async () => {
    const berkas = ledgerTemp(duaRelease());
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    const awal = eventsDi(berkas).length;

    const res = await kirim(berkas, 2, { environment: "staging" });
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      job: `${APP}-rollback`,
      environment: "staging",
      target_deployment_id: "dep-stg-1",
      target_digest: DIGEST,
    });
    expect(eventsDi(berkas)).toHaveLength(awal);
  });

  it("R44 rollback production ditolak untuk qa dan diterima untuk admin", async () => {
    const berkas = ledgerTemp(duaRelease());
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    const awal = eventsDi(berkas).length;
    expect((await kirim(berkas, 2, { environment: "production" })).status).toBe(403);
    expect(eventsDi(berkas)).toHaveLength(awal);

    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:admin");
    const res = await kirim(berkas, 2, { environment: "production" });
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      environment: "production",
      target_deployment_id: "dep-prod-1",
    });
  });
});

describe("gerbang role endpoint promosi", () => {
  const disetujui = (build: number): ReleaseEvent[] => [
    ...menungguPersetujuan(build),
    // Penyetuju sengaja bukan `budi`: promosi production harus oleh orang lain.
    ev({ id: `approve-${build}`, kind: "approved", build_number: build, actor: "sari" }),
  ];

  const kirim = async (berkas: string, build: number, panggilan: string[][] = []) =>
    api(berkas, panggilan).request(`http://localhost/api/releases/${idRelease(build)}/promote`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
    });

  it("R47 qa ditolak promosi (403) dan job tidak dipicu", async () => {
    const berkas = ledgerTemp(disetujui(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    const panggilan: string[][] = [];

    const res = await kirim(berkas, 1, panggilan);
    expect(res.status).toBe(403);
    expect(panggilan).toHaveLength(0);
  });

  it("R48 admin boleh promosi (202) dan CLI dipanggil dengan digest release", async () => {
    const berkas = ledgerTemp(disetujui(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:admin");
    const panggilan: string[][] = [];

    const res = await kirim(berkas, 1, panggilan);
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      job: `${APP}-promote`,
      environment: "production",
      digest: DIGEST,
    });
    expect(panggilan).toHaveLength(1);
    expect(panggilan[0]).toContain("trigger-promote");
    expect(panggilan[0]).toContain(DIGEST);
    expect(panggilan[0]).toContain("--deploy-port");
  });
});

describe("rilis yang sudah digantikan di staging", () => {
  /** Dua build berturut-turut: staging menunjuk deployment build 2, build 1 gugur. */
  const duaMenunggu = (): ReleaseEvent[] => [...menungguPersetujuan(1), ...menungguPersetujuan(2)];

  it("R49 approve rilis lama ditolak 409 tanpa menulis event, tolak tetap boleh", async () => {
    const berkas = ledgerTemp(duaMenunggu());
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    const app = api(berkas);
    const sesi = `authjs.session-token=${await cookie("budi")}`;
    tandaiKartuDibuka(berkas, "budi", idRelease(1));
    const awal = eventsDi(berkas).length;

    const ditolak = await app.request(`http://localhost/api/releases/${idRelease(1)}/approve`, {
      method: "POST",
      headers: { cookie: sesi },
      body: JSON.stringify({ catatan: CATATAN }),
    });
    expect(ditolak.status).toBe(409);
    expect(eventsDi(berkas)).toHaveLength(awal);

    // Rilis gugur tetap bisa ditolak: itu jalur membersihkan tumpukan di dashboard.
    const bersih = await app.request(`http://localhost/api/releases/${idRelease(1)}/reject`, {
      method: "POST",
      headers: { cookie: sesi, "content-type": "application/json" },
      body: JSON.stringify({ alasan: "sudah digantikan build 2" }),
    });
    expect(bersih.status).toBe(200);
  });

  it("R50 rilis yang sedang aktif di staging tetap boleh approve", async () => {
    const berkas = ledgerTemp(duaMenunggu());
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");

    tandaiKartuDibuka(berkas, "budi", idRelease(2));
    const res = await api(berkas).request(`http://localhost/api/releases/${idRelease(2)}/approve`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
      body: JSON.stringify({ catatan: CATATAN }),
    });
    expect(res.status).toBe(200);
  });

  it("R51 promote rilis lama ditolak 409 dan job tidak dipicu", async () => {
    const berkas = ledgerTemp([
      ...duaMenunggu(),
      ev({ id: "approve-1", kind: "approved", build_number: 1, actor: "sari" }),
      ev({ id: "approve-2", kind: "approved", build_number: 2, actor: "sari" }),
    ]);
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:admin");
    const panggilan: string[][] = [];

    const res = await api(berkas, panggilan).request(`http://localhost/api/releases/${idRelease(1)}/promote`, {
      method: "POST",
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
    });
    expect(res.status).toBe(409);
    expect(panggilan).toHaveLength(0);
  });
});

describe("gerbang jejak audit approve", () => {
  const jalurApprove = (build: number) => `http://localhost/api/releases/${idRelease(build)}/approve`;

  it("tanpa catatan 400 dan tidak ada event ditulis", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    tandaiKartuDibuka(berkas, "budi", idRelease(1));
    const app = api(berkas);
    const sesi = `authjs.session-token=${await cookie("budi")}`;

    for (const body of [
      undefined,
      {},
      { catatan: "" },
      { catatan: "   " },
      { catatan: 42 },
      { alasan: "bukan catatan" },
    ]) {
      const res = await app.request(jalurApprove(1), {
        method: "POST",
        headers: { cookie: sesi, "content-type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      expect(res.status).toBe(400);
    }
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("catatan tersimpan di event approved", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    tandaiKartuDibuka(berkas, "budi", idRelease(1));

    const res = await api(berkas).request(jalurApprove(1), {
      method: "POST",
      headers: {
        cookie: `authjs.session-token=${await cookie("budi")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ catatan: CATATAN }),
    });

    expect(res.status).toBe(200);
    expect(eventsDi(berkas)[4]).toMatchObject({ kind: "approved", actor: "budi", catatan: CATATAN });
  });

  it("409 kalau kartunya belum pernah dibuka akun itu, tanpa menulis event", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    // Workspace ada dan ledger terbaca, tapi penanda buka belum dibuat akun ini.
    vi.stubEnv("AUTORE_WORKSPACE", dirname(berkas));

    const res = await api(berkas).request(jalurApprove(1), {
      method: "POST",
      headers: {
        cookie: `authjs.session-token=${await cookie("budi")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ catatan: CATATAN }),
    });

    expect(res.status).toBe(409);
    const badan = (await res.json()) as { error: string };
    expect(badan.error).toContain("buka");
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("kartu yang dibuka akun lain tetap 409", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa,siti:qa");
    tandaiKartuDibuka(berkas, "siti", idRelease(1));

    const res = await api(berkas).request(jalurApprove(1), {
      method: "POST",
      headers: {
        cookie: `authjs.session-token=${await cookie("budi")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ catatan: CATATAN }),
    });

    expect(res.status).toBe(409);
  });

  it("membaca bukti rilis menandai kartunya dibuka untuk akun itu", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    vi.stubEnv("AUTORE_WORKSPACE", dirname(berkas));

    // Loader bukti menjalankan CLI sungguhan; yang diuji di sini penandanya,
    // bukan isi buktinya, jadi status responsnya tidak dipatok.
    await api(berkas).request(`http://localhost/api/releases/${idRelease(1)}/bukti?app=${APP}`, {
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
    });

    const penanda = await bacaPenanda(jalurPenanda(dirname(berkas)));
    expect(penanda[`budi:${idRelease(1)}`]).toMatchObject({ login: "budi" });
  });

  it("tidak menandai kartu dibuka kalau bukti tidak ditemukan (404)", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    vi.stubEnv("AUTORE_WORKSPACE", dirname(berkas));

    const res = await api(berkas, [], async () => null).request(
      `http://localhost/api/releases/${idRelease(1)}/bukti?app=${APP}`,
      { headers: { cookie: `authjs.session-token=${await cookie("budi")}` } },
    );

    expect(res.status).toBe(404);
    const penanda = await bacaPenanda(jalurPenanda(dirname(berkas)));
    expect(penanda[`budi:${idRelease(1)}`]).toBeUndefined();
  });

  it("tidak menandai kartu dibuka kalau bukti gagal disusun (502)", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1));
    vi.stubEnv("AUTORE_ALLOWED_USERS", "budi:qa");
    vi.stubEnv("AUTORE_WORKSPACE", dirname(berkas));

    const res = await api(berkas, [], async () => {
      throw new Error("CLI gagal");
    }).request(`http://localhost/api/releases/${idRelease(1)}/bukti?app=${APP}`, {
      headers: { cookie: `authjs.session-token=${await cookie("budi")}` },
    });

    expect(res.status).toBe(502);
    const penanda = await bacaPenanda(jalurPenanda(dirname(berkas)));
    expect(penanda[`budi:${idRelease(1)}`]).toBeUndefined();
  });
});
