import { describe, expect, it } from "vitest";

import { validateCabang } from "./cabang";

const build = (ubah: Record<string, unknown> = {}) => ({
  nama: "uji/cabang-qa",
  build: 2,
  status: "passed",
  mulai: "2026-12-15T20:14:15Z",
  durasi_ms: 75_589,
  url: "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
  ...ubah,
});

const laporan = (ubah: Record<string, unknown> = {}) => ({
  app: "cek-cek",
  job: "cek-cek-cabang",
  ada_job: true,
  generated_at: "2026-12-15T20:19:30Z",
  cabang: [build()],
  ...ubah,
});

describe("validateCabang", () => {
  it("menerima laporan dari CLI", () => {
    expect(validateCabang(laporan()).cabang[0].nama).toBe("uji/cabang-qa");
  });

  it("menerima cabang yang belum dibangun", () => {
    const kosong = laporan({ cabang: [build({ build: 0, status: "belum_dibangun", durasi_ms: 0 })] });
    expect(validateCabang(kosong).cabang[0].build).toBe(0);
  });

  it("menerima PR yang menempel dan menolak bentuk PR yang salah", () => {
    const pr = { nomor: 1, judul: "Uji build cabang Autore (QA)", penulis: "budi", url: "https://github.com/o/r/pull/1" };
    expect(validateCabang(laporan({ cabang: [build({ pull_request: pr })] })).cabang[0].pull_request).toEqual(pr);
    expect(() => validateCabang(laporan({ cabang: [build({ pull_request: { nomor: "1" } })] }))).toThrow(
      "invalid cabang payload",
    );
    expect(() =>
      validateCabang(laporan({ cabang: [build({ pull_request: { ...pr, tambahan: 1 } })] })),
    ).toThrow("invalid cabang payload");
    expect(() => validateCabang(laporan({ cabang: [build({ tidak_dikenal: 1 })] }))).toThrow(
      "invalid cabang payload",
    );
  });

  it("menolak status yang tidak dikenal dan bentuk yang longgar", () => {
    expect(() => validateCabang(laporan({ cabang: [build({ status: "sukses" })] }))).toThrow(
      "invalid cabang payload",
    );
    expect(() => validateCabang(laporan({ cabang: [build({ mulai: 5 })] }))).toThrow(
      "invalid cabang payload",
    );
    expect(() => validateCabang(laporan({ app: undefined }))).toThrow("invalid cabang payload");
    const { job: _abaikan, ...tanpaJob } = laporan();
    expect(() => validateCabang(tanpaJob)).toThrow("invalid cabang payload");
  });
});
