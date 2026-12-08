import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "@auth/core/jwt";
import { describe, expect, it, vi, type Mock, type MockedFunction } from "vitest";
import { hatchConsole } from "./console";
import type { SpawnAction, SpawnResult } from "./actions";

// Konsol baca-saja: tidak boleh menyentuh pencatat audit sama sekali.
vi.mock("./audit", () => ({ catatAudit: vi.fn(), bacaAudit: vi.fn(async () => []) }));

/**
 * Gerbang konsol diuji lewat cookie JWE asli supaya middleware auth yang sama
 * dengan produksi ikut berjalan (peran datang dari allowlist, bukan dari body).
 */
const TEST_SECRET = randomBytes(40).toString("hex");

async function cookie(): Promise<string> {
  return `authjs.session-token=${await encode({
    token: { login: "alif", sub: "1" },
    secret: TEST_SECRET,
    salt: "authjs.session-token",
  })}`;
}

const PAYLOAD = {
  sumber: "build:tes-web",
  build: 23,
  baris: [{ teks: "Finished: SUCCESS", tingkat: "sukses" }],
  mulaiBerikutnya: 91412,
  lanjut: false,
};

const lolos = (): SpawnResult => ({ exitCode: 0, stdout: JSON.stringify(PAYLOAD), stderr: "" });
const ws = (): string => "/tmp/autore-console-tes";

/** Aplikasi uji: spawn selalu palsu, tidak ada proses nyata dijalankan. */
async function appConsole(
  peran: "admin" | "dev",
  opsi: { siapkan?: (spawn: MockedFunction<SpawnAction>) => void; workspace?: string } = {},
) {
  const { createApp } = await import("./index");
  const dir = opsi.workspace ?? (await mkdtemp(join(tmpdir(), "autore-console-")));
  const spawn: MockedFunction<SpawnAction> = vi.fn(async () => lolos());
  opsi.siapkan?.(spawn);
  const konsol = hatchConsole({ workspace: dir, spawn, bin: "autore" });
  // Param sesudah `settings` hanya diisi ini; sisanya pakai default produksi.
  const app = createApp(
    undefined,
    undefined,
    undefined,
    { secret: TEST_SECRET, allowlist: () => new Map([["alif", peran]]) },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    konsol,
  );
  return { app, spawn };
}

const get = async (
  app: { request: (url: string, init?: RequestInit) => Response | Promise<Response> },
  jalur: string,
) => app.request(`http://localhost${jalur}`, { headers: { cookie: await cookie() } });

const argsDari = (spawn: ReturnType<typeof vi.fn>): string[] =>
  (spawn.mock.calls[0] as unknown as [string, string[]])[1];

