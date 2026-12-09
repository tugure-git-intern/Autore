import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Identitas } from "./session";
import { hatchLingkungan } from "./settings-lingkungan";

/**
 * Perilaku halaman Pengaturan → Lingkungan di tingkat handler: port kembar,
 * app tak dikenal, revisi basi, kunci asing yang harus dipertahankan, dan audit.
 * Gerbang role diuji di `settings-lingkungan-route.test.ts`.
 */

const AKTOR: Identitas = { login: "alif", nama: "Alif", email: "alif@example.com" };

const AWAL = {
  cek: {
    production: { container_port: 8000, deploy_port: 8301, target: "127.0.0.1:8301" },
    staging: { deploy_port: 8300, target: "vps-staging" },
  },
  "cek-cek": {
    staging: { deploy_port: 8319, target: "vps-staging" },
  },
};

async function siapkan(awal: unknown = AWAL, daftarApp: string[] = ["cek", "cek-cek", "app-baru"]) {
  const dir = await mkdtemp(join(tmpdir(), "autore-lingkungan-"));
  const jalur = join(dir, "environments.json");
  await writeFile(jalur, JSON.stringify(awal, null, 2));
  const audit = vi.fn(async () => {});
  return {
    jalur,
    audit,
    handler: hatchLingkungan({ jalur: () => jalur, audit, daftarApp: async () => daftarApp }),
  };
}

describe("settings lingkungan: baca", () => {
  it("mengirim app terurut, penanda terdaftar, dan revisi isi berkas", async () => {
    const { handler } = await siapkan();

    const payload = await handler.baca(AKTOR);

    expect(payload.revisi).toMatch(/^[0-9a-f]{16}$/);
    expect(payload.apps).toEqual([
      {
        nama: "app-baru",
        terdaftar: true,
        staging: null,
        production: null,
      },
      {
        nama: "cek",
        terdaftar: true,
        staging: { target: "vps-staging", deploy_port: 8300 },
        production: { target: "127.0.0.1:8301", deploy_port: 8301 },
      },
      {
        nama: "cek-cek",
        terdaftar: true,
        staging: { target: "vps-staging", deploy_port: 8319 },
        production: null,
      },
    ]);
  });

  it("menandai app yang hanya ada di berkas sebagai tidak terdaftar, bukan menjatuhkannya", async () => {
    const { handler } = await siapkan({ "app-hantu": { staging: { deploy_port: 8400, target: "vps-staging" } } }, ["cek"]);
    const payload = await handler.baca(AKTOR);
    expect(payload.apps).toEqual([
      { nama: "app-hantu", terdaftar: false, staging: { target: "vps-staging", deploy_port: 8400 }, production: null },
      { nama: "cek", terdaftar: true, staging: null, production: null },
    ]);
  });
});

describe("settings lingkungan: simpan", () => {
  it("menulis perubahan, menyisakan backup, mempertahankan container_port, dan mencatat audit", async () => {
    const { handler, audit, jalur } = await siapkan();
    const { revisi, apps } = await handler.baca(AKTOR);
    const sesudah = apps.map((app) =>
      app.nama === "cek-cek"
        ? { nama: app.nama, staging: { target: "vps-staging", deploy_port: 8320 }, production: null }
        : { nama: app.nama, staging: app.staging, production: app.production },
    );

    const hasil = await handler.simpan(AKTOR, { revisi, apps: sesudah });

    expect(hasil.ok).toBe(true);
    if (hasil.ok) {
      expect(await readFile(hasil.backup, "utf8")).toContain('"deploy_port": 8319');
    }
    const berkas = JSON.parse(await readFile(jalur, "utf8")) as Record<string, Record<string, Record<string, unknown>>>;
    expect(berkas["cek-cek"].staging.deploy_port).toBe(8320);
    expect(berkas.cek.production.container_port).toBe(8000);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        login: "alif",
        action: "settings-lingkungan",
        target: "lingkungan:3 cek-cek:staging=8319→8320",
        exit: 0,
      }),
    );
  });

  it("menolak port yang dipakai dua tempat, tanpa menyentuh berkas", async () => {
    const { handler, jalur } = await siapkan();
    const asli = await readFile(jalur, "utf8");
    const { revisi } = await handler.baca(AKTOR);

    const hasil = await handler.simpan(AKTOR, {
      revisi,
      apps: [
        { nama: "cek", staging: { target: "vps-staging", deploy_port: 8300 }, production: null },
        { nama: "cek-cek", staging: { target: "vps-staging", deploy_port: 8300 }, production: null },
      ],
    });

    expect(hasil).toEqual({
      ok: false,
      status: 400,
      error: "port 8300 dipakai dua tempat: cek (staging) dan cek-cek (staging)",
    });
    expect(await readFile(jalur, "utf8")).toBe(asli);
  });

  it("menolak app yang tidak ada di workspace maupun registry", async () => {
    const { handler } = await siapkan(AWAL, ["cek"]);
    const { revisi } = await handler.baca(AKTOR);

    const hasil = await handler.simpan(AKTOR, {
      revisi,
      apps: [{ nama: "app-karangan", staging: { target: "vps-staging", deploy_port: 8400 }, production: null }],
    });

    expect(hasil.ok).toBe(false);
    if (!hasil.ok) expect(hasil.status).toBe(400);
  });

  it("menolak revisi basi supaya suntingan admin lain tidak hilang", async () => {
    const { handler } = await siapkan();
    const { apps } = await handler.baca(AKTOR);

    const hasil = await handler.simpan(AKTOR, { revisi: "sidik-lama", apps });

    expect(hasil.ok).toBe(false);
    if (!hasil.ok) expect(hasil.status).toBe(409);
  });

  it("menerima app baru dari registry dengan kedua lingkungan kosong", async () => {
    const { handler, jalur } = await siapkan();
    const { revisi, apps } = await handler.baca(AKTOR);
    const isi = apps.map((app) =>
      app.nama === "app-baru"
        ? { nama: app.nama, staging: { target: "vps-staging", deploy_port: 8400 }, production: { target: "127.0.0.1:8401", deploy_port: 8401 } }
        : { nama: app.nama, staging: app.staging, production: app.production },
    );

    const hasil = await handler.simpan(AKTOR, { revisi, apps: isi });

    expect(hasil.ok).toBe(true);
    const berkas = JSON.parse(await readFile(jalur, "utf8")) as Record<string, Record<string, unknown>>;
    expect(berkas["app-baru"].staging).toEqual({ deploy_port: 8400, target: "vps-staging" });
    expect(berkas["app-baru"].production).toEqual({ deploy_port: 8401, target: "127.0.0.1:8401" });
  });
});
