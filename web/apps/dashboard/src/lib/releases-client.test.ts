import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchReleases } from "./releases-client";

const PAYLOAD = {
  data: { releases: [], deployments: [], environments: [], diabaikan: [] },
  stale: false,
};

const response = (ok: boolean, status: number, body: unknown) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchReleases", () => {
  it("mengambil /api/releases untuk app yang diminta", async () => {
    const fetchMock = vi.fn(async () => response(true, 200, PAYLOAD));
    vi.stubGlobal("fetch", fetchMock);

    const hasil = await fetchReleases("tes-web");

    expect(fetchMock).toHaveBeenCalledWith("/api/releases?app=tes-web", {
      cache: "no-store",
      signal: undefined,
    });
    expect(hasil.data.releases).toEqual([]);
  });

  it("meng-encode nama app sebelum masuk query", async () => {
    const fetchMock = vi.fn(async () => response(true, 200, PAYLOAD));
    vi.stubGlobal("fetch", fetchMock);

    await fetchReleases("tes web&x=1");

    expect(fetchMock).toHaveBeenCalledWith("/api/releases?app=tes%20web%26x%3D1", {
      cache: "no-store",
      signal: undefined,
    });
  });

  it("melempar error saat respons bukan 200", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(false, 502, {})));

    await expect(fetchReleases("tes-web")).rejects.toThrow("502");
  });

  it("mengarahkan ke login saat 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(false, 401, {})));

    await expect(fetchReleases("tes-web")).rejects.toThrow("sesi berakhir");
  });
});
