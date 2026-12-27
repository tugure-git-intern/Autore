import { describe, expect, it } from "vitest";
import {
  isDashboardStatus,
  isStaleReason,
  parseApiResponse,
  validateActive,
  validateDashboardStatus,
  validateRuns,
  validateSbomPayload,
} from "./index";

/** Snapshot `autore status --json` yang sah, dipakai sebagai titik tolak tiap tes. */
function snapshot(): Record<string, unknown> {
  return {
    system_status: "idle",
    infra: { jenkins: "active", nexus: "inactive" },
    stats: { total_apps: 3, running_containers: 1 },
    repository_health: { score_percent: 80, total_repos: 6, gold: 2, silver: 3, bronze: 1 },
    applications: [
      {
        id: "demo",
        name: "Demo",
        status: "passed",
        last_build: "2026-11-09T04:00:00Z",
        commit_sha: "abc1234",
        security_issues: 0,
        deployed: true,
        author: "Alif <alif@tugu-re.com>",
      },
    ],
    latest_pipeline: {
      status: "passed",
      failure_reason: "",
      stages: ["1", "2", "3"],
      security_summary: "9/9 gerbang lolos",
      commit_sha: "abc1234",
      author: "Alif",
      raw_log: ["line"],
      gates_passed: 9,
      gates_total: 9,
    },
  };
}

describe("kontrak status", () => {
  it("menerima snapshot lengkap", () => {
    const data = snapshot();
    expect(isDashboardStatus(data)).toBe(true);
    expect(validateDashboardStatus(data)).toBe(data);
  });

  it("menolak snapshot tanpa author pipeline", () => {
    const data = snapshot();
    delete (data.latest_pipeline as Record<string, unknown>).author;
    expect(isDashboardStatus(data)).toBe(false);
    expect(() => validateDashboardStatus(data)).toThrow();
  });

  it("menolak last_build null: CLI mengirim string kosong, bukan null", () => {
    const data = snapshot();
    (data.applications as Array<Record<string, unknown>>)[0].last_build = null;
    expect(isDashboardStatus(data)).toBe(false);
  });

  it("menolak status di luar daftar", () => {
    const data = snapshot();
    data.system_status = "selesai";
    expect(isDashboardStatus(data)).toBe(false);
  });

  it("menerima sonarqube opsional di infra dan menolak nilai rusak", () => {
    const kosong = snapshot();
    expect(isDashboardStatus(kosong)).toBe(true);

    const sah = snapshot();
    (sah.infra as Record<string, unknown>).sonarqube = "active";
    expect(isDashboardStatus(sah)).toBe(true);

    const rusak = snapshot();
    (rusak.infra as Record<string, unknown>).sonarqube = "menyala";
    expect(isDashboardStatus(rusak)).toBe(false);

    const agent = snapshot();
    (agent.infra as Record<string, unknown>).agent = "inactive";
    expect(isDashboardStatus(agent)).toBe(true);
  });

  it("menolak kunci asing di dalam aplikasi", () => {
    const data = snapshot();
    (data.applications as Array<Record<string, unknown>>)[0].extra = 1;
    expect(isDashboardStatus(data)).toBe(false);
  });

  it("menerima stage_times opsional dan menolak bentuknya yang rusak", () => {
    const sah = snapshot();
    (sah.latest_pipeline as Record<string, unknown>).stage_times = [
      { id: "1", at: "2026-11-09T04:00:00Z" },
    ];
    (sah.latest_pipeline as Record<string, unknown>).started_at = "2026-11-09T04:00:00Z";
    expect(isDashboardStatus(sah)).toBe(true);

    const rusak = snapshot();
    (rusak.latest_pipeline as Record<string, unknown>).stage_times = [{ id: 1 }];
    expect(isDashboardStatus(rusak)).toBe(false);
  });

  it("menerima peta penulis opsional dan menolak bentuknya yang rusak", () => {
    const kosong = snapshot();
    expect(isDashboardStatus(kosong)).toBe(true);

    const sah = snapshot();
    sah.penulis = [["abc1234", "Alif <alif@tugu-re.com>"]];
    expect(isDashboardStatus(sah)).toBe(true);

    const rusak = snapshot();
    rusak.penulis = [["abc1234", 7]];
    expect(isDashboardStatus(rusak)).toBe(false);
  });

  it("menerima versi aplikasi opsional dan menolak bentuknya yang rusak", () => {
    const kosong = snapshot();
    expect(isDashboardStatus(kosong)).toBe(true);

    const sah = snapshot();
    (sah.applications as Array<Record<string, unknown>>)[0].versi = "1.0.1";
    expect(isDashboardStatus(sah)).toBe(true);

    const kosongkan = snapshot();
    (kosongkan.applications as Array<Record<string, unknown>>)[0].versi = "";
    expect(isDashboardStatus(kosongkan)).toBe(true);

    const rusak = snapshot();
    (rusak.applications as Array<Record<string, unknown>>)[0].versi = 101;
    expect(isDashboardStatus(rusak)).toBe(false);
  });
});

