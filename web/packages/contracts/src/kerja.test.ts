import { describe, expect, it } from "vitest";

import type { RunRecord } from "./runs";
import { susunKerja, TANPA_TANGGAL, validateKerjaPayload } from "./kerja";

function run(isi: Partial<RunRecord> & { app: string; number: number }): RunRecord {
  return {
    status: "passed",
    duration_ms: 1000,
    started_at: "2026-12-10T03:00:00.000Z",
    commit_sha: "abc1234",
    author: "Alif <alif@tugu-re.com>",
    url: "http://jenkins/job/x/1",
    ...isi,
  };
}

describe("susunKerja", () => {
  it("mengelompokkan build per penulis commit, terbaru dulu", () => {
    const hasil = susunKerja([
      run({ app: "cek-cek", number: 86, started_at: "2026-12-14T02:00:00.000Z" }),
      run({ app: "cek-cek", number: 85, started_at: "2026-12-13T02:00:00.000Z" }),
      run({
        app: "cek",
        number: 50,
        author: "Budi <budi@tugu-re.com>",
        started_at: "2026-12-12T02:00:00.000Z",
      }),
    ]);

    expect(hasil.developers.map((d) => d.penulis)).toEqual([
      "Alif <alif@tugu-re.com>",
      "Budi <budi@tugu-re.com>",
    ]);
    expect(hasil.developers[0].jumlah_build).toBe(2);
    expect(hasil.developers[0].jumlah_aplikasi).toBe(1);
    expect(hasil.developers[0].baris.map((b) => b.nomor)).toEqual([86, 85]);
    expect(hasil.total_build).toBe(3);
    expect(hasil.tanpa_penulis).toBe(0);
  });

  it("penulis kosong dihitung terpisah, bukan jadi kartu tanpa nama", () => {
    const hasil = susunKerja([
      run({ app: "a", number: 1, author: "" }),
      run({ app: "b", number: 2, author: "   " }),
      run({ app: "c", number: 3 }),
    ]);

    expect(hasil.tanpa_penulis).toBe(2);
    expect(hasil.developers).toHaveLength(1);
    expect(hasil.developers[0].penulis).toBe("Alif <alif@tugu-re.com>");
  });

  it("build tanpa catatan rilis: detail kosong, bukan sabotase", () => {
    const hasil = susunKerja([run({ app: "cek", number: 1 })]);
    expect(hasil.developers[0].baris[0].detail).toBe("");
    expect(hasil.developers[0].baris[0].versi).toBe("");
  });

  it("versi per aplikasi diambil dari build terbaru yang punya versi", () => {
    const hasil = susunKerja([
      run({
        app: "cek-cek",
        number: 86,
        started_at: "2026-12-14T02:00:00.000Z",
        versi: "1.0.1",
      }),
      run({
        app: "cek-cek",
        number: 85,
        started_at: "2026-12-13T02:00:00.000Z",
        versi: "1.0.0",
      }),
      // Build terbaru tanpa versi tidak boleh menghapus versi yang sudah diketahui.
      run({ app: "cek", number: 50, started_at: "2026-12-14T03:00:00.000Z", versi: "" }),
      run({
        app: "cek",
        number: 49,
        started_at: "2026-12-11T03:00:00.000Z",
        versi: "0.9.0",
      }),
    ]);

    expect(hasil.developers[0].versi).toEqual([
      { app: "cek", versi: "0.9.0" },
      { app: "cek-cek", versi: "1.0.1" },
    ]);
  });

  it("menghitung build gagal per developer", () => {
    const hasil = susunKerja([
      run({ app: "a", number: 1, status: "failed" }),
      run({ app: "a", number: 2, status: "passed" }),
    ]);
    expect(hasil.developers[0].jumlah_gagal).toBe(1);
  });

  it("rentang memakai tanggal nyata dari data; kosong jadi tanda strip", () => {
    const isi = susunKerja([
      run({ app: "a", number: 1, started_at: "2026-11-26T05:00:00.000Z" }),
      run({ app: "a", number: 2, started_at: "2026-12-14T05:00:00.000Z" }),
    ]);
    expect(isi.rentang).toEqual({
      dari: "2026-11-26T05:00:00.000Z",
      sampai: "2026-12-14T05:00:00.000Z",
    });

    const kosong = susunKerja([]);
    expect(kosong.rentang).toEqual({ dari: TANPA_TANGGAL, sampai: TANPA_TANGGAL });
    expect(kosong.total_build).toBe(0);
  });

  it("validator menolak bentuk asing dan menerima hasil sendiri", () => {
    const sah = susunKerja([run({ app: "a", number: 1, versi: "1.0.0", commit_subject: "fix: x" })]);
    expect(validateKerjaPayload(sah)).toEqual(sah);
    expect(() => validateKerjaPayload({ ...sah, tambahan: 1 })).toThrow();
    expect(() => validateKerjaPayload(null)).toThrow();
  });
});
