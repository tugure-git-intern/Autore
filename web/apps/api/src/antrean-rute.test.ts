import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "@auth/core/jwt";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./index";
import { jalurPenanda } from "./antrean";

/**
 * Gerbang role antrean harus sama dengan gerbang approval (`qa`): kalau UI
 * membolehkan membuka antrean tapi API menolak (atau sebaliknya), QA melihat
 * halaman kosong tanpa sebab. Cookie di sini JWE asli supaya lewat middleware
 * auth yang sama dengan produksi.
 */
const SECRET = randomBytes(40).toString("hex");
const ALLOWED = new Map<string, "dev" | "qa">([
  ["dev-orang", "dev"],
  ["qa-orang", "qa"],
]);

/** Penanda ditulis ke workspace sementara: tes tidak boleh mengotori berkas produksi. */
let workspace = "";

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), "antrean-rute-"));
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

describe("rute /api/antrean", () => {
  it("menolak dev dengan 403 sebelum handler jalan", async () => {
    const res = await app().request("http://localhost/api/antrean", {
      headers: { cookie: await cookie("dev-orang") },
    });
    expect(res.status).toBe(403);
  });

  it("meloloskan qa ke handler dan menandai dibuka dengan login sesi", async () => {
    const res = await app().request("http://localhost/api/antrean", {
      headers: { cookie: await cookie("qa-orang") },
    });
    // 200 = ledger terbaca; 502 = CLI autore tidak ada di mesin tes. Keduanya
    // membuktikan gerbang role sudah lewat.
    expect([200, 502]).toContain(res.status);

    const id = `cek-cek:${"a".repeat(40)}:9`;
    const tanda = await app().request(
      `http://localhost/api/antrean/${encodeURIComponent(id)}/dibuka`,
      { method: "POST", headers: { cookie: await cookie("qa-orang") } },
    );
    expect(tanda.status).toBe(200);
    expect(await tanda.json()).toMatchObject({ ok: true, dibuka_oleh: "qa-orang" });
    expect(jalurPenanda()).toBe(join(workspace, "antrean-dibuka.json"));
  });

  it("satu putaran tinjauan QA tidak menghabiskan kuota baca", async () => {
    // Halaman QA menarik antrean, lalu satu permintaan per kartu bukti yang
    // dibuka; lencana notifikasi menarik ember yang sama. Kuota baca bersama
    // terlampaui hanya oleh pemakaian normal, dan yang dilihat QA adalah
    // "terlalu banyak permintaan" padahal ia baru mengklik beberapa kartu.
    const aplikasi = app();
    const statuses: number[] = [];
    for (let i = 0; i < 40; i++) {
      const res = await aplikasi.request("http://localhost/api/antrean", {
        headers: { cookie: await cookie("qa-orang") },
      });
      statuses.push(res.status);
    }

    expect(statuses.filter((s) => s === 429)).toEqual([]);
  });
});
