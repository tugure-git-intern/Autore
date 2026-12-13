import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseReleaseEvents,
  validateActive,
  validateConsolePayload,
  validateDashboardStatus,
  validateRuns,
  validateSbomPayload,
} from "@autore/contracts";

/**
 * Kesesuaian output CLI nyata dengan kontrak dashboard.
 *
 * Alasannya konkret: menambah satu field ke JSON `autore status` pernah membuat
 * kontrak menolak SELURUH payload (dashboard menyajikan data basi), dan field
 * `versi` di ledger membuat `parseReleaseEvents` menolak seluruh ledger (halaman
 * rilis kosong). Keduanya hanya ketahuan kalau keluaran CLI benar-benar
 * divalidasi, bukan lewat fixture.
 *
 * Di mesin tanpa CLI Autore (mis. laptop dev), seluruh blok ini di-skip; di
 * agent Jenkins — tempat CLI dan workspace ada — ia jalan tiap build.
 *
 * Ditempatkan di paket API, bukan paket kontrak: kontrak juga dipakai di browser
 * sehingga tsconfig-nya tanpa tipe Node, sedangkan tes ini memanggil proses anak.
 */
const BIN = process.env.AUTORE_BIN || "autore";
const WORKSPACE = process.env.AUTORE_WORKSPACE || join(process.env.HOME ?? "", "autore-workspace");

function adaCli(): boolean {
  try {
    execFileSync(BIN, ["--version"], { stdio: "ignore", timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

function jalan(args: string[]): string {
  return execFileSync(BIN, args, { encoding: "utf8", timeout: 20_000, env: process.env });
}

const CLI_ADA = adaCli();

describe.skipIf(!CLI_ADA)("output CLI sesuai kontrak", () => {
  it("status --json lolos validateDashboardStatus", () => {
    const data = validateDashboardStatus(JSON.parse(jalan(["status", "--json"])));
    expect(data.applications.length).toBeGreaterThan(0);
  });

  it("active --json lolos validateActive", () => {
    const data = validateActive(JSON.parse(jalan(["active", "--json"])));
    expect(Array.isArray(data.active)).toBe(true);
  });

  it("runs --json lolos validateRuns", () => {
    const data = validateRuns(JSON.parse(jalan(["runs", "--json", "--days", "7", "--limit", "5"])));
    expect(Array.isArray(data.runs)).toBe(true);
  });

  it("release status --json lolos parseReleaseEvents", () => {
    const payload = parseReleaseEvents(JSON.parse(jalan(["release", "status", "--json"])));
    expect(Array.isArray(payload.events)).toBe(true);
  });

  it("sbom --app <app pertama> lolos validateSbomPayload", () => {
    const status = validateDashboardStatus(JSON.parse(jalan(["status", "--json"])));
    const app = status.applications[0]?.id;
    if (!app) return;
    const sbom = validateSbomPayload(JSON.parse(jalan(["sbom", "--app", app, "--json"])));
    expect(sbom.app).toBe(app);
  });

  it("console build:<app pertama> lolos validateConsolePayload", () => {
    const status = validateDashboardStatus(JSON.parse(jalan(["status", "--json"])));
    const app = status.applications[0]?.id;
    if (!app) return;
    const konsol = validateConsolePayload(
      JSON.parse(jalan(["console", `build:${app}`, "--json", "--lines", "5"])),
    );
    expect(Array.isArray(konsol.baris)).toBe(true);
  });

  it("workspace punya environments.json (dipakai API untuk target promosi)", () => {
    expect(existsSync(join(WORKSPACE, "environments.json"))).toBe(true);
  });
});
