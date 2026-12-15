import { describe, expect, it } from "vitest";

import { argCabang, emptyCabang, getCabang } from "./cabang";

const laporan = (app: string) =>
  JSON.stringify({
    app,
    job: `${app}-cabang`,
    ada_job: true,
    generated_at: "2026-12-15T20:19:30Z",
    cabang: [
      {
        nama: "uji/cabang-qa",
        build: 2,
        status: "passed",
        mulai: "2026-12-15T20:14:15Z",
        durasi_ms: 75_589,
        url: "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
      },
    ],
  });

describe("getCabang", () => {
  it("meneruskan nama aplikasi sebagai argumen tetap", () => {
    expect(argCabang("cek-cek")).toEqual(["cabang", "daftar", "--app", "cek-cek", "--json"]);
  });

  it("mengembalikan laporan CLI tanpa penanda stale", async () => {
    const hasil = await getCabang("app-uji-1", async () => laporan("app-uji-1"));

    expect(hasil.stale).toBe(false);
    expect(hasil.data.cabang[0]).toMatchObject({ nama: "uji/cabang-qa", build: 2, status: "passed" });
  });

  it("cache per aplikasi: aplikasi lain tetap dijalankan", async () => {
    let panggilan = 0;
    const runner = async (argv: readonly string[]) => {
      panggilan += 1;
      return laporan(argv[3]);
    };

    await getCabang("app-uji-cache", runner, () => 1_000);
    await getCabang("app-uji-cache", runner, () => 2_000);
    expect(panggilan).toBe(1);

    await getCabang("app-uji-lain", runner, () => 2_000);
    expect(panggilan).toBe(2);
  });

  it("CLI gagal: data terakhir yang baik ditandai stale", async () => {
    let rusak = false;
    const runner = async () => {
      if (rusak) throw new Error("jenkins diam");
      return laporan("app-uji-stale");
    };

    const pertama = await getCabang("app-uji-stale", runner, () => 10_000);
    expect(pertama.stale).toBe(false);

    rusak = true;
    const kedua = await getCabang("app-uji-stale", runner, () => 200_000);
    expect(kedua.stale).toBe(true);
    expect(kedua.data.cabang).toHaveLength(1);
  });

  it("belum ada job cabang bukan kegagalan: laporan kosong", async () => {
    const kosong = JSON.stringify(emptyCabang("app-uji-kosong", 1_000));
    const hasil = await getCabang("app-uji-kosong", async () => kosong, () => 1_000);

    expect(hasil.stale).toBe(false);
    expect(hasil.data.ada_job).toBe(false);
    expect(hasil.data.cabang).toEqual([]);
  });

  it("balasan CLI yang tidak sesuai kontrak jatuh ke jendela kosong", async () => {
    const hasil = await getCabang("app-uji-rusak", async () => "{\"app\":\"x\"}", () => 5_000);

    expect(hasil.stale).toBe(true);
    expect(hasil.data.ada_job).toBe(false);
    expect(hasil.data.generated_at).toBe(new Date(5_000).toISOString());
  });
});
