import { beforeEach, describe, expect, it, vi } from "vitest";
import { headTemaScript, kelasGelap } from "./tema";

describe("kelasGelap", () => {
  it("dark selalu gelap, apa pun preferensi sistem", () => {
    expect(kelasGelap("dark", false)).toBe(true);
    expect(kelasGelap("dark", true)).toBe(true);
  });

  it("light selalu terang, apa pun preferensi sistem", () => {
    expect(kelasGelap("light", true)).toBe(false);
    expect(kelasGelap("light", false)).toBe(false);
  });

  it("system dan cookie kosong mengikuti preferensi sistem", () => {
    expect(kelasGelap("system", true)).toBe(true);
    expect(kelasGelap("system", false)).toBe(false);
    expect(kelasGelap(null, true)).toBe(true);
    expect(kelasGelap(null, false)).toBe(false);
  });
});

describe("headTemaScript", () => {
  // Menjalankan skrip inline persis seperti peramban: satu-satunya cara
  // membuktikan kelas `dark` sudah terpasang sebelum React hidup.
  function pakai(cookie: string | null, sistemGelap: boolean): boolean {
    document.documentElement.className = "";
    document.cookie = "autore-theme=; path=/; max-age=0";
    window.localStorage.clear();
    if (cookie !== null) document.cookie = `autore-theme=${cookie}; path=/`;
    vi.stubGlobal("matchMedia", () => ({ matches: sistemGelap }));
    new Function(headTemaScript())();
    return document.documentElement.classList.contains("dark");
  }

  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("cookie system + sistem gelap langsung gelap", () => {
    expect(pakai("system", true)).toBe(true);
  });

  it("cookie system + sistem terang tetap terang", () => {
    expect(pakai("system", false)).toBe(false);
  });

  it("cookie dark menang atas sistem terang", () => {
    expect(pakai("dark", false)).toBe(true);
  });

  it("cookie light menang atas sistem gelap", () => {
    expect(pakai("light", true)).toBe(false);
  });

  it("tanpa cookie mengikuti preferensi sistem", () => {
    expect(pakai(null, true)).toBe(true);
    expect(pakai(null, false)).toBe(false);
  });
});