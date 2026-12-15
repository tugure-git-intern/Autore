import { describe, expect, it } from "vitest";

import { navItemsUntuk } from "./nav-items";

const href = (role: Parameters<typeof navItemsUntuk>[0]) => navItemsUntuk(role).map((i) => i.href);

const ADMIN = [
  "/",
  "/applications",
  "/pipeline",
  "/kerja",
  "/notifikasi",
  "/security",
  "/audit",
  "/console",
  "/settings",
];

describe("navItemsUntuk", () => {
  it("admin mendapat sembilan tujuan termasuk /console dan /settings", () => {
    expect(href("admin")).toEqual(ADMIN);
  });

  it("dev dan qa mendapat /console tapi tidak /settings", () => {
    for (const role of ["dev", "qa"] as const) {
      expect(href(role)).toContain("/console");
      expect(href(role)).not.toContain("/settings");
      expect(href(role)).toHaveLength(8);
    }
  });

  it("tanpa role (belum login / di luar whitelist) tidak mendapat /console maupun /settings", () => {
    expect(href(null)).toHaveLength(7);
    expect(href(null)).not.toContain("/console");
    expect(href(null)).not.toContain("/settings");
  });

  it("urutan menu sama untuk semua role; /settings selalu terakhir", () => {
    expect(ADMIN.filter((h) => h !== "/settings")).toEqual(href("dev"));
    expect(ADMIN.filter((h) => h !== "/settings")).toEqual(href("qa"));
  });
});
