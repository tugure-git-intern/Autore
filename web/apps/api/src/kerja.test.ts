import { describe, expect, it } from "vitest";

import type { ReleaseEvent, RunRecord } from "@autore/contracts";

import { KERJA_RUNS_ARGS } from "./runs";
import { type BacaPerubahan, getKerja, lupakanCacheKerja, shaPerApp } from "./kerja";

const RUNS = JSON.stringify({
  generated_at: "2026-12-14T10:00:00Z",
  window_days: 36500,
  runs: [
    {
      app: "cek-cek",
      number: 86,
      status: "passed",
      author: "Alif <alif@tugu-re.com>",
      commit_sha: "829d4e01fbd60268c45edccdb77a5ba5e40cb0f2",
      started_at: "2026-12-14T02:00:00Z",
      duration_ms: 90_000,
      url: "http://jenkins/job/cek-cek/86/",
    },
    {
      app: "cek",
      number: 50,
      status: "failed",
      author: "",
      commit_sha: "948bc5fd89671fea3097193c7d9863783d490506",
      started_at: "2026-12-12T02:00:00Z",
      duration_ms: 60_000,
      url: "http://jenkins/job/cek/50/",
    },
  ],
  daily: [],
  totals: { passed: 1, failed: 1, running: 0, dilewati: 0 },
});

const EVENTS: readonly ReleaseEvent[] = [
  {
    id: "cek-cek-86-deploy_result",
    ts: "2026-12-14T02:05:00Z",
    kind: "deploy_result",
    app: "cek-cek",
    environment: "staging",
    request_id: "r1",
    commit: "829d4e01fbd60268c45edccdb77a5ba5e40cb0f2",
    build_number: 86,
    outcome: "success",
    commit_subject: "chore: naikkan versi aplikasi ke 1.0.1",
    versi: "1.0.1",
  },
];

/** PR dan daftar perubahan bukan bahan uji di sini: keduanya pelengkap rekap. */
const tanpaPr = async () => ({ data: [], status: "ok" as const });
const tanpaPerubahan: BacaPerubahan = async () => new Map();

function run(isi: Partial<RunRecord> & { app: string; number: number }): RunRecord {
  return {
    status: "passed",
    duration_ms: 1000,
    started_at: "2026-12-14T02:00:00Z",
    commit_sha: "abc1234",
    author: "Alif <alif@tugu-re.com>",
    url: "http://jenkins/job/x/1",
    ...isi,
  };
}

