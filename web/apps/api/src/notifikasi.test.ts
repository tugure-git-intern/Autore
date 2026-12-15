import { describe, expect, it } from "vitest";

import {
  BATAS_AUDIT_NOTIFIKASI,
  getNotifikasi,
  lupakanCacheNotifikasi,
  NOTIFIKASI_RELEASE_ARGS,
  NOTIFIKASI_RUNS_ARGS,
  notifikasiKosong,
} from "./notifikasi";

const RUNS = JSON.stringify({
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
  ],
  daily: [],
  totals: { passed: 1, failed: 0, running: 0, dilewati: 0 },
});

const RELEASE = JSON.stringify({
  version: 1,
  events: [
    {
      id: "cek-cek-76-deploy_result",
      ts: "2026-12-13T10:18:41Z",
      kind: "deploy_result",
      app: "cek-cek",
      environment: "staging",
      versi: "1.0.1",
      request_id: "req-1",
      commit: "c1d19ff0381a3961e31bc10c8620438c93b5db76",
      build_number: 76,
      commit_subject: "chore: naikkan versi",
      outcome: "success",
      health: "ok",
      digest: `sha256:${"a".repeat(64)}`,
      deployment_id: "dep-cek-cek",
      active_before: null,
      active_after: { deployment_id: "dep-cek-cek", digest: `sha256:${"a".repeat(64)}` },
    },
  ],
});

const audit = async () => [
  { ts: "2026-12-13T09:00:00Z", login: "maliffadlan", email: "", action: "scan", target: "cek-cek", exit: 0, lingkungan: "", versi: "", penyetuju: "" },
];

describe("getNotifikasi", () => {
  it("memakai argumen CLI tetap dan menggabungkan tiga sumber", async () => {
    lupakanCacheNotifikasi();
    const dipanggil: string[][] = [];
    const hasil = await getNotifikasi(
      async (argv) => {
        dipanggil.push([...argv]);
        return JSON.stringify(argv) === JSON.stringify(NOTIFIKASI_RUNS_ARGS) ? RUNS : RELEASE;
      },
      audit,
      () => Date.parse("2026-12-13T11:00:00Z"),
    );

    expect(dipanggil).toEqual([[...NOTIFIKASI_RUNS_ARGS], [...NOTIFIKASI_RELEASE_ARGS]]);
    expect(hasil.stale).toBe(false);
    expect(hasil.data.items).toHaveLength(3);
    expect(hasil.data.items[0]?.ts).toBe("2026-12-13T10:18:41Z");
    expect(hasil.data.ringkas.hari_ini).toBe(3);
  });

  it("membaca audit sampai batas yang sama dengan yang dipakai feed", async () => {
    lupakanCacheNotifikasi();
    let batas = 0;
    await getNotifikasi(
      async (argv) => (JSON.stringify(argv) === JSON.stringify(NOTIFIKASI_RUNS_ARGS) ? RUNS : RELEASE),
      async () => {
        batas = BATAS_AUDIT_NOTIFIKASI;
        return [];
      },
      () => Date.parse("2026-12-13T11:00:00Z"),
    );

    expect(batas).toBe(BATAS_AUDIT_NOTIFIKASI);
  });

  it("CLI gagal setelah data baik → data terakhir ditandai stale", async () => {
    lupakanCacheNotifikasi();
    const jam = () => Date.parse("2026-12-13T11:00:00Z");
    await getNotifikasi(
      async (argv) => (JSON.stringify(argv) === JSON.stringify(NOTIFIKASI_RUNS_ARGS) ? RUNS : RELEASE),
      audit,
      jam,
    );

    const gagal = await getNotifikasi(
      async () => {
        throw new Error("jenkins diam");
      },
      audit,
      () => Date.parse("2026-12-13T12:00:00Z"),
    );

    expect(gagal.stale).toBe(true);
    expect(gagal.data.items).toHaveLength(3);
  });

  it("CLI gagal tanpa data sebelumnya → feed kosong, bukan error", async () => {
    lupakanCacheNotifikasi();
    const hasil = await getNotifikasi(
      async () => {
        throw new Error("autore tidak ada");
      },
      async () => [],
      () => Date.parse("2026-12-13T11:00:00Z"),
    );

    expect(hasil.stale).toBe(true);
    expect(hasil.data).toEqual(notifikasiKosong(Date.parse("2026-12-13T11:00:00Z")));
  });

  it("cache 30 detik: panggilan kedua tidak menembak CLI lagi", async () => {
    lupakanCacheNotifikasi();
    let jumlah = 0;
    const jalankan = async (argv: readonly string[]) => {
      jumlah += 1;
      return JSON.stringify(argv) === JSON.stringify(NOTIFIKASI_RUNS_ARGS) ? RUNS : RELEASE;
    };
    const jam = () => Date.parse("2026-12-13T11:00:00Z");

    await getNotifikasi(jalankan, audit, jam);
    await getNotifikasi(jalankan, audit, jam);

    expect(jumlah).toBe(2);
  });
});

describe("feed build ikut membawa kerja dari ledger", () => {
  it("subjek commit menempel pada item build, bukan hanya sha", async () => {
    lupakanCacheNotifikasi();
    const hasil = await getNotifikasi(
      async (argv) =>
        JSON.stringify(argv) === JSON.stringify(NOTIFIKASI_RUNS_ARGS) ? RUNS : RELEASE,
      audit,
      () => Date.parse("2026-12-13T11:00:00Z"),
    );

    const build = hasil.data.items.find((i) => i.jenis === "build")!;
    // Build #76 ada di ledger sebagai deploy sukses dengan subjek ini.
    expect(build.detail).toBe("chore: naikkan versi");
    expect(build.versi).toBe("1.0.1");
  });
});
