import { describe, expect, it, beforeEach, vi } from "vitest";
import type { NotifikasiItem, NotifikasiPayload } from "@autore/contracts";

import {
  bacaTerakhirDibaca,
  daftarAppNotifikasi,
  fetchNotifikasi,
  filterNotifikasi,
  hitungBelumDibaca,
  KUNCI_TERAKHIR_DIBACA,
  kunciTerakhirDibaca,
  SARINGAN_AWAL,
  simpanTerakhirDibaca,
} from "./notifikasi-client";

const item = (ubah: Partial<NotifikasiItem>): NotifikasiItem => ({
  id: "run:cek-cek:76",
  ts: "2026-12-13T10:18:00Z",
  jenis: "build",
  app: "cek-cek",
  pelaku: "MAliffadlan",
  judul: "Build #76 lulus",
  detail: "c1d19ff",
  versi: "",
  versi_sebelum: "",
  hasil: "sukses",
  tautan: "/pipeline",
  ...ubah,
});

const ITEMS: NotifikasiItem[] = [
  item({ ts: "2026-12-13T10:20:00Z" }),
  item({ id: "event:1", ts: "2026-12-13T10:00:00Z", jenis: "versi", app: "cek", judul: "Versi cek naik 1.0.0 → 1.0.1", versi: "1.0.1", versi_sebelum: "1.0.0" }),
  item({ id: "audit:1", ts: "2026-12-13T09:00:00Z", jenis: "aksi", app: "", pelaku: "maliffadlan", judul: "Pindai keamanan", hasil: "gagal", tautan: "/audit" }),
];

describe("hitungBelumDibaca", () => {
  beforeEach(() => window.localStorage.clear());

  it("tanpa kunjungan sebelumnya semua dihitung belum dibaca", () => {
    expect(hitungBelumDibaca(ITEMS, "")).toBe(3);
  });

  it("hanya kejadian lebih baru dari kunjungan terakhir yang dihitung", () => {
    expect(hitungBelumDibaca(ITEMS, "2026-12-13T10:10:00Z")).toBe(1);
    expect(hitungBelumDibaca(ITEMS, "2026-12-13T10:20:00Z")).toBe(0);
  });

  it("menyimpan dan membaca waktu kunjungan terakhir", () => {
    simpanTerakhirDibaca("2026-12-13T10:20:00Z");
    expect(window.localStorage.getItem(KUNCI_TERAKHIR_DIBACA)).toBe("2026-12-13T10:20:00Z");
    expect(bacaTerakhirDibaca()).toBe("2026-12-13T10:20:00Z");
  });

  it("mengabaikan waktu kosong supaya badge tidak ikut tereset", () => {
    simpanTerakhirDibaca("2026-12-13T10:20:00Z");
    simpanTerakhirDibaca("");
    expect(bacaTerakhirDibaca()).toBe("2026-12-13T10:20:00Z");
  });
});

describe("filterNotifikasi", () => {
  it("tanpa saringan mengembalikan semua", () => {
    expect(filterNotifikasi(ITEMS, SARINGAN_AWAL)).toHaveLength(3);
  });

  it("menyaring jenis, aplikasi, dan kegagalan", () => {
    expect(filterNotifikasi(ITEMS, { ...SARINGAN_AWAL, jenis: "versi" })).toHaveLength(1);
    expect(filterNotifikasi(ITEMS, { ...SARINGAN_AWAL, app: "cek" })).toHaveLength(1);
    const gagal = filterNotifikasi(ITEMS, { ...SARINGAN_AWAL, gagalSaja: true });
    expect(gagal).toHaveLength(1);
    expect(gagal[0]?.judul).toBe("Pindai keamanan");
  });

  it("mencari di judul, detail, aplikasi, dan pelaku", () => {
    expect(filterNotifikasi(ITEMS, { ...SARINGAN_AWAL, kata: "1.0.0 → 1.0.1" })).toHaveLength(1);
    expect(filterNotifikasi(ITEMS, { ...SARINGAN_AWAL, kata: "maliffadlan" })).toHaveLength(3);
    expect(filterNotifikasi(ITEMS, { ...SARINGAN_AWAL, kata: "  " })).toHaveLength(3);
  });
});

describe("daftarAppNotifikasi", () => {
  it("unik, terurut, dan tanpa entri kosong", () => {
    expect(daftarAppNotifikasi(ITEMS)).toEqual(["cek", "cek-cek"]);
  });
});

const PAYLOAD: NotifikasiPayload = {
  generated_at: "2026-12-13T11:00:00Z",
  items: ITEMS,
  ringkas: { hari_ini: 3, gagal: 1, versi_naik: 1 },
};

const balas = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

describe("fetchNotifikasi", () => {
  it("membuka amplop {data, stale} API sebelum validasi kontrak", async () => {
    const fetchPalsu = vi.fn(async () => balas({ data: PAYLOAD, stale: false }));
    vi.stubGlobal("fetch", fetchPalsu);

    const hasil = await fetchNotifikasi();

    expect(fetchPalsu).toHaveBeenCalledWith("/api/notifikasi", expect.objectContaining({ cache: "no-store" }));
    expect(hasil.items).toHaveLength(3);
    expect(hasil.ringkas.hari_ini).toBe(3);
    vi.unstubAllGlobals();
  });

  it("menolak payload yang tidak sesuai kontrak", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => balas({ data: { items: [] }, stale: false })));

    await expect(fetchNotifikasi()).rejects.toThrow("invalid Autore notifikasi payload");
    vi.unstubAllGlobals();
  });
});

describe("catatan baca per akun", () => {
  beforeEach(() => window.localStorage.clear());

  it("kunci akun berbeda tidak saling menimpa", () => {
    simpanTerakhirDibaca("2026-12-13T10:20:00Z", "budi");
    simpanTerakhirDibaca("2026-12-13T11:00:00Z", "siti");

    expect(bacaTerakhirDibaca("budi")).toBe("2026-12-13T10:20:00Z");
    expect(bacaTerakhirDibaca("siti")).toBe("2026-12-13T11:00:00Z");
    expect(window.localStorage.getItem(kunciTerakhirDibaca("budi"))).toBe("2026-12-13T10:20:00Z");
    // Akun lain tetap dianggap belum pernah buka, bukan ikut terbaca.
    expect(bacaTerakhirDibaca("tugure-git-intern")).toBe("");
  });

  it("tanpa login tetap memakai kunci lama", () => {
    simpanTerakhirDibaca("2026-12-13T10:20:00Z");

    expect(window.localStorage.getItem(KUNCI_TERAKHIR_DIBACA)).toBe("2026-12-13T10:20:00Z");
    expect(bacaTerakhirDibaca()).toBe("2026-12-13T10:20:00Z");
  });
});
