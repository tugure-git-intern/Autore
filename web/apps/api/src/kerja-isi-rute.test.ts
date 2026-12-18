import { randomBytes } from "node:crypto";
import { encode } from "@auth/core/jwt";
import { describe, expect, it, vi } from "vitest";
import type { IsiPerubahan } from "@autore/contracts";

import { createApp } from "./index";

/**
 * `/api/kerja/isi` membaca salinan repo di workspace, jadi nama aplikasi dari
 * query dipakai menyusun jalur: satu `../` cukup untuk keluar dari workspace.
 * Kontrak yang dijaga di sini: bentuk namanya disaring, aplikasi wajib ada di
 * daftar hidup, sha wajib berbentuk sha, dan tiap permintaan makan satu jatah
 * ember baca — bukan dua.
 */
const SECRET = randomBytes(40).toString("hex");
const AUTH = { secret: SECRET, allowed: ["alif"] as const };
const SHA = "3e73cc77faa605c6eb72a6d77d8186b503e377ac";

/** Satu aplikasi hidup, seperti yang dibaca `autore status --json`. */
const STATUS = JSON.stringify({
  system_status: "idle",
  infra: { jenkins: "active", nexus: "active" },
  stats: { total_apps: 1, running_containers: 0 },
  repository_health: { score_percent: 0, total_repos: 1, gold: 0, silver: 0, bronze: 1 },
  applications: [
    { id: "cek", name: "cek", status: "unknown", last_build: "", commit_sha: "", security_issues: 0, deployed: false },
  ],
  latest_pipeline: {
    status: "idle",
    failure_reason: "",
    stages: [],
    security_summary: "",
    commit_sha: "",
    author: "",
    raw_log: [],
  },
});

