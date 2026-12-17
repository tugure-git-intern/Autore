import { describe, expect, it, beforeEach, vi } from "vitest";
import type { NotifikasiItem, NotifikasiPayload } from "@autore/contracts";

import {
  catatSudahDibaca,
  daftarAppNotifikasi,
  EVENT_DIBACA,
  fetchNotifikasi,
  filterNotifikasi,
  hitungBelumDibaca,
  SARINGAN_AWAL,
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
  it("tanpa kunjungan sebelumnya semua dihitung belum dibaca", () => {
    expect(hitungBelumDibaca(ITEMS, "")).toBe(3);
  });

  it("hanya kejadian lebih baru dari kunjungan terakhir yang dihitung", () => {
    expect(hitungBelumDibaca(ITEMS, "2026-12-13T10:10:00Z")).toBe(1);
    expect(hitungBelumDibaca(ITEMS, "2026-12-13T10:20:00Z")).toBe(0);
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

const balas = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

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

  it("meneruskan cap waktu baca dari server apa adanya", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        balas({ data: { ...PAYLOAD, terakhir_dibaca: "2026-12-13T10:20:00Z" }, stale: false }),
      ),
    );

    expect((await fetchNotifikasi()).terakhir_dibaca).toBe("2026-12-13T10:20:00Z");
    vi.unstubAllGlobals();
  });

  it("menolak payload yang tidak sesuai kontrak", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => balas({ data: { items: [] }, stale: false })));

    await expect(fetchNotifikasi()).rejects.toThrow("invalid Autore notifikasi payload");
    vi.unstubAllGlobals();
  });
});

describe("catatSudahDibaca", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("mengirim cap waktu ke API dan memberi tahu lencana", async () => {
    const fetchPalsu = vi.fn(async () => balas({ ok: true }));
    vi.stubGlobal("fetch", fetchPalsu);
    const dengar = vi.fn();
    window.addEventListener(EVENT_DIBACA, dengar);

    await catatSudahDibaca("2026-12-13T10:18:41Z");

    const [url, opsi] = fetchPalsu.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/notifikasi/dibaca");
    expect(opsi.method).toBe("POST");
    expect(JSON.parse(String(opsi.body))).toEqual({ ts: "2026-12-13T10:18:41Z" });
    expect(dengar).toHaveBeenCalledTimes(1);
    window.removeEventListener(EVENT_DIBACA, dengar);
  });

  it("waktu kosong tidak dikirim sama sekali", async () => {
    const fetchPalsu = vi.fn();
    vi.stubGlobal("fetch", fetchPalsu);

    await catatSudahDibaca("");

    expect(fetchPalsu).not.toHaveBeenCalled();
  });

  it("jawaban gagal tidak mengabarkan lencana dan tidak melempar", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => balas({ error: "terlalu banyak" }, 429)));
    const dengar = vi.fn();
    window.addEventListener(EVENT_DIBACA, dengar);

    await expect(catatSudahDibaca("2026-12-13T10:18:41Z")).resolves.toBeUndefined();

    expect(dengar).not.toHaveBeenCalled();
    window.removeEventListener(EVENT_DIBACA, dengar);
  });
});

describe("sebab gagal dari server", () => {
  it("429 dibawa sebagai kalimat server, bukan cuma kode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => balas({ error: "Terlalu banyak permintaan (maksimal 120 aksi per menit). Silakan tunggu sebentar." }, 429)),
    );

    await expect(fetchNotifikasi()).rejects.toThrow("Terlalu banyak permintaan (maksimal 120 aksi per menit). Silakan tunggu sebentar.");
    vi.unstubAllGlobals();
  });
});
