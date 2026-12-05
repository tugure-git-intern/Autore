import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchVersiCli } from "./versi-client";

const response = (ok: boolean, status: number, body: unknown) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchVersiCli", () => {
  it("membaca amplop { data: { cli }, stale }", async () => {
    const fetchMock = vi.fn(async () => response(true, 200, { data: { cli: "v0.6.15" }, stale: false }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchVersiCli()).resolves.toEqual({ data: { cli: "v0.6.15" }, stale: false });
    expect(fetchMock).toHaveBeenCalledWith("/api/version", { cache: "no-store", signal: undefined });
  });

  it("melempar saat API menjawab 503 supaya UI bisa jatuh ke angka build", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(false, 503, { error: "Autore version unavailable" })));

    await expect(fetchVersiCli()).rejects.toThrow("version request failed: 503");
  });

  it("menolak payload yang bentuknya tidak sesuai kontrak", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(true, 200, { data: { cli: 615 }, stale: false })));

    await expect(fetchVersiCli()).rejects.toThrow("invalid api response");
  });
  it("mengarahkan ke login saat 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(false, 401, {})));

    await expect(fetchVersiCli()).rejects.toThrow("sesi berakhir");
  });
});
