import { susunDokumenPeran, type DokumenPeran, type Role } from "@autore/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ALAMAT_PERAN, ALAMAT_PERAN_DOCX, fetchDokumenPeran } from "./peran-client";

const AKUN: Array<[string, Role]> = [
  ["tugure-git-intern", "admin"],
  ["ryusicode", "qa"],
];

const dokumen: DokumenPeran = susunDokumenPeran({
  akun: new Map(AKUN),
  audit: [],
  dicetak_oleh: "tugure-git-intern",
  cetak_pada: "2026-12-13T12:00:00.000Z",
});

function balas(isi: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(isi), { status })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("alamat dokumen peran", () => {
  it("memakai rute API yang sama dengan rewrite dashboard", () => {
    expect(ALAMAT_PERAN).toBe("/api/peran");
    expect(ALAMAT_PERAN_DOCX).toBe("/api/peran.docx");
  });
});

describe("fetchDokumenPeran", () => {
  it("membuka amplop { data, stale } sebelum validasi kontrak", async () => {
    balas({ data: dokumen, stale: false });

    await expect(fetchDokumenPeran()).resolves.toEqual({ jenis: "ada", dokumen });
  });

  it("membedakan 403 dari kegagalan server", async () => {
    balas({ error: "terlarang" }, 403);

    await expect(fetchDokumenPeran()).resolves.toEqual({ jenis: "terlarang" });
  });

  it("melaporkan galat server apa adanya", async () => {
    balas({ error: "gagal menyusun" }, 502);

    await expect(fetchDokumenPeran()).resolves.toEqual({ jenis: "gagal", pesan: "gagal menyusun" });
  });

  it("menandai payload yang tidak sesuai kontrak sebagai gagal, bukan merender sampah", async () => {
    balas({ data: { akun: [] }, stale: false });

    const hasil = await fetchDokumenPeran();
    expect(hasil.jenis).toBe("gagal");
    expect(hasil.jenis === "gagal" ? hasil.pesan : "").toContain(
      "invalid Autore dokumen peran payload",
    );
  });

  it("menangkap kegagalan jaringan tanpa melempar ke pemanggil", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("gagal jaringan");
      }),
    );

    await expect(fetchDokumenPeran()).resolves.toEqual({ jenis: "gagal", pesan: null });
  });
});

describe("sebab gagal dari server", () => {
  it("badan non-JSON jatuh ke kode HTTP", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 502 })));

    await expect(fetchDokumenPeran()).resolves.toEqual({ jenis: "gagal", pesan: "HTTP 502" });
  });

  it("kuota habis terbaca sebabnya, bukan cuma kodenya", async () => {
    balas({ error: "Terlalu banyak permintaan (maksimal 120 aksi per menit). Silakan tunggu sebentar." }, 429);

    await expect(fetchDokumenPeran()).resolves.toEqual({
      jenis: "gagal",
      pesan: "Terlalu banyak permintaan (maksimal 120 aksi per menit). Silakan tunggu sebentar.",
    });
  });
});
