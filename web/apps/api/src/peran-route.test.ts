import { randomBytes } from "node:crypto";
import { encode } from "@auth/core/jwt";
import {
  susunDokumenPeran,
  type BarisAuditPeran,
  type DokumenPeran,
  type Role,
} from "@autore/contracts";
import { describe, expect, it } from "vitest";

import { createApp } from "./index";

/** Cookie JWE asli @auth/core supaya gerbang sesi yang diuji sama dengan produksi. */
const SECRET = randomBytes(40).toString("hex");
const CETAK_PADA = "2026-12-13T12:00:00.000Z";

async function sesi(login: string): Promise<string> {
  return `authjs.session-token=${await encode({
    token: { login, sub: "1" },
    secret: SECRET,
    salt: "authjs.session-token",
  })}`;
}

/** Allowlist uji: login pemanggil harus ada di sini, kalau tidak gerbang menjawab 403. */
const AKUN_UJI = new Map<string, Role>([
  ["maliffadlan", "dev"],
  ["tugure-git-intern", "admin"],
]);

const AKUN: Array<[string, Role]> = [
  ["tugure-git-intern", "admin"],
  ["ryusicode", "qa"],
  ["maliffadlan", "dev"],
];

function baris(isi: Partial<BarisAuditPeran> & { ts: string; action: string }): BarisAuditPeran {
  return { login: "maliffadlan2", target: "cek-cek", lingkungan: "", exit: 0, ...isi };
}

function dokumen(dicetak_oleh: string): DokumenPeran {
  return susunDokumenPeran({
    akun: new Map(AKUN),
    audit: [baris({ ts: "2026-12-09T16:01:10.899Z", action: "approve" })],
    dicetak_oleh,
    cetak_pada: CETAK_PADA,
  });
}

/**
 * Loader peran palsu: rute diuji tanpa menyentuh berkas allowlist maupun catatan
 * audit yang sebenarnya, dan `dicetak_oleh` wajib datang dari sesi.
 */
function api(
  peran: (oleh: string) => Promise<DokumenPeran>,
  allowed: ReadonlyMap<string, Role> = AKUN_UJI,
) {
  return createApp(
    undefined,
    undefined,
    undefined,
    { secret: SECRET, allowed },
    undefined,
    undefined,
    () => Date.parse(CETAK_PADA),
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
    undefined,
    peran,
  );
}

describe("GET /api/peran", () => {
  it("menolak tanpa sesi dan tidak memanggil loader", async () => {
    let dipanggil = false;
    const app = api(async (oleh) => {
      dipanggil = true;
      return dokumen(oleh);
    });

    const res = await app.request("http://localhost/api/peran");

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ ok: false, status: 401 });
    expect(dipanggil).toBe(false);
  });

  it("membalas amplop { data, stale } tanpa cache untuk sesi berperan dev", async () => {
    const app = api(async (oleh) => dokumen(oleh));

    const res = await app.request("http://localhost/api/peran", {
      headers: { cookie: await sesi("maliffadlan") },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const isi = (await res.json()) as { data: DokumenPeran; stale: boolean };
    expect(isi.stale).toBe(false);
    expect(isi.data.dicetak_oleh).toBe("maliffadlan");
    expect(isi.data.cetak_pada).toBe(CETAK_PADA);
    expect(isi.data.ringkasan).toEqual({ admin: 1, qa: 1, dev: 1, total: 3 });
  });

  it("menolak 403 akun yang tidak ada di allowlist", async () => {
    const app = api(async (oleh) => dokumen(oleh));

    const res = await app.request("http://localhost/api/peran", {
      headers: { cookie: await sesi("orang-luar") },
    });

    expect(res.status).toBe(403);
  });
});

describe("GET /api/peran.docx", () => {
  it("menolak tanpa sesi, sama seperti versi JSON", async () => {
    const app = api(async (oleh) => dokumen(oleh));

    const res = await app.request("http://localhost/api/peran.docx");

    expect(res.status).toBe(401);
  });

  it("mengirim arsip docx dengan nama berkas bercap tanggal", async () => {
    const app = api(async (oleh) => dokumen(oleh));

    const res = await app.request("http://localhost/api/peran.docx", {
      headers: { cookie: await sesi("tugure-git-intern") },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="dokumen-peran-audit-2026-12-13.docx"',
    );

    const berkas = Buffer.from(await res.arrayBuffer());
    expect(berkas.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");
    // EOCD di akhir arsip: tanpa catatan pusat itu, Word menolak berkasnya.
    expect(berkas.readUInt32LE(berkas.length - 22)).toBe(0x06054b50);
  });
});