async function cookie(): Promise<string> {
  const token = await encode({
    token: { login: "alif", sub: "1" },
    secret: SECRET,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${token}`;
}

const ISI: IsiPerubahan = {
  sha: SHA,
  teks: "diff --git a/VERSION b/VERSION\n--- a/VERSION\n+++ b/VERSION\n@@ -1 +1 @@\n-1.0.0\n+1.0.1\n",
  dipotong: false,
};

/**
 * Aplikasi uji. Argumen `createApp` posisional, jadi yang tidak dipakai tes ini
 * dibiarkan `undefined` (defaultnya); yang disuntik hanya jam, status, dan
 * pembaca isi perubahannya supaya tak ada proses git nyata yang dijalankan.
 */
function siapkan(
  isiKerja: (app: string, sha: string, path?: string) => Promise<IsiPerubahan | null>,
  jam = { now: 1_000_000 },
  buat: typeof createApp = createApp,
) {
  return buat(
    async () => STATUS, // run: `autore status --json`
    undefined, // actions
    undefined, // runs
    AUTH as never, // auth
    undefined, // active
    undefined, // sbom
    () => jam.now, // clock
    undefined, // audit
    undefined, // releases
    undefined, // rateLimiter
    undefined, // approvals
    undefined, // rollback
    undefined, // promote
    undefined, // settings
    undefined, // konsol
    undefined, // lingkungan
    undefined, // notifikasi
    undefined, // bukti
    undefined, // peran
    undefined, // kerja
    undefined, // cabang
    undefined, // antrean
    undefined, // tandaiAntreanDibuka
    isiKerja, // isiKerja
  );
}

/**
 * App dengan batas ember dipatok. Yang dijaga tes di bawah: satu permintaan
 * memakan tepat satu jatah, bukan besar tiap jatah.
 */
async function siapkanBatas(
  isiKerja: (app: string, sha: string, path?: string) => Promise<IsiPerubahan | null>,
  jam: { now: number },
  batas: number,
) {
  process.env.AUTORE_RATE_LIMIT = String(batas);
  vi.resetModules();
  try {
    const { createApp: buatUji } = await import("./index");
    return siapkan(isiKerja, jam, buatUji);
  } finally {
    delete process.env.AUTORE_RATE_LIMIT;
    vi.resetModules();
  }
}

const ambil = async (
  app: ReturnType<typeof siapkan>,
  jalur: string,
  denganSesi = true,
): Promise<Response> =>
  app.request(`http://localhost${jalur}`, {
    headers: denganSesi ? { cookie: await cookie() } : {},
  });

describe("GET /api/kerja/isi", () => {
  it("menolak permintaan tanpa sesi sebelum handler jalan", async () => {
    const isiKerja = vi.fn(async () => ISI);
    const res = await ambil(siapkan(isiKerja), `/api/kerja/isi?app=cek&sha=${SHA}`, false);
    // 401 = belum ada sesi; role yang kurang dijawab 403 (lihat tes sesi).
    expect(res.status).toBe(401);
    expect(isiKerja).not.toHaveBeenCalled();
  });

  it("menolak nama aplikasi yang bisa keluar dari workspace", async () => {
    const isiKerja = vi.fn(async () => ISI);
    const app = siapkan(isiKerja);
    for (const jahat of ["..%2F..%2Fetc", "cek%2F..%2F..%2Fetc", "", "cek%00"]) {
      const res = await ambil(app, `/api/kerja/isi?app=${jahat}&sha=${SHA}`);
      expect(res.status).toBe(400);
    }
    expect(isiKerja).not.toHaveBeenCalled();
  });

  it("menolak sha yang bukan bentuk sha", async () => {
    const isiKerja = vi.fn(async () => ISI);
    const app = siapkan(isiKerja);
    for (const jahat of ["", "HEAD", "abc", "3e73cc7;rm -rf /", "z".repeat(40)]) {
      const res = await ambil(app, `/api/kerja/isi?app=cek&sha=${encodeURIComponent(jahat)}`);
      expect(res.status).toBe(400);
    }
    expect(isiKerja).not.toHaveBeenCalled();
  });

  it("aplikasi yang tidak ada di daftar hidup dijawab 404", async () => {
    const isiKerja = vi.fn(async () => ISI);
    const res = await ambil(siapkan(isiKerja), `/api/kerja/isi?app=hantu&sha=${SHA}`);
    expect(res.status).toBe(404);
    expect(isiKerja).not.toHaveBeenCalled();
  });

  it("mengembalikan isi perubahannya, tidak di-cache browser", async () => {
    const res = await ambil(siapkan(async () => ISI), `/api/kerja/isi?app=cek&sha=${SHA}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: ISI, stale: false });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("commit yang tidak ada di salinan repo dijawab 404, bukan teks kosong", async () => {
    const res = await ambil(siapkan(async () => null), `/api/kerja/isi?app=cek&sha=${SHA}`);
    expect(res.status).toBe(404);
  });

  it("git yang gagal dijawab 502, bukan halaman galat", async () => {
    const res = await ambil(
      siapkan(async () => {
        throw new Error("fatal: not a git repository");
      }),
      `/api/kerja/isi?app=cek&sha=${SHA}`,
    );
    expect(res.status).toBe(502);
  });

  it("satu permintaan makan satu jatah ember baca, bukan dua", async () => {
    // Batas 3: kalau satu permintaan memakan dua jatah, permintaan kedua sudah
    // ditolak dan tes ini merah.
    const app = await siapkanBatas(async () => ISI, { now: 2_000_000 }, 3);
    for (let i = 0; i < 3; i += 1) {
      expect((await ambil(app, `/api/kerja/isi?app=cek&sha=${SHA}`)).status).toBe(200);
    }
    expect((await ambil(app, `/api/kerja/isi?app=cek&sha=${SHA}`)).status).toBe(429);
  });

  it("meneruskan path ke pembaca isi", async () => {
    const isiKerja = vi.fn(async () => ISI);
    const res = await ambil(
      siapkan(isiKerja),
      `/api/kerja/isi?app=cek&sha=${SHA}&path=${encodeURIComponent("berkas-uji/uji-01.md")}`,
    );
    expect(res.status).toBe(200);
    expect(isiKerja).toHaveBeenCalledWith("cek", SHA, "berkas-uji/uji-01.md");
  });

  it("tanpa path tetap memanggil pembaca tanpa path", async () => {
    const isiKerja = vi.fn(async () => ISI);
    await ambil(siapkan(isiKerja), `/api/kerja/isi?app=cek&sha=${SHA}`);
    expect(isiKerja).toHaveBeenCalledWith("cek", SHA, undefined);
  });

  it("menolak path yang memuat baris baru, NUL, atau kepanjangan", async () => {
    const isiKerja = vi.fn(async () => ISI);
    const app = siapkan(isiKerja);
    for (const jahat of ["a%0Ab", "a%00b", "a".repeat(1025)]) {
      const res = await ambil(app, `/api/kerja/isi?app=cek&sha=${SHA}&path=${jahat}`);
      expect(res.status).toBe(400);
    }
    expect(isiKerja).not.toHaveBeenCalled();
  });
});

