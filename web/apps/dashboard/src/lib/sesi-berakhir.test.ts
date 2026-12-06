import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetPenjagaSesi, sesiBerakhir } from "./sesi-berakhir";

beforeEach(() => {
  _resetPenjagaSesi();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sesiBerakhir", () => {
  it("mengabaikan status selain 401", () => {
    expect(sesiBerakhir({ status: 200 })).toBe(false);
    expect(sesiBerakhir({ status: 403 })).toBe(false);
    expect(sesiBerakhir({ status: 500 })).toBe(false);
  });

  it("mengarahkan ke /login saat 401 di halaman terlindungi", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/", assign } });

    expect(sesiBerakhir({ status: 401 })).toBe(true);
    expect(assign).toHaveBeenCalledWith("/login");
  });

  it("tidak mengalihkan saat sudah berada di halaman publik", () => {
    for (const jalur of ["/login", "/403"]) {
      _resetPenjagaSesi();
      const assign = vi.fn();
      vi.stubGlobal("window", { location: { pathname: jalur, assign } });

      // Tetap melapor 401 supaya pemanggil berhenti memakai data ini, tapi
      // tidak boleh memuat ulang halaman yang sedang dibuka: itulah lingkaran
      // muat-ulang tanpa henti yang dulu terjadi di /login.
      expect(sesiBerakhir({ status: 401 })).toBe(true);
      expect(assign).not.toHaveBeenCalled();
    }
  });

  it("mengalihkan sekali saja walau beberapa fetch 401 selesai bersamaan", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/pipeline", assign } });

    expect(sesiBerakhir({ status: 401 })).toBe(true);
    expect(sesiBerakhir({ status: 401 })).toBe(true);
    expect(sesiBerakhir({ status: 401 })).toBe(true);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("tetap melapor 401 walau tidak ada window (tes node)", () => {
    expect(sesiBerakhir({ status: 401 })).toBe(true);
  });
});