describe("getKerja", () => {
  it("memakai argumen jendela lebar, bukan 7 hari", () => {
    expect([...KERJA_RUNS_ARGS]).toEqual(["runs", "--json", "--days", "36500", "--limit", "5000"]);
  });

  it("menggabungkan kerja dari ledger lalu mengelompokkan per penulis", async () => {
    lupakanCacheKerja();
    const dipanggil: string[][] = [];
    const hasil = await getKerja(
      async (argv) => {
        dipanggil.push([...argv]);
        return RUNS;
      },
      async () => EVENTS,
      () => Date.parse("2026-12-14T11:00:00Z"),
      tanpaPr,
      tanpaPerubahan,
    );

    expect(dipanggil).toEqual([[...KERJA_RUNS_ARGS]]);
    expect(hasil.stale).toBe(false);
    expect(hasil.data.total_build).toBe(2);
    expect(hasil.data.tanpa_penulis).toBe(1);
    expect(hasil.data.developers).toHaveLength(1);
    const alif = hasil.data.developers[0];
    expect(alif.penulis).toBe("Alif <alif@tugu-re.com>");
    expect(alif.pekerjaan[0].judul).toBe("chore: naikkan versi aplikasi ke 1.0.1");
    expect(alif.pekerjaan[0].versi).toBe("1.0.1");
  });

  it("ledger gagal dibaca: penulis tetap tampil, kerja kosong", async () => {
    lupakanCacheKerja();
    const hasil = await getKerja(
      async () => RUNS,
      async () => {
        throw new Error("ledger rusak");
      },
      () => Date.parse("2026-12-14T11:00:00Z"),
      tanpaPr,
      tanpaPerubahan,
    );

    expect(hasil.stale).toBe(false);
    expect(hasil.data.developers).toHaveLength(1);
    expect(hasil.data.developers[0].pekerjaan[0].judul).toBe("");
  });

  it("menempelkan daftar perubahan berkas ke tiap pekerjaan", async () => {
    lupakanCacheKerja();
    const hasil = await getKerja(
      async () => RUNS,
      async () => EVENTS,
      () => Date.parse("2026-12-14T11:00:00Z"),
      tanpaPr,
      async (peta) => {
        expect(peta.get("cek-cek")).toEqual(["829d4e01fbd60268c45edccdb77a5ba5e40cb0f2"]);
        return new Map([
          [
            "829d4e01fbd60268c45edccdb77a5ba5e40cb0f2",
            [{ status: "diubah" as const, berkas: "VERSION", tambah: 1, hapus: 1 }],
          ],
        ]);
      },
    );

    expect(hasil.data.developers[0].pekerjaan[0].perubahan).toEqual([
      { status: "diubah", berkas: "VERSION", tambah: 1, hapus: 1 },
    ]);
  });

  it("pembaca daftar perubahan gagal tidak menjatuhkan rekap", async () => {
    lupakanCacheKerja();
    const hasil = await getKerja(
      async () => RUNS,
      async () => EVENTS,
      () => Date.parse("2026-12-14T11:00:00Z"),
      tanpaPr,
      async () => {
        throw new Error("git tidak ada");
      },
    );

    expect(hasil.stale).toBe(false);
    expect(hasil.data.total_build).toBe(2);
    expect(hasil.data.developers[0].pekerjaan[0].perubahan).toEqual([]);
  });

  it("build tanpa catatan commit tidak ditanyakan ke salinan repo", async () => {
    lupakanCacheKerja();
    const dipanggil: ReadonlyMap<string, readonly string[]>[] = [];
    await getKerja(
      async () => RUNS,
      async () => EVENTS,
      () => Date.parse("2026-12-14T11:00:00Z"),
      tanpaPr,
      async (peta) => {
        dipanggil.push(peta);
        return new Map();
      },
    );

    expect(dipanggil).toHaveLength(1);
    expect([...dipanggil[0].keys()].sort()).toEqual(["cek", "cek-cek"]);
    expect(dipanggil[0].get("cek")).toHaveLength(1);
  });

  it("CLI gagal setelah data baik → data terakhir ditandai stale", async () => {
    lupakanCacheKerja();
    const jam = () => Date.parse("2026-12-14T11:00:00Z");
    await getKerja(async () => RUNS, async () => EVENTS, jam, tanpaPr, tanpaPerubahan);

    const gagal = await getKerja(
      async () => {
        throw new Error("jenkins diam");
      },
      async () => EVENTS,
      () => Date.parse("2026-12-14T12:30:00Z"),
      tanpaPr,
      tanpaPerubahan,
    );

    expect(gagal.stale).toBe(true);
    expect(gagal.data.total_build).toBe(2);
  });

  it("CLI gagal tanpa data sebelumnya → payload kosong, bukan error", async () => {
    lupakanCacheKerja();
    const hasil = await getKerja(
      async () => {
        throw new Error("autore tidak ada");
      },
      async () => [],
      () => Date.parse("2026-12-14T11:00:00Z"),
      tanpaPr,
      tanpaPerubahan,
    );

    expect(hasil.stale).toBe(true);
    expect(hasil.data.total_build).toBe(0);
    expect(hasil.data.developers).toEqual([]);
  });

  it("cache 60 detik: panggilan kedua tidak menembak CLI lagi", async () => {
    lupakanCacheKerja();
    let jumlah = 0;
    const jalankan = async () => {
      jumlah += 1;
      return RUNS;
    };
    const jam = () => Date.parse("2026-12-14T11:00:00Z");

    await getKerja(jalankan, async () => EVENTS, jam, tanpaPr, tanpaPerubahan);
    await getKerja(jalankan, async () => EVENTS, jam, tanpaPr, tanpaPerubahan);
    expect(jumlah).toBe(1);

    await getKerja(
      jalankan,
      async () => EVENTS,
      () => Date.parse("2026-12-14T11:01:01Z"),
      tanpaPr,
      tanpaPerubahan,
    );
    expect(jumlah).toBe(2);
  });
});

describe("shaPerApp", () => {
  it("mengumpulkan sha unik per app, terbaru dulu, sha kosong dilewati", () => {
    const peta = shaPerApp([
      run({ app: "cek", number: 86, commit_sha: "aaa", started_at: "2026-12-14T02:00:00Z" }),
      run({ app: "cek", number: 85, commit_sha: "aaa", started_at: "2026-12-14T01:00:00Z" }),
      run({ app: "cek", number: 84, commit_sha: "bbb", started_at: "2026-12-14T00:00:00Z" }),
      run({ app: "kol", number: 1, commit_sha: "", started_at: "2026-12-13T00:00:00Z" }),
    ]);

    expect([...peta.entries()]).toEqual([["cek", ["aaa", "bbb"]]]);
  });
});