describe("amplop API", () => {
  const amplop = (isian: Record<string, unknown>) => ({ data: snapshot(), stale: true, ...isian });

  it("meneruskan stale_reason yang sah dan membiarkannya opsional", () => {
    expect(parseApiResponse(amplop({ stale_reason: "command_failed" }), isDashboardStatus)).toEqual({
      data: snapshot(),
      stale: true,
      stale_reason: "command_failed",
    });
    expect(parseApiResponse(amplop({}), isDashboardStatus)).toEqual({
      data: snapshot(),
      stale: true,
    });
  });

  it("menolak stale_reason asing dan tipe yang salah", () => {
    expect(() => parseApiResponse(amplop({ stale_reason: "jenkins_mati" }), isDashboardStatus)).toThrow(
      "invalid api response",
    );
    expect(() => parseApiResponse(amplop({ stale_reason: 1 }), isDashboardStatus)).toThrow(
      "invalid api response",
    );
    expect(isStaleReason("invalid_payload")).toBe(true);
    expect(isStaleReason(undefined)).toBe(false);
  });

  it("tetap menolak kunci amplop di luar daftar", () => {
    expect(() => parseApiResponse(amplop({ extra: true }), isDashboardStatus)).toThrow(
      "invalid api response",
    );
  });
});

describe("kontrak runs", () => {
  const payload = () => ({
    generated_at: "2026-11-09T04:00:00Z",
    window_days: 7,
    runs: [
      {
        app: "demo",
        number: 12,
        status: "passed",
        duration_ms: 1000,
        started_at: "2026-11-09T04:00:00Z",
        commit_sha: "abc1234",
        author: "Alif",
        url: "http://jenkins/job/demo/12/",
      },
    ],
    daily: [{ date: "2026-11-09", passed: 1, failed: 0 }],
    totals: { passed: 1, failed: 0, running: 0, dilewati: 0 },
  });

  it("menerima payload sah", () => {
    expect(validateRuns(payload()).runs).toHaveLength(1);
  });

  it("menolak daily yang bukan larik", () => {
    expect(() => validateRuns({ ...payload(), daily: "x" })).toThrow();
  });

  it("menolak totals yang belum memisahkan build dilewati", () => {
    const lama = { ...payload(), totals: { passed: 1, failed: 0, running: 0 } };
    expect(() => validateRuns(lama)).toThrow();
  });
});

describe("kontrak active", () => {
  it("menolak number berbentuk string", () => {
    const payload = {
      generated_at: "2026-11-09T04:00:00Z",
      active: [
        {
          app: "demo",
          number: "12",
          status: "running",
          branch: "main",
          commit_sha: "abc1234",
          author: "Alif",
          started_at: "2026-11-09T04:00:00Z",
          url: "http://jenkins/job/demo/12/",
        },
      ],
      counts: { running: 1, queued: 0 },
    };
    expect(() => validateActive(payload)).toThrow();
  });
});

describe("kontrak sbom", () => {
  const payload = () => ({
    app: "demo",
    generated_at: "2026-11-09T04:00:00Z",
    source: "sbom/demo.json",
    total: 1,
    packages: [{ name: "zlib1g", version: "1:1.3", type: "os" }],
  });

  it("menerima payload sah", () => {
    expect(validateSbomPayload(payload()).total).toBe(1);
  });

  it("menolak packages bukan larik dan total yang tidak cocok", () => {
    expect(() => validateSbomPayload({ ...payload(), packages: {} })).toThrow();
    expect(() => validateSbomPayload({ ...payload(), total: 2 })).toThrow();
  });
});
describe("kontrak runs: bidang kerja turunan ledger", () => {
  const dasar = () => ({
    generated_at: "2026-11-09T04:00:00Z",
    window_days: 7,
    runs: [
      {
        app: "demo",
        number: 12,
        status: "passed",
        duration_ms: 1000,
        started_at: "2026-11-09T04:00:00Z",
        commit_sha: "abc1234",
        author: "Alif",
        url: "http://jenkins/job/demo/12/",
      },
    ],
    daily: [{ date: "2026-11-09", passed: 1, failed: 0 }],
    totals: { passed: 1, failed: 0, running: 0, dilewati: 0 },
  });

  it("payload CLI tanpa bidang kerja tetap sah", () => {
    expect(validateRuns(dasar()).runs).toHaveLength(1);
  });

  it("bidang kerja yang diisi diterima", () => {
    const isi = dasar();
    const run = { ...isi.runs[0], commit_subject: "fix: perbaiki klaim", versi: "1.0.1" };
    expect(validateRuns({ ...isi, runs: [run] }).runs[0].versi).toBe("1.0.1");
  });

  it("bidang kerja yang bukan teks ditolak, dan kunci asing tetap ditolak", () => {
    const isi = dasar();
    expect(() => validateRuns({ ...isi, runs: [{ ...isi.runs[0], versi: 1 }] })).toThrow();
    expect(() => validateRuns({ ...isi, runs: [{ ...isi.runs[0], asing: "x" }] })).toThrow();
  });
});
