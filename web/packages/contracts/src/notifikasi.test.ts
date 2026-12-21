import { describe, expect, it } from "vitest";

import {
  BATAS_NOTIFIKASI,
  isNotifikasiItem,
  susunNotifikasi,
  validateNotifikasiPayload,
  type NotifikasiItem,
} from "./notifikasi";
import type { ReleaseEvent } from "./release-events";
import type { RunsPayload } from "./runs";

const RUNS: RunsPayload = {
  generated_at: "2026-12-13T10:00:00Z",
  window_days: 7,
  runs: [
    {
      app: "cek-cek",
      number: 76,
      status: "passed",
      author: "MAliffadlan <maliffadlan@gmail.com>",
      commit_sha: "c1d19ff0381a3961e31bc10c8620438c93b5db76",
      started_at: "2026-12-13T10:18:00Z",
      duration_ms: 90_000,
      url: "http://jenkins/job/cek-cek/76/",
    },
    {
      app: "cek",
      number: 38,
      status: "failed",
      author: "MAliffadlan <maliffadlan@gmail.com>",
      commit_sha: "948bc5fd89671fea3097193c7d9863783d490506",
      started_at: "2026-12-13T10:05:00Z",
      duration_ms: 30_000,
      url: "http://jenkins/job/cek/38/",
    },
  ],
  daily: [],
  totals: { passed: 1, failed: 1, running: 0, dilewati: 0 },
};

const ev = (
  ubah: Partial<ReleaseEvent> & Pick<ReleaseEvent, "id" | "ts" | "kind" | "app">,
): ReleaseEvent => ({
  environment: "staging",
  request_id: "req-1",
  commit: "c1d19ff0381a3961e31bc10c8620438c93b5db76",
  build_number: 76,
  ...ubah,
});

const DIGEST = `sha256:${"a".repeat(64)}`;

const deploy = (
  versi: string,
  ts: string,
  environment: ReleaseEvent["environment"] = "staging",
): ReleaseEvent =>
  ev({
    id: `cek-cek-${ts}-deploy_result`,
    ts,
    kind: "deploy_result",
    app: "cek-cek",
    environment,
    versi,
    commit_subject: "chore: naikkan versi",
    outcome: "success",
    digest: DIGEST,
    health: "ok",
    deployment_id: "dep-cek-cek",
    active_before: null,
    active_after: { deployment_id: "dep-cek-cek", digest: DIGEST },
  });

