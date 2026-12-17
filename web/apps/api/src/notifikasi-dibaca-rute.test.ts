import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "@auth/core/jwt";
import { beforeAll, describe, expect, it } from "vitest";

import { createApp } from "./index";
import { bacaPenandaDibaca, jalurPenandaDibaca } from "./notifikasi-dibaca";

/**
 * Catatan "sudah dibaca" ikut akun, bukan ikut peramban: dibaca di laptop, di
 * perangkat lain pun terbaca. Karena itu gerbangnya di API (role `dev` seperti
 * feed-nya) dan isinya per login, bukan satu cap bersama.
 */
const SECRET = randomBytes(40).toString("hex");
const ALLOWED = new Map<string, "dev" | "qa">([
  ["dev-satu", "dev"],
  ["dev-dua", "dev"],
  ["qa-orang", "qa"],
]);

/** Penanda ditulis ke workspace sementara: tes tidak boleh mengotori berkas produksi. */
let workspace = "";

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), "notif-rute-"));
  process.env.AUTORE_WORKSPACE = workspace;
});

async function cookie(login: string): Promise<string> {
  const token = await encode({
    token: { login, sub: "1" },
    secret: SECRET,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${token}`;
}

function app() {
  return createApp(undefined, undefined, undefined, { secret: SECRET, allowed: ALLOWED });
}

async function catat(login: string, ts: unknown) {
  return app().request("http://localhost/api/notifikasi/dibaca", {
    method: "POST",
    headers: { cookie: await cookie(login), "content-type": "application/json" },
    body: JSON.stringify({ ts }),
  });
}

async function feed(login: string) {
  const res = await app().request("http://localhost/api/notifikasi", {
    headers: { cookie: await cookie(login) },
  });
  const badan = (await res.json()) as { data?: { terakhir_dibaca?: string } };
  return { status: res.status, terakhir: badan.data?.terakhir_dibaca ?? "" };
}

describe("rute /api/notifikasi/dibaca", () => {
  it("gerbangnya sama dengan feed (dev minimum), jadi qa juga boleh mencatat", async () => {
    // Bukan gerbang aksi: yang disimpan cuma cap waktu baca. Siapa pun yang boleh
    // membaca feed boleh menandainya terbaca; kalau tidak, QA melihat lencana
    // yang tak pernah bisa ia nol-kan.
    expect((await catat("qa-orang", "2026-12-13T10:20:00Z")).status).toBe(200);
  });

  it("mencatat waktu untuk akun yang meminta", async () => {
    const res = await catat("dev-satu", "2026-12-13T10:20:00Z");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: 200, terakhir_dibaca: "2026-12-13T10:20:00Z" });

    const penanda = await bacaPenandaDibaca(jalurPenandaDibaca(workspace));
    expect(penanda["dev-satu"]).toBe("2026-12-13T10:20:00Z");
  });

  it("feed memuat cap waktu akun itu saja", async () => {
    await catat("dev-satu", "2026-12-13T10:20:00Z");
    await catat("dev-dua", "2026-12-13T12:00:00Z");

    // CLI `autore` tidak ada di mesin tes: feed-nya kosong + stale, tapi cap
    // waktunya tetap dari sesi yang meminta.
    expect(await feed("dev-satu")).toEqual({ status: 200, terakhir: "2026-12-13T10:20:00Z" });
    expect(await feed("dev-dua")).toEqual({ status: 200, terakhir: "2026-12-13T12:00:00Z" });
  });

  it("badan yang tidak berbentuk benar dijawab 400 dan tidak ditulis", async () => {
    const jalur = jalurPenandaDibaca(workspace);
    const sebelum = await bacaPenandaDibaca(jalur);

    for (const ts of [undefined, "", "   ", 42, "kemarin", "2026-12-13"]) {
      const res = await catat("dev-dua", ts);
      expect(res.status, `ts=${String(ts)}`).toBe(400);
    }
    expect(await bacaPenandaDibaca(jalur)).toEqual(sebelum);

    const tambahan = await catat("dev-dua", { ts: "2026-12-13T10:00:00Z" });
    expect(tambahan.status).toBe(400);
  });

  it("tanpa sesi dijawab 401", async () => {
    const res = await app().request("http://localhost/api/notifikasi/dibaca", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ts: "2026-12-13T10:20:00Z" }),
    });
    expect(res.status).toBe(401);
  });
});
