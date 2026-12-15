import { afterEach, expect, test, vi } from "vitest";

import { fetchCabang } from "./cabang-client";

const laporan = {
  app: "cek-cek",
  job: "cek-cek-cabang",
  ada_job: true,
  generated_at: "2026-12-15T20:19:30Z",
  cabang: [
    {
      nama: "uji/cabang-qa",
      build: 2,
      status: "passed" as const,
      mulai: "2026-12-15T20:14:15Z",
      durasi_ms: 75_589,
      url: "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

test("meminta aplikasi yang di-encode dan mengembalikan amplopnya", async () => {
  const fetchPalsu = vi.fn(
    async (_url: string) => new Response(JSON.stringify({ data: laporan, stale: false })),
  );
  vi.stubGlobal("fetch", fetchPalsu);

  const hasil = await fetchCabang("cek-cek");

  expect(fetchPalsu.mock.calls[0][0]).toBe("/api/cabang/cek-cek");
  expect(hasil.data.cabang[0]).toMatchObject({ nama: "uji/cabang-qa", build: 2, status: "passed" });
});

test("payload yang tidak sesuai kontrak ditolak, bukan dirender", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ data: { app: "cek-cek" }, stale: false }))),
  );

  await expect(fetchCabang("cek-cek")).rejects.toThrow("invalid api response");
});

test("respon gagal dilempar dengan statusnya", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));

  await expect(fetchCabang("cek-cek")).rejects.toThrow("cabang request failed: 500");
});