describe("susunNotifikasi", () => {
  const sekarang = "2026-12-13T11:00:00Z";

  it("menggabungkan tiga sumber jadi satu feed terbaru-duluan", () => {
    const payload = susunNotifikasi({
      runs: RUNS,
      events: [deploy("1.0.1", "2026-12-13T10:18:41Z")],
      audit: [
        {
          ts: "2026-12-13T09:00:00Z",
          login: "maliffadlan",
          action: "scan",
          target: "cek-cek",
          exit: 0,
        },
      ],
      sekarang,
    });

    expect(payload.items.map((i) => i.ts)).toEqual([
      "2026-12-13T10:18:41Z",
      "2026-12-13T10:18:00Z",
      "2026-12-13T10:05:00Z",
      "2026-12-13T09:00:00Z",
    ]);
    expect(validateNotifikasiPayload(payload)).toBe(payload);
  });

  it("mendeteksi versi naik dari deploy sebelumnya dan menyebut versi lama", () => {
    const payload = susunNotifikasi({
      runs: { ...RUNS, runs: [] },
      events: [deploy("1.0.0", "2026-12-12T10:00:00Z"), deploy("1.0.1", "2026-12-13T10:18:41Z")],
      audit: [],
      sekarang,
    });

    const naik = payload.items.find((i) => i.ts === "2026-12-13T10:18:41Z") as NotifikasiItem;
    expect(naik.jenis).toBe("versi");
    expect(naik.versi).toBe("1.0.1");
    expect(naik.versi_sebelum).toBe("1.0.0");
    expect(naik.judul).toContain("1.0.0 → 1.0.1");
    expect(payload.ringkas.versi_naik).toBe(1);

    // Deploy pertama tidak punya pembanding: bukan kenaikan versi.
    const pertama = payload.items.find((i) => i.ts === "2026-12-12T10:00:00Z") as NotifikasiItem;
    expect(pertama.versi_sebelum).toBe("");
  });

  it("deploy production jadi jenis promosi, deploy staging jadi jenis versi", () => {
    const payload = susunNotifikasi({
      runs: { ...RUNS, runs: [] },
      events: [deploy("2.0.0", "2026-12-13T10:30:00Z", "production"), deploy("1.0.1", "2026-12-13T10:20:00Z")],
      audit: [],
      sekarang,
    });

    const promosi = payload.items.find((i) => i.ts === "2026-12-13T10:30:00Z") as NotifikasiItem;
    expect(promosi.jenis).toBe("promosi");
    expect(promosi.judul).toContain("production");
  });

  it("keputusan approval memakai actor sebagai pelaku dan alasan sebagai detail", () => {
    const payload = susunNotifikasi({
      runs: { ...RUNS, runs: [] },
      events: [
        ev({
          id: "cek-cek-1-rejected",
          ts: "2026-12-13T10:40:00Z",
          kind: "rejected",
          app: "cek-cek",
          actor: "ryusicode",
          error: "testing tolak",
        }),
      ],
      audit: [],
      sekarang,
    });

    const item = payload.items[0] as NotifikasiItem;
    expect(item.pelaku).toBe("ryusicode");
    expect(item.hasil).toBe("gagal");
    expect(item.judul).toContain("testing tolak");
  });

  it("baris audit tanpa kode keluar tidak diklaim sukses, dan aksi sistem tanpa app", () => {
    const payload = susunNotifikasi({
      runs: { ...RUNS, runs: [] },
      events: [],
      audit: [
        { ts: "2026-12-13T10:45:00Z", login: "alif", action: "settings-users", target: "users:5", exit: null },
        { ts: "2026-12-13T10:44:00Z", login: "alif", action: "deploy", target: "cek-cek", exit: 1 },
      ],
      sekarang,
    });

    const pengguna = payload.items.find((i) => i.judul.includes("pengguna")) as NotifikasiItem;
    expect(pengguna.hasil).toBe("");
    expect(pengguna.app).toBe("");
    const gagal = payload.items.find((i) => i.judul.startsWith("Deploy")) as NotifikasiItem;
    expect(gagal.hasil).toBe("gagal");
    expect(gagal.app).toBe("cek-cek");
  });

  it("build mencatat versi sebelumnya saat versi aplikasi naik", () => {
    const payload = susunNotifikasi({
      runs: {
        ...RUNS,
        runs: [
          { ...RUNS.runs[0]!, number: 75, started_at: "2026-12-13T09:00:00Z", versi: "1.0.0" },
          { ...RUNS.runs[0]!, number: 76, started_at: "2026-12-13T10:18:00Z", versi: "1.0.1" },
        ],
      },
      events: [],
      audit: [],
      sekarang,
    });

    const build = payload.items.find((i) => i.id === "run:cek-cek:76")!;
    expect(build.versi).toBe("1.0.1");
    expect(build.versi_sebelum).toBe("1.0.0");
  });

  it("build dengan versi sama tidak mengklaim versi naik", () => {
    const payload = susunNotifikasi({
      runs: {
        ...RUNS,
        runs: [
          { ...RUNS.runs[0]!, number: 75, started_at: "2026-12-13T09:00:00Z", versi: "1.0.0" },
          { ...RUNS.runs[0]!, number: 76, started_at: "2026-12-13T10:18:00Z", versi: "1.0.0" },
        ],
      },
      events: [],
      audit: [],
      sekarang,
    });

    const build = payload.items.find((i) => i.id === "run:cek-cek:76")!;
    expect(build.versi).toBe("1.0.0");
    expect(build.versi_sebelum).toBe("");
  });

  it("ringkasan versi_naik tidak menggandakan build dan deploy", () => {
    const payload = susunNotifikasi({
      runs: {
        ...RUNS,
        runs: [
          { ...RUNS.runs[0]!, number: 75, started_at: "2026-12-12T10:00:00Z", versi: "1.0.0" },
          { ...RUNS.runs[0]!, number: 76, started_at: "2026-12-13T10:18:00Z", versi: "1.0.1" },
        ],
      },
      events: [deploy("1.0.0", "2026-12-12T10:00:00Z"), deploy("1.0.1", "2026-12-13T10:18:41Z")],
      audit: [],
      sekarang,
    });

    expect(payload.ringkas.versi_naik).toBe(1);
  });

  it("event deploy memakai actor sebagai pelaku", () => {
    const payload = susunNotifikasi({
      runs: { ...RUNS, runs: [] },
      events: [{ ...deploy("1.0.1", "2026-12-13T10:18:41Z"), actor: "Alif <alif@example.com>" }],
      audit: [],
      sekarang,
    });

    const item = payload.items.find((i) => i.versi === "1.0.1")!;
    expect(item.pelaku).toBe("Alif <alif@example.com>");
  });

  it("ringkasan hanya menghitung kejadian hari ini", () => {
    const payload = susunNotifikasi({
      runs: RUNS,
      events: [deploy("1.0.1", "2026-12-11T10:18:41Z")],
      audit: [],
      sekarang,
    });

    expect(payload.ringkas.hari_ini).toBe(2);
    expect(payload.ringkas.gagal).toBe(1);
    expect(payload.ringkas.versi_naik).toBe(0);
  });

  it("build gagal yang sama dari Jenkins dan event rilis hanya muncul sekali", () => {
    const payload = susunNotifikasi({
      runs: RUNS,
      events: [
        ev({
          id: "cek-38-build_failed",
          ts: "2026-12-13T10:06:00Z",
          kind: "build_failed",
          app: "cek",
          build_number: 38,
          error: "10. Deploy by Verified Digest",
        }),
      ],
      audit: [],
      sekarang,
    });

    const gagal = payload.items.filter((i) => i.judul === "Build #38 gagal");
    expect(gagal).toHaveLength(1);
    expect(gagal[0]!.id).toBe("run:cek:38");
    expect(payload.ringkas.gagal).toBe(1);
  });

  it("event build_failed tetap masuk bila tidak ada run Jenkins pasangannya", () => {
    const payload = susunNotifikasi({
      runs: { ...RUNS, runs: [] },
      events: [
        ev({
          id: "cek-39-build_failed",
          ts: "2026-12-13T10:06:00Z",
          kind: "build_failed",
          app: "cek",
          build_number: 39,
          error: "Tes unit gagal",
        }),
      ],
      audit: [],
      sekarang,
    });

    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]!.id).toBe("event:cek-39-build_failed");
    expect(payload.items[0]!.judul).toBe("Build #39 gagal");
  });

  it("memotong feed pada batas kejadian terbaru", () => {
    const audit = Array.from({ length: BATAS_NOTIFIKASI + 25 }, (_, i) => ({
      ts: `2026-12-13T10:${String(i % 60).padStart(2, "0")}:00Z`,
      login: "alif",
      action: "scan",
      target: `app-${i}`,
      exit: 0,
    }));
    const payload = susunNotifikasi({ runs: { ...RUNS, runs: [] }, events: [], audit, sekarang });

    expect(payload.items).toHaveLength(BATAS_NOTIFIKASI);
  });
});

