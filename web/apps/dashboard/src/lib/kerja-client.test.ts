/**
 * Klien isi perubahan: yang penting dibedakan adalah 404 dari API (commit belum
 * ada di salinan repo — bukan kerusakan) dari 404 dari dashboard (rewrite Next
 * kurang satu entri — itu kerusakan konfigurasi yang gampang menyamar).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchIsiPerubahan } from "./kerja-client";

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
