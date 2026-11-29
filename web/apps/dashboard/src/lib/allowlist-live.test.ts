// @vitest-environment node
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowlistSekarang } from "./allowlist-live";

/**
 * Kontrak yang dijaga: allowlist dibaca dari BERKAS tiap panggilan. Kalau modul
 * kembali meng-`import` JSON, nilainya membeku saat build dan user yang baru
 * ditambahkan admin tetap ditolak sampai dashboard di-build ulang.
 */
describe("allowlistSekarang", () => {
  const envAsli = process.env.AUTORE_ALLOWED_USERS;
  const jalurAsli = process.env.AUTORE_ALLOWLIST_FILE;
  let berkas: string;

  beforeEach(() => {
    delete process.env.AUTORE_ALLOWED_USERS;
    berkas = join(mkdtempSync(join(tmpdir(), "autore-allowlist-")), "allowed-users.json");
    process.env.AUTORE_ALLOWLIST_FILE = berkas;
  });

  afterEach(() => {
    if (envAsli === undefined) delete process.env.AUTORE_ALLOWED_USERS;
    else process.env.AUTORE_ALLOWED_USERS = envAsli;
    if (jalurAsli === undefined) delete process.env.AUTORE_ALLOWLIST_FILE;
    else process.env.AUTORE_ALLOWLIST_FILE = jalurAsli;
  });

  it("melihat user yang ditambahkan setelah modul dimuat", () => {
    writeFileSync(berkas, JSON.stringify({ alif: "admin" }));
    expect(allowlistSekarang().has("teman-baru")).toBe(false);

    writeFileSync(berkas, JSON.stringify({ alif: "admin", "teman-baru": "dev" }));
    expect(allowlistSekarang().get("teman-baru")).toBe("dev");
  });

  it("mencabut akses pada panggilan berikutnya", () => {
    writeFileSync(berkas, JSON.stringify({ alif: "admin" }));
    writeFileSync(berkas, JSON.stringify({}));
    expect(allowlistSekarang().size).toBe(0);
  });

  it("berkas hilang atau JSON rusak = tolak semua", () => {
    expect(allowlistSekarang().size).toBe(0);
    writeFileSync(berkas, "{rusak");
    expect(allowlistSekarang().size).toBe(0);
  });

  it("AUTORE_ALLOWED_USERS tetap menimpa berkas", () => {
    writeFileSync(berkas, JSON.stringify({ alif: "admin" }));
    process.env.AUTORE_ALLOWED_USERS = "operator:admin";
    const peta = allowlistSekarang();
    expect([...peta.keys()]).toEqual(["operator"]);
  });
});
