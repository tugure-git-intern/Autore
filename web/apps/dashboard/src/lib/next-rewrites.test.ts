import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

/**
 * Rewrite Next -> Hono ditulis satu per satu (lihat next.config.ts). Tes ini
 * menjaga daftarnya tetap eksplisit: endpoint baru harus ditambahkan, dan pola
 * liar `/api/:path*` tidak boleh kembali karena menelan `/api/auth/*`.
 */
async function rewrites() {
  const hasil = await nextConfig.rewrites?.();
  return Array.isArray(hasil) ? hasil : (hasil?.beforeFiles ?? []);
}

describe("rewrites /api ke unit Hono", () => {
  it("meneruskan /api/version ke API loopback", async () => {
    // Tanpa entri ini sidebar jatuh ke angka build dan menampilkan "(build)",
    // walau binary yang terpasang sudah versi baru.
    expect(await rewrites()).toContainEqual({
      source: "/api/version",
      destination: "http://127.0.0.1:9121/api/version",
    });
  });

  it("meneruskan /api/sbom/:app ke API loopback", async () => {
    const daftar = await rewrites();

    expect(daftar).toContainEqual({
      source: "/api/sbom/:app",
      destination: "http://127.0.0.1:9121/api/sbom/:app",
    });
  });

  it("meneruskan /api/notifikasi ke API loopback", async () => {
    // Tanpa entri ini lonceng topbar dan halaman Notifikasi dapat 404 HTML dari
    // Next, bukan 200 JSON dari Hono.
    expect(await rewrites()).toContainEqual({
      source: "/api/notifikasi",
      destination: "http://127.0.0.1:9121/api/notifikasi",
    });
  });

  it("meneruskan /api/console ke API loopback", async () => {
    // Tanpa entri ini halaman Konsol dapat 404 HTML dari Next (bukan 200 JSON
    // dari Hono), walau `GET /api/console` di :9121 sudah benar.
    expect(await rewrites()).toContainEqual({
      source: "/api/console",
      destination: "http://127.0.0.1:9121/api/console",
    });
  });

  it("meneruskan /api/settings/users ke API loopback", async () => {
    // Tanpa entri ini UI dapat 404 HTML dari Next, bukan 403 JSON dari Hono.
    expect(await rewrites()).toContainEqual({
      source: "/api/settings/users",
      destination: "http://127.0.0.1:9121/api/settings/users",
    });
  });

  it("meneruskan /api/settings/environments ke API loopback", async () => {
    // Tanpa entri ini halaman Lingkungan dapat 404 HTML dari Next walau rute
    // Hono di :9121 sudah menjawab JSON.
    expect(await rewrites()).toContainEqual({
      source: "/api/settings/environments",
      destination: "http://127.0.0.1:9121/api/settings/environments",
    });
  });

  it("meneruskan /api/antrean dan penanda dibuka ke API loopback", async () => {
    // Tanpa dua entri ini halaman Antrean QA dapat 404 HTML dari Next, bukan
    // 200 JSON dari Hono — dan tombolnya diam tanpa sebab yang terlihat.
    const daftar = await rewrites();

    expect(daftar).toContainEqual({
      source: "/api/antrean",
      destination: "http://127.0.0.1:9121/api/antrean",
    });
    expect(daftar).toContainEqual({
      source: "/api/antrean/:id/dibuka",
      destination: "http://127.0.0.1:9121/api/antrean/:id/dibuka",
    });
  });

  it("meneruskan /api/kerja dan isi perubahannya ke API loopback", async () => {
    // Tanpa entri /api/kerja/isi, laci rincian dapat 404 HTML dari Next
    // (bukan 404 JSON dari Hono) dan menyimpulkan commitnya belum ditarik.
    const daftar = await rewrites();

    expect(daftar).toContainEqual({
      source: "/api/kerja",
      destination: "http://127.0.0.1:9121/api/kerja",
    });
    expect(daftar).toContainEqual({
      source: "/api/kerja/isi",
      destination: "http://127.0.0.1:9121/api/kerja/isi",
    });
  });

  it("tidak memakai pola liar yang akan menelan /api/auth/*", async () => {
    const sumber = (await rewrites()).map((r) => r.source);

    expect(sumber).not.toContain("/api/:path*");
    expect(sumber.every((s) => s !== "/api/:path*")).toBe(true);
  });

  it("tidak ada sumber rewrite yang dobel", async () => {
    // Entri kembar tidak merusak rute (yang pertama menang), tapi baris kedua
    // jadi bayangan: mengubahnya tidak berefek apa pun dan tidak ada yang error.
    const sumber = (await rewrites()).map((r) => r.source);

    expect(sumber).toEqual([...new Set(sumber)]);
  });

  it("masih meneruskan endpoint dashboard yang sudah dipakai", async () => {
    const sumber = (await rewrites()).map((r) => r.source);

    expect(sumber).toEqual(
      expect.arrayContaining([
        "/api/version",
        "/api/status",
        "/api/runs",
        "/api/active",
        "/api/actions/:path*",
        "/api/releases/:id/approve",
        "/api/releases/:id/reject",
        "/api/releases/:id/promote",
        "/api/releases/:id/rollback",
        "/api/releases/:id/bukti",
        "/api/console",
      ]),
    );
  });
});
