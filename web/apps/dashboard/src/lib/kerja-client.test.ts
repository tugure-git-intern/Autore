/**
 * Klien isi perubahan: yang penting dibedakan adalah 404 dari API (commit belum
 * ada di salinan repo — bukan kerusakan) dari 404 dari dashboard (rewrite Next
 * kurang satu entri — itu kerusakan konfigurasi yang gampang menyamar).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchIsiPerubahan, fetchKerja } from "./kerja-client";

function jawab(body: unknown, init: ResponseInit = {}): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    ...init,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchIsiPerubahan", () => {
  it("membaca teks perubahan dari amplop data", async () => {
    const isi = { sha: "3e73cc7", teks: "diff --git a/VERSION b/VERSION\n+0.1.0", dipotong: false };
    vi.stubGlobal("fetch", vi.fn(async () => jawab({ data: isi, stale: false })));

    expect(await fetchIsiPerubahan("cek", "3e73cc7")).toEqual({ jenis: "ada", isi });
  });

  it("menyusun alamatnya dari alamat rekap kerja", async () => {
    const panggil = vi.fn(async (_alamat: string) => jawab({ data: { sha: "a", teks: "", dipotong: false } }));
    vi.stubGlobal("fetch", panggil);

    await fetchIsiPerubahan("cek-cek", "c1d19ff");

    expect(panggil.mock.calls[0]?.[0]).toBe("/api/kerja/isi?app=cek-cek&sha=c1d19ff");
  });

  it("menyertakan path berkas yang diminta, ter-encode", async () => {
    const panggil = vi.fn(async (_alamat: string) => jawab({ data: { sha: "a", teks: "", dipotong: false } }));
    vi.stubGlobal("fetch", panggil);

    await fetchIsiPerubahan("cek-cek", "c1d19ff", undefined, "berkas-uji/uji 01.md");

    expect(panggil.mock.calls[0]?.[0]).toBe(
      "/api/kerja/isi?app=cek-cek&sha=c1d19ff&path=berkas-uji%2Fuji%2001.md",
    );
  });

  it("404 dari API berarti commit belum ada di salinan repo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jawab({ error: "commit tidak ada di salinan repo" }, { status: 404 })),
    );

    expect(await fetchIsiPerubahan("cek", "3e73cc7")).toEqual({ jenis: "kosong" });
  });

  it("404 berbentuk HTML dianggap kegagalan: itu dashboard, bukan API", async () => {
    // Rewrite Next yang kurang satu entri menjawab 404 halaman, bukan 404 JSON.
    // Dulu keduanya jadi \"belum ditarik\", jadi salah konfigurasi terbaca seperti
    // commit yang belum ada.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<!DOCTYPE html><h1>404</h1>", {
            status: 404,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      ),
    );

    const hasil = await fetchIsiPerubahan("cek", "3e73cc7");
    expect(hasil.jenis).toBe("gagal");
  });

  it("403 dipisah dari kegagalan: akun tanpa wewenang bukan server rusak", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jawab({ error: "terlarang" }, { status: 403 })));

    expect(await fetchIsiPerubahan("cek", "3e73cc7")).toEqual({ jenis: "terlarang" });
  });
});

/**
 * Halaman Rekap Kerja dulu menyamarkan semua kegagalan jadi satu kalimat umum,
 * jadi "terlalu banyak permintaan" terbaca seperti data yang hilang. Kontraknya:
 * sebab dari server diteruskan, dan hanya kegagalan yang tidak sampai ke server
 * yang jatuh ke kalimat umum halaman.
 */
describe("sebab kegagalan dari server", () => {
  const PESAN = "Terlalu banyak permintaan (maksimal 120 aksi per menit). Silakan tunggu sebentar.";

  it("fetchKerja meneruskan pesan server, bukan cuma kode HTTP", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jawab({ error: PESAN }, { status: 429 })));

    expect(await fetchKerja()).toEqual({ jenis: "gagal", pesan: PESAN });
  });

  it("kegagalan tanpa badan JSON jatuh ke kode HTTP", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 502 })));

    expect(await fetchKerja()).toEqual({ jenis: "gagal", pesan: "HTTP 502" });
  });

  it("permintaan yang tidak sampai ke server tidak punya sebab", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    expect(await fetchKerja()).toEqual({ jenis: "gagal", pesan: null });
  });

  it("isi perubahan ikut meneruskan pesan server", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jawab({ error: PESAN }, { status: 429 })));

    expect(await fetchIsiPerubahan("cek", "3e73cc7")).toEqual({ jenis: "gagal", pesan: PESAN });
  });
});
