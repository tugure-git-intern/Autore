import { randomBytes } from "node:crypto";
import { encode } from "next-auth/jwt";
import { describe, expect, it, vi } from "vitest";
import type { EnvironmentsPayload, Role } from "@autore/contracts";
import { createApp } from "./index";
import type { LingkunganHandler } from "./settings-lingkungan";

/**
 * Gerbang HTTP halaman Pengaturan → Lingkungan: admin untuk GET maupun PUT,
 * body cacat ditolak sebelum handler jalan, dan hasil handler diteruskan apa
 * adanya. Logika tulisnya diuji di `settings-lingkungan.test.ts`.
 */

const SECRET = randomBytes(40).toString("hex");
const ROUTE = "http://localhost/api/settings/environments";

async function cookie(login = "alif") {
  return `authjs.session-token=${await encode({
    token: { login, sub: "1" },
    secret: SECRET,
    salt: "authjs.session-token",
  })}`;
}

const PAYLOAD: EnvironmentsPayload = {
  revisi: "abc",
  apps: [{ nama: "cek", terdaftar: true, staging: { target: "vps-staging", deploy_port: 8300 }, production: null }],
};

function handler(overrides: Partial<LingkunganHandler> = {}): LingkunganHandler {
  return {
    baca: async () => PAYLOAD,
    simpan: async () => ({ ok: true as const, status: 200 as const, backup: "/tmp/env.bak", apps: PAYLOAD.apps }),
    ...overrides,
  };
}

function appDengan(role: Role, h: LingkunganHandler = handler()) {
  const args: unknown[] = new Array(16).fill(undefined);
  args[3] = { secret: SECRET, allowed: new Map([["alif", role]]) };
  args[15] = h;
  return createApp(...(args as Parameters<typeof createApp>));
}

const put = (app: ReturnType<typeof createApp>, body: unknown, ck?: string) =>
  app.request(ROUTE, {
    method: "PUT",
    headers: { "content-type": "application/json", ...(ck ? { cookie: ck } : {}) },
    body: JSON.stringify(body),
  });

describe("GET /api/settings/environments", () => {
  it("menolak non-admin walau hanya membaca", async () => {
    const res = await appDengan("dev").request(ROUTE, { headers: { cookie: await cookie() } });
    expect(res.status).toBe(403);
  });

  it("mengembalikan peta lingkungan untuk admin", async () => {
    const res = await appDengan("admin").request(ROUTE, { headers: { cookie: await cookie() } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(PAYLOAD);
  });
});

describe("PUT /api/settings/environments", () => {
  it("menolak body yang portnya bukan angka, tanpa memanggil handler", async () => {
    const simpan = vi.fn();
    const h = handler({ simpan });
    const res = await put(
      appDengan("admin", h),
      { revisi: "abc", apps: [{ nama: "cek", staging: { target: "vps-staging", deploy_port: "8300" }, production: null }] },
      await cookie(),
    );
    expect(res.status).toBe(400);
    expect(simpan).not.toHaveBeenCalled();
  });

  it("meneruskan status dan pesan handler apa adanya", async () => {
    const h = handler({
      simpan: async () => ({ ok: false as const, status: 409 as const, error: "Berkas berubah sejak dibuka; muat ulang lalu ulangi." }),
    });
    const res = await put(appDengan("admin", h), { revisi: "abc", apps: [] }, await cookie());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      ok: false,
      status: 409,
      error: "Berkas berubah sejak dibuka; muat ulang lalu ulangi.",
    });
  });
});
