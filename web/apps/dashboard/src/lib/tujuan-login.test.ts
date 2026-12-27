import { describe, expect, it } from "vitest";
import { tujuanSetelahLogin } from "./tujuan-login";

describe("tujuanSetelahLogin", () => {
  it("memakai path relatif yang diminta middleware", () => {
    expect(tujuanSetelahLogin("/pipeline")).toBe("/pipeline");
    expect(tujuanSetelahLogin("/antrean?tab=qa")).toBe("/antrean?tab=qa");
  });

  it("jatuh ke beranda saat parameter tidak ada", () => {
    expect(tujuanSetelahLogin(undefined)).toBe("/");
    expect(tujuanSetelahLogin(null)).toBe("/");
    expect(tujuanSetelahLogin("")).toBe("/");
  });

  it("menolak alamat absolut dan scheme-relative", () => {
    // Tanpa penolakan ini, parameter jadi open-redirect: korban login di Autore
    // lalu dilempar ke situs tiruan.
    expect(tujuanSetelahLogin("https://jahat.example")).toBe("/");
    expect(tujuanSetelahLogin("http://jahat.example")).toBe("/");
    expect(tujuanSetelahLogin("//jahat.example")).toBe("/");
    expect(tujuanSetelahLogin("/\\jahat.example")).toBe("/");
    expect(tujuanSetelahLogin("javascript:alert(1)")).toBe("/");
    expect(tujuanSetelahLogin("pipeline")).toBe("/");
  });
});
