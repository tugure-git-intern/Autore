import { describe, expect, it } from "vitest";

import type { CabangBuild, CabangPayload } from "@autore/contracts";
import type { HasilPullRequest } from "./pull-request";
import {
  argCabang,
  emptyCabang,
  getCabang,
  ringkasPerCabang,
  tempelPullRequest,
  type AmbilPrCabang,
} from "./cabang";

const build = (ubah: Partial<CabangBuild> = {}): CabangBuild => ({
  nama: "uji/cabang-qa",
  build: 2,
  status: "passed",
  mulai: "2026-12-15T20:14:15Z",
  durasi_ms: 75_589,
  url: "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
  ...ubah,
});

const laporan = (app: string, cabang: CabangBuild[] = [build()]) =>
  JSON.stringify({
    app,
    job: `${app}-cabang`,
    ada_job: true,
    generated_at: "2026-12-15T20:19:30Z",
    cabang,
  });

const prCabang = (extra: Record<string, unknown> = {}) => ({
  app: "cek-cek",
  nomor: 1,
  judul: "Uji build cabang Autore (QA)",
  penulis: "tugure-git-intern",
  url: "https://github.com/MAliffadlan/cek-cek/pull/1",
  dibuat_pada: "2026-12-15T20:00:00Z",
  draft: false,
  cabang: "uji/cabang-qa",
  ...extra,
});

/** Tanpa PR: tes lain tidak boleh menyentuh GitHub. */
const tanpaPr: AmbilPrCabang = async () => ({ data: [], status: "ok" });

const jawabPr = (data: unknown[], status: HasilPullRequest["status"] = "ok"): AmbilPrCabang =>
  async () => ({ data: data as HasilPullRequest["data"], status });

describe("getCabang", () => {
  it("meneruskan nama aplikasi sebagai argumen tetap", () => {
    expect(argCabang("cek-cek")).toEqual(["cabang", "daftar", "--app", "cek-cek", "--json"]);
  });

  it("mengembalikan laporan CLI tanpa penanda stale", async () => {
    const hasil = await getCabang("app-uji-1", async () => laporan("app-uji-1"), Date.now, tanpaPr);

    expect(hasil.stale).toBe(false);
    expect(hasil.data.cabang[0]).toMatchObject({ nama: "uji/cabang-qa", build: 2, status: "passed" });
  });

  it("menyisakan satu baris per cabang, build terbaru menang", async () => {
    const dua = [
      build({ build: 2 }),
      build({ build: 1, mulai: "2026-12-15T20:08:45Z" }),
    ];
    const hasil = await getCabang(
      "app-uji-dedup",
      async () => laporan("app-uji-dedup", dua),
      Date.now,
      tanpaPr,
    );

    expect(hasil.data.cabang).toHaveLength(1);
    expect(hasil.data.cabang[0].build).toBe(2);
  });

  it("cache per aplikasi: aplikasi lain tetap dijalankan", async () => {
    let panggilan = 0;
    const runner = async (argv: readonly string[]) => {
      panggilan += 1;
      return laporan(argv[3]);
    };

    await getCabang("app-uji-cache", runner, () => 1_000, tanpaPr);
    await getCabang("app-uji-cache", runner, () => 2_000, tanpaPr);
    expect(panggilan).toBe(1);

    await getCabang("app-uji-lain", runner, () => 2_000, tanpaPr);
    expect(panggilan).toBe(2);
  });

  it("CLI gagal: data terakhir yang baik ditandai stale", async () => {
    let rusak = false;
    const runner = async () => {
      if (rusak) throw new Error("jenkins diam");
      return laporan("app-uji-stale");
    };

    const pertama = await getCabang("app-uji-stale", runner, () => 10_000, tanpaPr);
    expect(pertama.stale).toBe(false);

    rusak = true;
    const kedua = await getCabang("app-uji-stale", runner, () => 200_000, tanpaPr);
    expect(kedua.stale).toBe(true);
    expect(kedua.data.cabang).toHaveLength(1);
  });

  it("belum ada job cabang bukan kegagalan: laporan kosong", async () => {
    const kosong = JSON.stringify(emptyCabang("app-uji-kosong", 1_000));
    const hasil = await getCabang("app-uji-kosong", async () => kosong, () => 1_000, tanpaPr);

    expect(hasil.stale).toBe(false);
    expect(hasil.data.ada_job).toBe(false);
    expect(hasil.data.cabang).toEqual([]);
  });

  it("balasan CLI yang tidak sesuai kontrak jatuh ke jendela kosong", async () => {
    const hasil = await getCabang(
      "app-uji-rusak",
      async () => "{\"app\":\"x\"}",
      () => 5_000,
      tanpaPr,
    );

    expect(hasil.stale).toBe(true);
    expect(hasil.data.ada_job).toBe(false);
    expect(hasil.data.generated_at).toBe(new Date(5_000).toISOString());
  });
});

describe("tempelPullRequest", () => {
  const dasar = (cabang: CabangBuild[] = [build()]): CabangPayload => ({
    app: "cek-cek",
    job: "cek-cek-cabang",
    ada_job: true,
    generated_at: "2026-12-15T20:19:30Z",
    cabang,
  });

  it("menempelkan PR yang nama cabangnya cocok", async () => {
    const hasil = await tempelPullRequest(dasar(), jawabPr([prCabang()]));

    expect(hasil.cabang[0].pull_request).toEqual({
      nomor: 1,
      judul: "Uji build cabang Autore (QA)",
      penulis: "tugure-git-intern",
      url: "https://github.com/MAliffadlan/cek-cek/pull/1",
    });
  });

  it("PR aplikasi lain atau cabang lain tidak ikut menempel", async () => {
    const hasil = await tempelPullRequest(
      dasar(),
      jawabPr([prCabang({ app: "kol" }), prCabang({ cabang: "fix/lain" })]),
    );

    expect(hasil.cabang[0].pull_request).toBeUndefined();
  });

  it("GitHub tidak terbaca: build cabang tetap keluar tanpa PR", async () => {
    const hasil = await tempelPullRequest(dasar(), jawabPr([prCabang()], "gagal"));

    expect(hasil.cabang[0].pull_request).toBeUndefined();
    expect(hasil.cabang[0].build).toBe(2);
  });

  it("tanpa cabang sama sekali tidak memanggil GitHub", async () => {
    let dipanggil = 0;
    const pr: AmbilPrCabang = async () => {
      dipanggil += 1;
      return { data: [], status: "ok" };
    };

    await tempelPullRequest(dasar([]), pr);

    expect(dipanggil).toBe(0);
  });
});

describe("ringkasPerCabang", () => {
  it("menjaga urutan dan membuang pengulangan nama cabang", () => {
    const hasil = ringkasPerCabang([
      build({ nama: "uji/cabang-qa", build: 2 }),
      build({ nama: "uji/cabang-qa", build: 1 }),
      build({ nama: "fix/lain", build: 7 }),
    ]);

    expect(hasil.map((baris) => `${baris.nama}#${baris.build}`)).toEqual([
      "uji/cabang-qa#2",
      "fix/lain#7",
    ]);
  });
});
