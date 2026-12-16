import { describe, expect, it } from "vitest";

import { navItemsUntuk } from "./nav-items";

const href = (role: Parameters<typeof navItemsUntuk>[0]) => navItemsUntuk(role).map((i) => i.href);

const ADMIN = [
  "/",
  "/applications",
  "/pipeline",
  "/kerja",
  "/antrean",
  "/notifikasi",
  "/security",
  "/audit",
  "/console",
  "/settings",
];

/** Antrean QA hanya untuk yang menyetujui: dev (pengaju) tidak melihatnya. */
const TANPA_ANTREAN = ADMIN.filter((h) => h !== "/antrean");

describe("navItemsUntuk", () => {
  it("admin mendapat sepuluh tujuan termasuk /console dan /settings", () => {
    expect(href("admin")).toEqual(ADMIN);
  });

  it("qa mendapat /antrean dan /console tapi tidak /settings", () => {
    expect(href("qa")).toContain("/antrean");
    expect(href("qa")).toContain("/console");
    expect(href("qa")).not.toContain("/settings");
    expect(href("qa")).toHaveLength(9);
  });

  it("dev mendapat /console tanpa /antrean dan tanpa /settings", () => {
    expect(href("dev")).not.toContain("/antrean");
    expect(href("dev")).not.toContain("/settings");
    expect(href("dev")).toEqual(TANPA_ANTREAN.filter((h) => h !== "/settings"));
  });

  it("tanpa role (belum login / di luar whitelist) tidak mendapat /antrean, /console, /settings", () => {
    expect(href(null)).toHaveLength(7);
    expect(href(null)).not.toContain("/antrean");
    expect(href(null)).not.toContain("/console");
    expect(href(null)).not.toContain("/settings");
  });

  it("urutan menu sama untuk semua role; /settings selalu terakhir", () => {
    expect(ADMIN.filter((h) => h !== "/settings")).toEqual(href("qa"));
    expect(TANPA_ANTREAN.filter((h) => h !== "/settings")).toEqual(href("dev"));
  });
});
