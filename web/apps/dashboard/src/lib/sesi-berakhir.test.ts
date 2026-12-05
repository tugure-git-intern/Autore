import { afterEach, describe, expect, it, vi } from "vitest";
import { sesiBerakhir } from "./sesi-berakhir";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sesiBerakhir", () => {
  it("mengabaikan status selain 401", () => {
    expect(sesiBerakhir({ status: 200 })).toBe(false);
    expect(sesiBerakhir({ status: 403 })).toBe(false);
    expect(sesiBerakhir({ status: 500 })).toBe(false);
  });

  it("mengarahkan ke /login saat 401", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });

    expect(sesiBerakhir({ status: 401 })).toBe(true);
    expect(assign).toHaveBeenCalledWith("/login");
  });

  it("tetap melapor 401 walau tidak ada window (tes node)", () => {
    expect(sesiBerakhir({ status: 401 })).toBe(true);
  });
});
