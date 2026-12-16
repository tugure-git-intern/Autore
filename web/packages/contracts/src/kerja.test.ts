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
  it("menggabungkan penulis yang cuma beda huruf besar/kecil", () => {
    const hasil = susunKerja([
      run({ app: "kol", number: 67, author: "MAliffadlan <maliffadlan@gmail.com>", started_at: "2026-12-15T02:00:00.000Z" }),
      run({ app: "cek", number: 60, author: "maliffadlan <maliffadlan@gmail.com>", started_at: "2026-12-14T02:00:00.000Z" }),
    ]);

    expect(hasil.developers).toHaveLength(1);
    expect(hasil.developers[0].jumlah_build).toBe(2);
    // Ejaan dari run terbaru yang dipakai, bukan yang lama.
    expect(hasil.developers[0].penulis).toBe("MAliffadlan <maliffadlan@gmail.com>");
  });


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
    // Dua build dari commit yang sama tampil sebagai satu pekerjaan.
    expect(hasil.developers[0].pekerjaan.map((p) => p.nomor)).toEqual([86]);
    expect(hasil.developers[0].pekerjaan[0].jumlah_build).toBe(2);
    expect(hasil.total_build).toBe(3);
    expect(hasil.tanpa_penulis).toBe(0);
  });

  it("menggabungkan build dari commit yang sama jadi satu pekerjaan", () => {
    const hasil = susunKerja([
      run({ app: "cek", number: 86, commit_sha: "aaa", status: "failed", started_at: "2026-12-14T02:00:00.000Z" }),
      run({ app: "cek", number: 85, commit_sha: "aaa", started_at: "2026-12-14T01:00:00.000Z" }),
      run({ app: "cek", number: 84, commit_sha: "bbb", started_at: "2026-12-13T02:00:00.000Z" }),
    ], "2026-12-15T00:00:00.000Z");

    expect(hasil.developers[0].pekerjaan).toHaveLength(2);
    const [terbaru] = hasil.developers[0].pekerjaan;
    expect(terbaru.sha).toBe("aaa");
    expect(terbaru.jumlah_build).toBe(2);
    expect(terbaru.jumlah_gagal).toBe(1);
    // Build terbaru yang menentukan nomor, tautan, dan status.
    expect(terbaru.nomor).toBe(86);
    expect(terbaru.status).toBe("failed");
    expect(terbaru.ts).toBe("2026-12-14T02:00:00.000Z");
    expect(terbaru.kunci).toBe("cek\u0000aaa");
  });

  it("judul dan versi diambil dari build terbaru yang memilikinya", () => {
    const hasil = susunKerja([
      run({ app: "cek", number: 86, commit_sha: "aaa", started_at: "2026-12-14T02:00:00.000Z" }),
      run({
        app: "cek",
        number: 85,
        commit_sha: "aaa",
        commit_subject: "fix: betulkan gerbang versi",
        versi: "1.0.1",
        started_at: "2026-12-14T01:00:00.000Z",
      }),
    ], "2026-12-15T00:00:00.000Z");

    expect(hasil.developers[0].pekerjaan[0].judul).toBe("fix: betulkan gerbang versi");
    expect(hasil.developers[0].pekerjaan[0].versi).toBe("1.0.1");
  });

  it("dua commit bersubjek sama tidak digabung", () => {
    const hasil = susunKerja([
      run({ app: "cek", number: 86, commit_sha: "aaa", commit_subject: "chore: naikkan versi", started_at: "2026-12-14T02:00:00.000Z" }),
      run({ app: "cek", number: 85, commit_sha: "bbb", commit_subject: "chore: naikkan versi", started_at: "2026-12-13T02:00:00.000Z" }),
    ], "2026-12-15T00:00:00.000Z");

    expect(hasil.developers[0].pekerjaan.map((p) => p.sha)).toEqual(["aaa", "bbb"]);
  });

  it("build tanpa catatan commit tidak digabung jadi satu baris", () => {
    const hasil = susunKerja([
      run({ app: "cek", number: 86, commit_sha: "", started_at: "2026-12-14T02:00:00.000Z" }),
      run({ app: "cek", number: 85, commit_sha: "", started_at: "2026-12-14T01:00:00.000Z" }),
    ], "2026-12-15T00:00:00.000Z");

    const pekerjaan = hasil.developers[0].pekerjaan;
    expect(pekerjaan).toHaveLength(2);
    expect(new Set(pekerjaan.map((p) => p.kunci)).size).toBe(2);
  });

  it("commit yang sama di dua app tetap dua pekerjaan", () => {
    const hasil = susunKerja([
      run({ app: "cek", number: 10, commit_sha: "aaa", started_at: "2026-12-14T02:00:00.000Z" }),
      run({ app: "kol", number: 7, commit_sha: "aaa", started_at: "2026-12-14T02:00:00.000Z" }),
    ], "2026-12-15T00:00:00.000Z");

    expect(hasil.developers[0].pekerjaan.map((p) => p.app)).toEqual(["cek", "kol"]);
  });

  it("menempelkan daftar perubahan dari peta SHA", () => {
    const hasil = susunKerja(
      [run({ app: "cek", number: 86, commit_sha: "aaa", started_at: "2026-12-14T02:00:00.000Z" })],
      "2026-12-15T00:00:00.000Z",
      [],
      "ok",
      new Map([["aaa", [{ status: "diubah" as const, berkas: "VERSION", tambah: 1, hapus: 1 }]]]),
    );

    expect(hasil.developers[0].pekerjaan[0].perubahan).toEqual([
      { status: "diubah", berkas: "VERSION", tambah: 1, hapus: 1 },
    ]);
  });

  it("commit yang tidak ada di peta perubahan tetap tampil tanpa rincian", () => {
    const hasil = susunKerja(
      [run({ app: "cek", number: 86, commit_sha: "aaa", started_at: "2026-12-14T02:00:00.000Z" })],
      "2026-12-15T00:00:00.000Z",
      [],
      "ok",
      new Map([["lain", [{ status: "diubah" as const, berkas: "VERSION", tambah: 1, hapus: 1 }]]]),
    );

    expect(hasil.developers[0].pekerjaan[0].perubahan).toEqual([]);
  });

  it("build tanpa catatan rilis: judul kosong, bukan sabotase", () => {
    const hasil = susunKerja([run({ app: "cek", number: 1 })]);
    expect(hasil.developers[0].pekerjaan[0].judul).toBe("");
    expect(hasil.developers[0].pekerjaan[0].versi).toBe("");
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

  it("pull request dengan cabang lolos validator", () => {
    const pr = {
      app: "a",
      nomor: 7,
      judul: "Uji build cabang",
      penulis: "alif",
      url: "https://github.com/x/y/pull/7",
      dibuat_pada: "2026-12-15T20:00:00Z",
      draft: false,
      cabang: "uji/cabang-qa",
    };
    const sah = susunKerja([run({ app: "a", number: 1 })], undefined, [pr]);
    expect(validateKerjaPayload(sah).pull_requests).toHaveLength(1);
    const rusak = { ...sah, pull_requests: [{ ...pr, cabang: 3 }] };
    expect(() => validateKerjaPayload(rusak)).toThrow();
  });

  it("validator menolak pekerjaan dengan jenis perubahan asing", () => {
    const sah = susunKerja(
      [run({ app: "a", number: 1, commit_sha: "aaa" })],
      "2026-12-15T00:00:00.000Z",
      [],
      "ok",
      new Map([["aaa", [{ status: "diubah" as const, berkas: "VERSION", tambah: 1, hapus: 1 }]]]),
    );
    const rusak = {
      ...sah,
      developers: [
        {
          ...sah.developers[0],
          pekerjaan: [
            {
              ...sah.developers[0].pekerjaan[0],
              perubahan: [{ status: "diubah_diam_diam", berkas: "VERSION", tambah: 1, hapus: 1 }],
            },
          ],
        },
      ],
    };
    expect(() => validateKerjaPayload(rusak)).toThrow();
  });
});
