import { afterEach, describe, expect, it, vi } from "vitest";

import { GalatKonsol, fetchConsole, menambah } from "./console-client";

afterEach(() => {
  vi.restoreAllMocks();
});

const muatan = {
  sumber: "sistem",
  baris: [{ teks: "ok", tingkat: "info" }],
  mulaiBerikutnya: 12,
  lanjut: true,
};

const balas = (badan: unknown, init: { ok?: boolean; status?: number } = {}) =>
  ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => badan,
  }) as Response;

describe("fetchConsole", () => {
  it("menyusun URL dengan sumber terenkode, offset, dan jumlah baris", async () => {
    const fetch = vi.fn().mockResolvedValue(balas(muatan));
    vi.stubGlobal("fetch", fetch);

    const hasil = await fetchConsole("build:cek-cek", 40);

    expect(hasil.mulaiBerikutnya).toBe(12);
    expect(fetch).toHaveBeenCalledWith(
      "/api/console?sumber=build%3Acek-cek&mulai=40&baris=200",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
  });

  it("403 dibawa sebagai GalatKonsol berstatus 403 dengan pesan server", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(balas({ error: "forbidden" }, { ok: false, status: 403 })),
    );

    const gagal = await fetchConsole("sistem", 0).catch((e) => e);

    expect(gagal).toBeInstanceOf(GalatKonsol);
    expect(gagal.status).toBe(403);
    expect(gagal.message).toBe("forbidden");
  });

  it("status tidak ditelan walau body bukan JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => {
          throw new Error("bukan json");
        },
      } as unknown as Response),
    );

    await expect(fetchConsole("sistem", 0)).rejects.toThrow("HTTP 500");
  });

  it("muatan di luar kontrak ditolak, bukan dirender apa adanya", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(balas({ ...muatan, baris: [{ teks: "x", tingkat: "ajaib" }] })),
    );

    await expect(fetchConsole("sistem", 0)).rejects.toThrow("invalid console payload");
  });
});

describe("menambah", () => {
  it("hanya sumber build yang menambah baris; sumber lain mengganti ekor", () => {
    expect(menambah("build:cek-cek")).toBe(true);
    expect(menambah("app:cek-cek")).toBe(false);
    expect(menambah("layanan:autore-web-api")).toBe(false);
    expect(menambah("sistem")).toBe(false);
  });
});