describe("GET /api/console", () => {
  it("menerima dev pada sumber build dan meneruskannya ke CLI", async () => {
    const { app, spawn } = await appConsole("dev");

    const res = await get(app, "/api/console?sumber=build:tes-web");

    expect(res.status).toBe(200);
    expect(argsDari(spawn)).toEqual(["console", "build:tes-web", "--json", "--lines", "200"]);
  });

  it("menolak dev pada sumber sistem dengan 403 tanpa menjalankan CLI", async () => {
    const { app, spawn } = await appConsole("dev");

    const res = await get(app, "/api/console?sumber=sistem");

    expect(res.status).toBe(403);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("menolak dev pada sumber layanan dengan 403 tanpa menjalankan CLI", async () => {
    const { app, spawn } = await appConsole("dev");

    const res = await get(app, "/api/console?sumber=layanan:autore-jenkins");

    expect(res.status).toBe(403);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("meneruskan permintaan admin ke CLI tanpa shell dan mengembalikan payload apa adanya", async () => {
    const { app, spawn } = await appConsole("admin");

    const res = await get(app, "/api/console?sumber=build:tes-web");

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(PAYLOAD);
    const [bin, args] = spawn.mock.calls[0] as unknown as [string, string[]];
    expect(bin).toBe("autore");
    expect(args).toEqual(["console", "build:tes-web", "--json", "--lines", "200"]);
    const opsi = (spawn.mock.calls[0] as unknown as [string, string[], { shell: unknown }])[2];
    expect(opsi.shell).toBe(false);
  });

  it("meneruskan offset dan batas baris ke CLI", async () => {
    const { app, spawn } = await appConsole("admin");

    const res = await get(app, "/api/console?sumber=app:cek-cek&mulai=91412&baris=50");

    expect(res.status).toBe(200);
    expect(argsDari(spawn)).toEqual([
      "console",
      "app:cek-cek",
      "--json",
      "--lines",
      "50",
      "--mulai",
      "91412",
    ]);
  });

  it("menolak sumber di luar daftar tetap dengan 400 tanpa menjalankan proses", async () => {
    const { app, spawn } = await appConsole("admin");

    for (const sumber of ["sh -c id", "build:../etc", "", "sistem;rm -rf /"]) {
      const res = await get(app, `/api/console?sumber=${encodeURIComponent(sumber)}`);
      expect(res.status).toBe(400);
    }
    expect(spawn).not.toHaveBeenCalled();
  });

  it("biner yang belum mengenal console (exit 2) jadi 503, bukan 404", async () => {
    const { app } = await appConsole("admin", {
      siapkan: (spawn) =>
        spawn.mockResolvedValue({
          exitCode: 2,
          stdout: "",
          stderr: "error: unrecognized subcommand 'console'",
        }),
    });

    const res = await get(app, "/api/console?sumber=sistem");

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: "biner autore tidak mengenal perintah console: error: unrecognized subcommand 'console'",
    });
  });

  it("memetakan kegagalan CLI jadi 404 dengan pesan CLI", async () => {
    const { app } = await appConsole("admin", {
      siapkan: (spawn) =>
        spawn.mockResolvedValue({
          exitCode: 1,
          stdout: "",
          stderr: "Job 'tidak-ada' tidak ada di Jenkins.\n",
        }),
    });

    const res = await get(app, "/api/console?sumber=build:tidak-ada");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Job 'tidak-ada' tidak ada di Jenkins." });
  });

  it("menolak keluaran CLI yang tidak sesuai kontrak dengan 422", async () => {
    const { app } = await appConsole("admin", {
      // Tingkat asing = kontrak dilanggar; halaman tidak boleh menebak warnanya.
      siapkan: (spawn) =>
        spawn.mockResolvedValue({
          exitCode: 0,
          stdout: JSON.stringify({ ...PAYLOAD, baris: [{ teks: "x", tingkat: "ungu" }] }),
          stderr: "",
        }),
    });

    const res = await get(app, "/api/console?sumber=build:tes-web");

    expect(res.status).toBe(422);
  });

  it("menjawab 504 saat CLI melewati batas waktu", async () => {
    const { app } = await appConsole("admin", {
      siapkan: (spawn) =>
        spawn.mockRejectedValue(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })),
    });

    const res = await get(app, "/api/console?sumber=build:tes-web");

    expect(res.status).toBe(504);
  });

  it("tidak menulis jejak audit, walau dibuka lalu di-poll", async () => {
    const audit = (await import("./audit")).catatAudit as unknown as Mock;
    const { app } = await appConsole("admin");

    await get(app, "/api/console?sumber=build:tes-web");
    await get(app, "/api/console?sumber=build:tes-web&mulai=91412");
    await get(app, "/api/console?sumber=build:tes-web&mulai=95000");

    expect(audit).not.toHaveBeenCalled();
  });

  it("melayani polling 2 detik tanpa kena rate limit aksi 10/menit", async () => {
    const { app } = await appConsole("admin");

    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) {
      const res = await get(app, "/api/console?sumber=sistem");
      statuses.push(res.status);
    }

    expect(statuses.every((s) => s === 200)).toBe(true);
  });

  it("menjawab 503 kalau AUTORE_WORKSPACE belum diset di unit", async () => {
    const { app, spawn } = await appConsole("admin", { workspace: "" });

    const res = await get(app, "/api/console?sumber=build:tes-web");

    expect(res.status).toBe(503);
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("hatchConsole", () => {
  it("memakai bawaan saat `baris` tidak masuk akal, bukan meneruskan angka aneh", async () => {
    const spawn = vi.fn(async () => lolos());
    const k = hatchConsole({ workspace: ws(), spawn, bin: "autore" });

    await k.ambil("sistem", 0, Number.NaN, "admin");
    await k.ambil("sistem", -5, 10_000, "admin");

    const panggilan = spawn.mock.calls as unknown as [string, string[]][];
    expect(panggilan[0][1]).toEqual(["console", "sistem", "--json", "--lines", "200"]);
    // Batas atas dijaga supaya permintaan raksasa tidak menarik seluruh log build.
    expect(panggilan[1][1]).toEqual(["console", "sistem", "--json", "--lines", "2000"]);
  });
});
