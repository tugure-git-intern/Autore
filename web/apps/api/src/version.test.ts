import { describe, expect, it, vi } from "vitest";

async function freshVersion() {
  vi.resetModules();
  return import("./version");
}

describe("parseVersi", () => {
  it("membaca keluaran baku `autore 0.6.15`", async () => {
    const { parseVersi } = await freshVersion();

    expect(parseVersi("autore 0.6.15\n")).toBe("v0.6.15");
  });

  it("menerima versi pra-rilis dan tidak menulis `v` dua kali", async () => {
    const { parseVersi } = await freshVersion();

    expect(parseVersi("autore v0.7.0-rc.1")).toBe("v0.7.0-rc.1");
  });

  it("menolak keluaran tanpa nomor versi", async () => {
    const { parseVersi } = await freshVersion();

    expect(parseVersi("autore versi tidak diketahui")).toBeUndefined();
    expect(parseVersi("")).toBeUndefined();
  });
});

describe("loadVersiCli", () => {
  it("menyimpan hasil satu menit: proses tidak dijalankan dua kali", async () => {
    const { loadVersiCli, CACHE_VERSI_MS } = await freshVersion();
    const jalan = vi.fn(async () => "autore 0.6.15\n");
    let sekarang = 1_000;
    const clock = () => sekarang;

    await expect(loadVersiCli(jalan, clock)).resolves.toEqual({
      data: { cli: "v0.6.15" },
      stale: false,
    });

    sekarang += CACHE_VERSI_MS - 1;
    await expect(loadVersiCli(jalan, clock)).resolves.toEqual({
      data: { cli: "v0.6.15" },
      stale: false,
    });
    expect(jalan).toHaveBeenCalledTimes(1);
  });

  it("menjalankan ulang setelah simpanan kedaluwarsa", async () => {
    const { loadVersiCli, CACHE_VERSI_MS } = await freshVersion();
    let sekarang = 1_000;
    const clock = () => sekarang;
    const jalan = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("autore 0.6.15\n")
      .mockResolvedValueOnce("autore 0.6.16\n");

    await loadVersiCli(jalan, clock);
    sekarang += CACHE_VERSI_MS;

    await expect(loadVersiCli(jalan, clock)).resolves.toEqual({
      data: { cli: "v0.6.16" },
      stale: false,
    });
    expect(jalan).toHaveBeenCalledTimes(2);
  });

  it("gagal menjalankan biner tapi punya simpanan: stale, bukan error", async () => {
    const { loadVersiCli, CACHE_VERSI_MS } = await freshVersion();
    let sekarang = 1_000;
    const clock = () => sekarang;
    const jalan = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("autore 0.6.15\n")
      .mockRejectedValueOnce(new Error("biner hilang"));

    await loadVersiCli(jalan, clock);
    sekarang += CACHE_VERSI_MS;

    await expect(loadVersiCli(jalan, clock)).resolves.toEqual({
      data: { cli: "v0.6.15" },
      stale: true,
    });
  });

  it("gagal tanpa simpanan: melempar supaya route menjawab 503", async () => {
    const { loadVersiCli } = await freshVersion();

    await expect(
      loadVersiCli(async () => {
        throw new Error("biner hilang");
      }),
    ).rejects.toThrow("biner hilang");
  });

  it("keluaran tak terbaca tanpa simpanan: melempar, bukan mengarang versi", async () => {
    const { loadVersiCli } = await freshVersion();

    await expect(loadVersiCli(async () => "autore ???")).rejects.toThrow(/tidak terbaca/);
  });
});