describe("validateNotifikasiPayload", () => {
  const sah = () =>
    susunNotifikasi({ runs: RUNS, events: [], audit: [], sekarang: "2026-12-13T11:00:00Z" });

  it("menerima cap waktu baca yang diisi sesi", () => {
    expect(
      validateNotifikasiPayload({ ...sah(), terakhir_dibaca: "2026-12-13T10:20:00Z" }),
    ).toBeTruthy();
  });

  it("menolak cap waktu baca yang bukan string", () => {
    expect(() => validateNotifikasiPayload({ ...sah(), terakhir_dibaca: 42 })).toThrow();
  });

  it("menerima payload feed dan menolak jenis yang tidak dikenal", () => {
    expect(validateNotifikasiPayload(sah())).toBeTruthy();
    const rusak = sah();
    (rusak.items[0] as unknown as Record<string, unknown>).jenis = "gosip";
    expect(() => validateNotifikasiPayload(rusak)).toThrow(/invalid Autore notifikasi payload/);
  });

  it("menolak kunci tak dikenal supaya field baru tidak lolos tanpa kontrak", () => {
    const rusak = sah();
    (rusak.items[0] as unknown as Record<string, unknown>).versi_baru = "1.0.2";
    expect(() => validateNotifikasiPayload(rusak)).toThrow();
  });

  it("setiap item punya bentuk lengkap", () => {
    const payload = sah();
    expect(payload.items.every(isNotifikasiItem)).toBe(true);
  });
});

describe("item build memakai kerja dari ledger", () => {
  const sekarang = "2026-12-13T11:00:00Z";

  it("subjek commit dipakai sebagai detail, dan versi ikut terisi", () => {
    const payload = susunNotifikasi({
      runs: {
        ...RUNS,
        runs: [
          {
            ...RUNS.runs[0]!,
            commit_subject: "fix: perbaiki klaim ganda",
            versi: "1.0.2",
          },
        ],
      },
      events: [],
      audit: [],
      sekarang,
    });

    const item = payload.items.find((i) => i.jenis === "build")!;
    expect(item.judul).toBe("Build #76 lulus");
    expect(item.detail).toBe("fix: perbaiki klaim ganda");
    expect(item.versi).toBe("1.0.2");
  });

  it("build tanpa catatan rilis tetap memakai sha pendek, bukan judul kosong", () => {
    const payload = susunNotifikasi({
      runs: { ...RUNS, runs: [RUNS.runs[1]!] },
      events: [],
      audit: [],
      sekarang,
    });

    const item = payload.items.find((i) => i.jenis === "build")!;
    expect(item.detail).toBe("948bc5f");
    expect(item.versi).toBe("");
  });
});
