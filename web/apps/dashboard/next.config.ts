import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

/**
 * Versi produk satu sumber: `cli/Cargo.toml`. Dibaca saat build karena
 * `NEXT_PUBLIC_*` di-inline Next ke bundel klien; Environment= di unit
 * systemd tidak berpengaruh pada nilai yang sudah dibakar. Gagal keras
 * kalau berkasnya tak terbaca, supaya versi tidak diam-diam jatuh ke
 * fallback saat berkas hilang.
 */
function versiCli(): string {
  const toml = readFileSync(join(__dirname, "../../../cli/Cargo.toml"), "utf8");
  const cocok = toml.match(/^version\s*=\s*"([^"]+)"/m);
  if (!cocok) throw new Error("versi tidak ditemukan di cli/Cargo.toml");
  return `v${cocok[1]}`;
}

/**
 * Dashboard berbicara ke unit API lewat endpoint ini saja.
 *
 * Daftarnya ditulis satu per satu, **bukan** `/api/:path*`: rewrite itu juga
 * menelan `/api/auth/*`, sehingga callback GitHub diteruskan ke Hono dan
 * dijawab `404 Not Found` — gejalanya "callback 404" padahal route NextAuth-nya
 * ada dan sehat. Apa pun yang bertambah di sini harus lewat daftar ini, jangan
 * kembali ke pola liar.
 */
// Bisa digeser lewat env supaya suite e2e hermetik menyalakan API-nya sendiri
// di port lain tanpa mengubah nilai produksi.
const API_ASAL = process.env.AUTORE_API_ASAL ?? "http://127.0.0.1:9121";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_VERSION: versiCli() },
  // Build e2e memakai direktori keluaran terpisah supaya `.next` milik dashboard
  // live tidak tertimpa saat suite jalan di mesin yang sama.
  distDir: process.env.AUTORE_NEXT_DIST ?? ".next",
  // Paket kontrak dikirim sebagai sumber TypeScript, bukan hasil build.
  transpilePackages: ["@autore/contracts"],
  async rewrites() {
    return [
      { source: "/api/version", destination: `${API_ASAL}/api/version` },
      { source: "/api/status", destination: `${API_ASAL}/api/status` },
      { source: "/api/runs", destination: `${API_ASAL}/api/runs` },
      { source: "/api/kerja", destination: `${API_ASAL}/api/kerja` },
      { source: "/api/kerja/isi", destination: `${API_ASAL}/api/kerja/isi` },
      { source: "/api/antrean", destination: `${API_ASAL}/api/antrean` },
      { source: "/api/antrean/:id/dibuka", destination: `${API_ASAL}/api/antrean/:id/dibuka` },
      { source: "/api/active", destination: `${API_ASAL}/api/active` },
      { source: "/api/actions/:path*", destination: `${API_ASAL}/api/actions/:path*` },
      { source: "/api/sbom/:app", destination: `${API_ASAL}/api/sbom/:app` },
      { source: "/api/audit/log", destination: `${API_ASAL}/api/audit/log` },
      { source: "/api/notifikasi", destination: `${API_ASAL}/api/notifikasi` },
      { source: "/api/notifikasi/dibaca", destination: `${API_ASAL}/api/notifikasi/dibaca` },
      { source: "/api/cabang/:app", destination: `${API_ASAL}/api/cabang/:app` },
      { source: "/api/settings/users", destination: `${API_ASAL}/api/settings/users` },
      { source: "/api/settings/environments", destination: `${API_ASAL}/api/settings/environments` },
      { source: "/api/console", destination: `${API_ASAL}/api/console` },
      { source: "/api/releases", destination: `${API_ASAL}/api/releases` },
      { source: "/api/releases/:id/approve", destination: `${API_ASAL}/api/releases/:id/approve` },
      { source: "/api/releases/:id/reject", destination: `${API_ASAL}/api/releases/:id/reject` },
      { source: "/api/releases/:id/promote", destination: `${API_ASAL}/api/releases/:id/promote` },
      { source: "/api/releases/:id/rollback", destination: `${API_ASAL}/api/releases/:id/rollback` },
      { source: "/api/releases/:id/bukti", destination: `${API_ASAL}/api/releases/:id/bukti` },
      { source: "/api/peran", destination: `${API_ASAL}/api/peran` },
      { source: "/api/peran.docx", destination: `${API_ASAL}/api/peran.docx` },
    ];
  },
};

export default nextConfig;