import { randomBytes } from "node:crypto";
import { encode } from "@auth/core/jwt";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "./index";

/**
 * Satu ember untuk semua endpoint membuat kuota habis oleh pembacaan halaman,
 * lalu aksi tulis ikut terkunci - terbalik dari maksud limiter, yang justru
 * menjaga Jenkins dari deploy beruntun. Kontrak yang dijaga: ember baca, scan
 * dan tulis terpisah.
 */
const SECRET = randomBytes(40).toString("hex");
const AUTH = { secret: SECRET, allowed: ["alif"] as const };

let cookieSah: string | undefined;
async function cookie() {
  cookieSah ??= `authjs.session-token=${await encode({
    token: { login: "alif", sub: "1" },
    secret: SECRET,
    salt: "authjs.session-token",
  })}`;
  return cookieSah;
}

function siapkan(jam: { now: number }, buat: typeof createApp = createApp) {
  return buat(
    (async () => ({ ok: true })) as never, // run
    { deploy: async () => ({ ok: true }) } as never, // actions
    async () => ({ data: { developers: [], tanpa_penulis: {}, total_build: 0 } as never, stale: false }), // runs
    AUTH as never, // auth
    async () => ({ data: {} as never, stale: false }), // active
    (async () => ({ status: "belum_dikonfigurasi" })) as never, // sbom
    () => jam.now, // clock
    async () => [], // audit
    (async () => []) as never, // releases
    undefined, // rateLimiter (default: ember tulis)
    undefined, // approvals
    undefined, // rollback
    undefined, // promote
    undefined, // settings
    undefined, // konsol
    undefined, // lingkungan
    async () => ({ data: { generated_at: "", items: [], ringkas: { hari_ini: 0, gagal: 0, versi_naik: 0 } } as never, stale: false }), // notifikasi
    async () => ({ data: { app: "x" } }) as never, // bukti (stub: tes ini soal ember, bukan isi dokumen)
    async () => ({}) as never, // peran
    async () => ({ data: {} as never, stale: false }), // kerja
  );
}

const pukul = async (app: ReturnType<typeof siapkan>, jalur: string) =>
  app.request(`http://localhost${jalur}`, { headers: { cookie: await cookie() } });

/**
 * App dengan batas ember dipatok. Tes di bawah menjaga "ember baca punya
 * dinding sendiri", bukan besar dindingnya: nilai bawaan bebas berubah tanpa
 * membuat kontrak ini merah.
 */
async function siapkanBatas(jam: { now: number }, batas: number) {
  process.env.AUTORE_RATE_LIMIT = String(batas);
  vi.resetModules();
  try {
    const { createApp: buatUji } = await import("./index");
    return siapkan(jam, buatUji);
  } finally {
    delete process.env.AUTORE_RATE_LIMIT;
    vi.resetModules();
  }
}

describe("ember rate limit terpisah", () => {
  it("pembacaan halaman tidak menghabiskan kuota aksi tulis", async () => {
    const jam = { now: 1_000_000 };
    const app = siapkan(jam);

    // Dashboard menganggur: 30 pembacaan notifikasi dalam satu menit.
    for (let i = 0; i < 30; i += 1) {
      expect((await pukul(app, "/api/notifikasi")).status).toBe(200);
    }

    // Aksi tulis masih punya kuota penuh - inilah yang dulu ikut terkunci.
    expect((await pukul(app, "/api/actions/deploy")).status).not.toBe(429);
  });

  it("pembacaan tetap punya batas sendiri", async () => {
    const app = await siapkanBatas({ now: 2_000_000 }, 5);

    for (let i = 0; i < 5; i += 1) {
      expect((await pukul(app, "/api/notifikasi")).status).toBe(200);
    }
    // Ke-6 ditolak: ember baca tetap punya dinding walau nilai bawaannya naik.
    expect((await pukul(app, "/api/notifikasi")).status).toBe(429);
  });

  it("scan SBOM ember paling ketat karena memanggil Trivy", async () => {
    const app = siapkan({ now: 3_000_000 });

    for (let i = 0; i < 5; i += 1) {
      expect((await pukul(app, "/api/sbom/cek")).status).not.toBe(429);
    }
    expect((await pukul(app, "/api/sbom/cek")).status).toBe(429);
    // Pembacaan ringan tidak ikut termakan oleh scan.
    expect((await pukul(app, "/api/notifikasi")).status).toBe(200);
  });

  it("aksi tulis tetap ketat: 10 per menit", async () => {
    const app = siapkan({ now: 4_000_000 });

    for (let i = 0; i < 10; i += 1) {
      expect((await pukul(app, "/api/actions/deploy")).status).not.toBe(429);
    }
    expect((await pukul(app, "/api/actions/deploy")).status).toBe(429);
  });
});

/**
 * Kontrak setelan uji: `AUTORE_RATE_LIMIT` menaikkan SEMUA ember, bukan hanya
 * ember tulis. Suite E2E hermetik memakai satu login untuk ratusan permintaan
 * per menit; kalau ember baca tetap kecil, kuota habis di tengah suite dan
 * halaman yang menyusul - mis. /audit - menerima 429 alih-alih data.
 */
describe("AUTORE_RATE_LIMIT menaikkan semua ember", () => {
  it("ember baca ikut naik, bukan hanya ember tulis", async () => {
    process.env.AUTORE_RATE_LIMIT = "5";
    vi.resetModules();
    try {
      const { createApp: buatUji } = await import("./index");
      const app = siapkan({ now: 5_000_000 }, buatUji);
      for (let i = 0; i < 5; i += 1) {
        expect((await pukul(app, "/api/notifikasi")).status).toBe(200);
      }
      expect((await pukul(app, "/api/notifikasi")).status).toBe(429);
    } finally {
      delete process.env.AUTORE_RATE_LIMIT;
      vi.resetModules();
    }
  });

  /**
   * Halaman bukti rilis adalah pembacaan: satu halaman plus beberapa tab lain
   * sudah melewati 10 permintaan per menit. Saat endpoint ini ikut ember aksi
   * tulis, audit rilis menerima 429 padahal tidak ada tulisan yang terjadi.
   */
  it("bukti rilis dilayani ember baca, bukan ember aksi", async () => {
    const jam = { now: 2_000_000 };
    const app = siapkan(jam);

    const status: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      status.push((await pukul(app, "/api/releases/x:abc:1/bukti?app=x")).status);
    }

    expect(status.filter((s) => s === 429)).toHaveLength(0);
  });
});
