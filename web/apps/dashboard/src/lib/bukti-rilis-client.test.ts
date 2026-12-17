import {
  susunBuktiRilis,
  type BuktiRilis,
  type Release,
  type ReleaseEvent,
} from "@autore/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { alamatBukti, fetchBuktiRilis } from "./bukti-rilis-client";

const DIGEST = `sha256:${"a".repeat(64)}`;
const COMMIT = "c1d19ff0381a3961e31bc10c8620438c93b5db76";
const ID_RILIS = `cek-cek:${COMMIT}:76`;

const release: Release = {
  id: ID_RILIS,
  application_id: "cek-cek",
  commit_sha: COMMIT,
  image_digest: DIGEST,
  status: "aktif",
  approved_by: "ryusicode",
  alasan: null,
  catatan: null,
  dibuat_oleh: "maliffadlan",
  dibuat_pada: "2026-12-13T10:10:00Z",
  commit_subject: "chore: naikkan versi",
  branch: "main",
  repo_url: "https://github.com/tugure-git-intern/cek-cek",
  versi: "1.0.0",
  menunggu_sejak: "2026-12-13T10:20:00Z",
};

const deploy: ReleaseEvent = {
  id: "cek-cek-76-deploy-staging",
  ts: "2026-12-13T10:18:41Z",
  kind: "deploy_result",
  app: "cek-cek",
  environment: "staging",
  request_id: "req-1",
  commit: COMMIT,
  build_number: 76,
  versi: "1.0.1",
  digest: DIGEST,
  deployment_id: "dep-staging",
  outcome: "success",
  health: "ok",
  health_url: "http://192.168.0.89:8153/healthz",
  active_before: null,
  active_after: { deployment_id: "dep-staging", digest: DIGEST },
};

const bukti: BuktiRilis = susunBuktiRilis({
  release,
  events: [deploy],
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

describe("alamatBukti", () => {
  it("membuat alamat dengan id rilis ter-encode dan app sebagai kueri", () => {
    expect(alamatBukti("cek-cek", ID_RILIS)).toBe(
      `/api/releases/cek-cek%3A${COMMIT}%3A76/bukti?app=cek-cek`,
    );
  });
});

describe("fetchBuktiRilis", () => {
  it("membuka amplop { data, stale } sebelum validasi kontrak", async () => {
    balas({ data: bukti, stale: false });

    await expect(fetchBuktiRilis("cek-cek", ID_RILIS)).resolves.toEqual({
      jenis: "ada",
      bukti,
    });
  });

  it("menganggap 404 sebagai rilis yang tidak ada, bukan galat", async () => {
    balas({ error: "rilis tidak ditemukan" }, 404);

    await expect(fetchBuktiRilis("cek-cek", ID_RILIS)).resolves.toEqual({ jenis: "tidak-ada" });
  });

  it("melaporkan galat server apa adanya", async () => {
    balas({ error: "gagal menyusun" }, 502);

    await expect(fetchBuktiRilis("cek-cek", ID_RILIS)).resolves.toEqual({
      jenis: "gagal",
      pesan: "gagal menyusun",
    });
  });

  it("menandai payload yang tidak sesuai kontrak sebagai gagal, bukan merender sampah", async () => {
    balas({ data: { app: "cek-cek" }, stale: false });

    const hasil = await fetchBuktiRilis("cek-cek", ID_RILIS);
    expect(hasil.jenis).toBe("gagal");
    expect(hasil.jenis === "gagal" ? hasil.pesan : "").toContain("invalid Autore bukti rilis payload");
  });

  it("menangkap kegagalan jaringan tanpa melempar ke pemanggil", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("gagal jaringan");
      }),
    );

    await expect(fetchBuktiRilis("cek-cek", ID_RILIS)).resolves.toEqual({
      jenis: "gagal",
      pesan: null,
    });
  });
});

describe("sebab gagal dari server", () => {
  it("badan non-JSON jatuh ke kode HTTP", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 502 })));

    await expect(fetchBuktiRilis("cek-cek", ID_RILIS)).resolves.toEqual({
      jenis: "gagal",
      pesan: "HTTP 502",
    });
  });

  it("kuota habis terbaca sebabnya, bukan cuma kodenya", async () => {
    balas({ error: "Terlalu banyak permintaan (maksimal 120 aksi per menit). Silakan tunggu sebentar." }, 429);

    await expect(fetchBuktiRilis("cek-cek", ID_RILIS)).resolves.toEqual({
      jenis: "gagal",
      pesan: "Terlalu banyak permintaan (maksimal 120 aksi per menit). Silakan tunggu sebentar.",
    });
  });
});
