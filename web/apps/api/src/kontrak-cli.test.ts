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
  return execFileSync(BIN, args, {
    encoding: "utf8",
    timeout: 20_000,
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  });
}

/**
 * Sebagian perintah CLI butuh konfigurasi Jenkins milik user yang menjalankan
 * tes (`~/.config/autore/jenkins.conf`). Di agent Jenkins user `jenkins` tidak
 * punya berkas itu, sehingga build Autore sendiri selalu merah di tahap web
 * walau kontraknya sehat. Gate kedua ini menyatakan syaratnya secara jujur:
 * tanpa konfigurasi, tes yang bergantung Jenkins di-skip; di mesin yang punya
 * (workspace tugure), seluruh blok tetap jalan.
 */
function adaJenkins(): boolean {
  try {
    jalan(["active", "--json"]);
    return true;
  } catch {
    return false;
  }
}

const CLI_ADA = adaCli();
const JENKINS_ADA = CLI_ADA && adaJenkins();

describe.skipIf(!CLI_ADA)("output CLI sesuai kontrak", () => {
  it("status --json lolos validateDashboardStatus", () => {
    const data = validateDashboardStatus(JSON.parse(jalan(["status", "--json"])));
    expect(data.applications.length).toBeGreaterThan(0);
  });

  it.skipIf(!JENKINS_ADA)("active --json lolos validateActive", () => {
    const data = validateActive(JSON.parse(jalan(["active", "--json"])));
    expect(Array.isArray(data.active)).toBe(true);
  });

  it.skipIf(!JENKINS_ADA)("runs --json lolos validateRuns", () => {
    const data = validateRuns(JSON.parse(jalan(["runs", "--json", "--days", "7", "--limit", "5"])));
    expect(Array.isArray(data.runs)).toBe(true);
  });

  it("release status --json lolos parseReleaseEvents", () => {
    const payload = parseReleaseEvents(JSON.parse(jalan(["release", "status", "--json"])));
    expect(Array.isArray(payload.events)).toBe(true);
  });

  it.skipIf(!JENKINS_ADA)("sbom --app <app pertama> lolos validateSbomPayload", () => {
    const status = validateDashboardStatus(JSON.parse(jalan(["status", "--json"])));
    const app = status.applications[0]?.id;
    if (!app) return;
    const sbom = validateSbomPayload(JSON.parse(jalan(["sbom", "--app", app, "--json"])));
    expect(sbom.app).toBe(app);
  });

  it.skipIf(!JENKINS_ADA)("console build:<app pertama> lolos validateConsolePayload", () => {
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
