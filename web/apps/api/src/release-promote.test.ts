import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ReleaseEvent } from "@autore/contracts";
import { lepasSemuaKunci } from "./kunci";
import { hatchPromote } from "./release-promote";
import { jalankanAutore } from "./jalankan-autore";
import type { Identitas } from "./session";

const COMMIT = "a".repeat(40);
const APP = "tes-testing";
const DIGEST_1 = "sha256:" + "1".repeat(64);
const DIGEST_2 = "sha256:" + "2".repeat(64);
const REPO_URL = "https://github.com/MAliffadlan/tes-dari-nol";
const BRANCH = "main";
const orang = (login: string): Identitas => ({
  login,
  nama: login,
  email: `${login}@contoh.test`,
});

/** Ledger di temp dir: tes tidak boleh menyentuh state produksi (~/.autore). */
function ledgerTemp(events: ReleaseEvent[]): string {
  const dir = mkdtempSync(join(tmpdir(), "autore-promote-"));
  const berkas = join(dir, "release-state.json");
  writeFileSync(
    berkas,
    JSON.stringify({ version: 1, events }, null, 2),
    "utf8",
  );
  return berkas;
}

function ev(overrides: Partial<ReleaseEvent> = {}): ReleaseEvent {
  return {
    id: "evt-1",
    ts: "2026-11-14T04:00:00Z",
    kind: "requested",
    app: APP,
    environment: "staging",
    request_id: "req-1",
    commit: COMMIT,
    build_number: 1,
    actor: "operator",
    repo_url: REPO_URL,
    branch: BRANCH,
    ...overrides,
  };
}

function dasar(build: number, digest: string): ReleaseEvent[] {
  return [
    ev({ id: `req-${build}`, kind: "requested", build_number: build }),
    ev({ id: `build-${build}`, kind: "build_started", build_number: build }),
    ev({
      id: `digest-${build}`,
      kind: "digest_verified",
      digest,
      build_number: build,
    }),
    ev({
      id: `deploy-stg-${build}`,
      kind: "deploy_result",
      digest,
      deployment_id: `dep-stg-${build}`,
      outcome: "success",
      health: "ok",
      active_before: null,
      active_after: { deployment_id: `dep-stg-${build}`, digest },
      build_number: build,
    }),
  ];
}

/** Release lolos staging (staging_sehat), belum di-approve. */
function menunggu(build: number, digest: string): ReleaseEvent[] {
  return dasar(build, digest);
}

function disetujui(build: number, digest: string): ReleaseEvent[] {
  return [
    ...dasar(build, digest),
    ev({
      id: `approve-${build}`,
      kind: "approved",
      build_number: build,
      actor: "sari",
    }),
  ];
}

type Panggilan = { bin: string; args: string[] };

function handler(
  events: ReleaseEvent[],
  panggilan: Panggilan[] = [],
  code = 0,
) {
  const berkas = ledgerTemp(events);
  return {
    berkas,
    panggilan,
    hatch: hatchPromote({
      ledger: berkas,
      bin: "autore",
      spawn: async (bin, args) => {
        panggilan.push({ bin, args });
        return { code, stderr: code === 0 ? "" : "boom" };
      },
    }),
  };
}

describe("handler promosi production", () => {
  it("R40 menolak release yang tidak ada (404)", async () => {
    const h = handler(disetujui(1, DIGEST_1));
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:9`, orang("budi"));
      expect(hasil).toMatchObject({ ok: false, status: 404 });
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R41 menolak release yang belum disetujui (409) tanpa memicu job", async () => {
    const h = handler(menunggu(1, DIGEST_1));
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(hasil).toMatchObject({ ok: false, status: 409 });
      expect(h.panggilan).toHaveLength(0);
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R42 release disetujui memicu job promosi dengan digest staging aktif", async () => {
    const h = handler(disetujui(1, DIGEST_1));
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(hasil).toMatchObject({
        ok: true,
        status: 202,
        job: `${APP}-promote`,
        environment: "production",
        release_id: `${APP}:${COMMIT}:1`,
        digest: DIGEST_1,
      });
      expect(h.panggilan).toHaveLength(1);
      expect(h.panggilan[0].args).toEqual([
        "release",
        "trigger-promote",
        "--job",
        `${APP}-promote`,
        "--app",
        APP,
        "--digest",
        DIGEST_1,
        "--release-id",
        `${APP}:${COMMIT}:1`,
        "--build",
        "1",
        "--actor",
        "budi",
        "--container-port",
        "8080",
        "--deploy-port",
        "8154",
        "--health-path",
        "/health",
      ]);
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R43 memakai path health deployment staging untuk promosi", async () => {
    const events = disetujui(1, DIGEST_1).map((event) =>
      event.kind === "deploy_result"
        ? { ...event, health_url: "http://127.0.0.1:8314/actuator/health" }
        : event,
    );
    const h = handler(events);
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(hasil).toMatchObject({ ok: true, status: 202 });
      const args = h.panggilan[0].args;
      const posisi = args.indexOf("--health-path");
      expect(posisi).toBeGreaterThan(-1);
      expect(args[posisi + 1]).toBe("/actuator/health");
    } finally {
      lepasSemuaKunci();
    }
  });

  it.each<[string, string]>([
    ["URL akar", "http://127.0.0.1:8314/"],
    ["bukan URL", "bukan-url"],
  ])(
    "R43 menolak path health rilis yang tidak sah (%s) tanpa memicu job",
    async (_nama, healthUrl) => {
      const events = disetujui(1, DIGEST_1).map((event) =>
        event.kind === "deploy_result" ? { ...event, health_url: healthUrl } : event,
      );
      const h = handler(events);
      try {
        const hasil = await h.hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
        expect(hasil).toMatchObject({ ok: false, status: 409 });
        expect(h.panggilan).toHaveLength(0);
      } finally {
        lepasSemuaKunci();
      }
    },
  );

  it.each<[string, Partial<ReleaseEvent>]>([
    ["source metadata hilang", { repo_url: undefined, branch: undefined }],
    [
      "metadata mengarah ke repo aplikasi",
      { repo_url: REPO_URL, branch: BRANCH },
    ],
  ])(
    "R42 promosi tidak bergantung metadata repo release (%s)",
    async (_kasus, overrides) => {
      const h = handler(
        disetujui(1, DIGEST_1).map((event) => ({ ...event, ...overrides })),
      );
      try {
        const hasil = await h.hatch.promote(
          `${APP}:${COMMIT}:1`,
          orang("budi"),
        );
        expect(hasil).toMatchObject({ ok: true, status: 202 });
        expect(h.panggilan).toHaveLength(1);
        expect(h.panggilan[0].args).not.toContain("--git-url");
        expect(h.panggilan[0].args).not.toContain("--branch");
      } finally {
        lepasSemuaKunci();
      }
    },
  );

  it("R48 menolak promosi bila container_port production belum dikonfigurasi (409)", async () => {
    const h = handler(disetujui(1, DIGEST_1));
    const hatch = hatchPromote({
      ledger: h.berkas,
      bin: "autore",
      spawn: async (bin, args) => {
        h.panggilan.push({ bin, args });
        return { code: 0, stderr: "" };
      },
      lingkungan: () => ({
        productionTarget: "127.0.0.1:8154",
        productionDeployPort: 8154,
        productionContainerPort: null,
      }),
    });
    try {
      const hasil = await hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(hasil).toMatchObject({ ok: false, status: 409 });
      expect(h.panggilan).toHaveLength(0);
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R43 menolak bila staging aktif sudah bukan digest release (409)", async () => {
    const h = handler([...disetujui(1, DIGEST_2), ...dasar(2, DIGEST_1)]);
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(hasil).toMatchObject({ ok: false, status: 409 });
      expect(h.panggilan).toHaveLength(0);
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R44 menolak promosi bila production sudah memakai digest yang sama (409)", async () => {
    const produksi: ReleaseEvent[] = [
      ...disetujui(1, DIGEST_2),
      ev({
        id: "deploy-prod-1",
        kind: "deploy_result",
        environment: "production",
        digest: DIGEST_2,
        deployment_id: "dep-prod-1",
        outcome: "success",
        active_before: null,
        active_after: { deployment_id: "dep-prod-1", digest: DIGEST_2 },
        build_number: 1,
        health: "ok",
      }),
    ];
    const h = handler([...produksi, ...disetujui(2, DIGEST_2)]);
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:2`, orang("budi"));
      expect(hasil).toMatchObject({ ok: false, status: 409 });
      expect(h.panggilan).toHaveLength(0);
    } finally {
      lepasSemuaKunci();
    }
  });

  /** Production dengan release berversi yang sudah aktif. */
  function productionVersi(
    build: number,
    digest: string,
    versi: string | undefined,
  ): ReleaseEvent[] {
    return [
      ...disetujui(build, digest).map((item) => ({ ...item, versi })),
      ev({
        id: `deploy-prod-${build}`,
        kind: "deploy_result",
        environment: "production",
        digest,
        deployment_id: `dep-prod-${build}`,
        outcome: "success",
        active_before: null,
        active_after: { deployment_id: `dep-prod-${build}`, digest },
        build_number: build,
        health: "ok",
        versi,
      }),
    ];
  }

  it("R49 menolak promosi bila versi sama dengan production aktif (409)", async () => {
    const h = handler([
      ...productionVersi(1, DIGEST_2, "1.0.0"),
      ...disetujui(2, DIGEST_1).map((item) => ({ ...item, versi: "1.0.0" })),
    ]);
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:2`, orang("budi"));
      expect(hasil).toMatchObject({ ok: false, status: 409 });
      expect(hasil.ok === false && hasil.error).toContain("1.0.0");
      expect(h.panggilan).toHaveLength(0);
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R50 meloloskan promosi bila versi naik dari production aktif", async () => {
    const h = handler([
      ...productionVersi(1, DIGEST_2, "1.0.0"),
      ...disetujui(2, DIGEST_1).map((item) => ({ ...item, versi: "1.1.0" })),
    ]);
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:2`, orang("budi"));
      expect(hasil).toMatchObject({ ok: true, status: 202 });
      expect(h.panggilan).toHaveLength(1);
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R51 release tanpa versi tetap boleh promosi (gerbang versi tidak memblokir)", async () => {
    const h = handler([
      ...productionVersi(1, DIGEST_2, "1.0.0"),
      ...disetujui(2, DIGEST_1),
    ]);
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:2`, orang("budi"));
      expect(hasil).toMatchObject({ ok: true, status: 202 });
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R45 kegagalan CLI jadi 502 dan tidak ada klaim sukses", async () => {
    const h = handler(disetujui(1, DIGEST_1), [], 1);
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(hasil).toMatchObject({ ok: false, status: 502 });
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R46 promosi kedua saat kunci aplikasi masih dipegang ditolak (409)", async () => {
    const h = handler(disetujui(1, DIGEST_1));
    const tahan = handler(disetujui(1, DIGEST_1));
    try {
      const pertama = h.hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      const kedua = await tahan.hatch.promote(
        `${APP}:${COMMIT}:1`,
        orang("budi"),
      );
      expect(kedua).toMatchObject({ ok: false, status: 409 });
      await pertama;
    } finally {
      lepasSemuaKunci();
    }
  });

  it("R47 promotor yang sama dengan penyetuju ditolak (403) tanpa memicu job", async () => {
    const h = handler(disetujui(1, DIGEST_1));
    try {
      const hasil = await h.hatch.promote(`${APP}:${COMMIT}:1`, orang("SARI"));
      expect(hasil).toMatchObject({ ok: false, status: 403 });
      expect(h.panggilan).toHaveLength(0);
    } finally {
      lepasSemuaKunci();
    }
  });
});

describe("jejak audit promosi", () => {
  it("promote sukses menulis audit production atas nama pelaku", async () => {
    const berkas = ledgerTemp(disetujui(1, DIGEST_1));
    const audit = vi.fn();
    const hatch = hatchPromote({
      ledger: berkas,
      bin: "autore",
      spawn: async () => ({ code: 0, stderr: "" }),
      audit,
    });
    try {
      const hasil = await hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(hasil).toMatchObject({ ok: true, status: 202 });
      expect(audit).toHaveBeenCalledTimes(1);
      expect(audit.mock.calls[0][0]).toMatchObject({
        login: "budi",
        email: "budi@contoh.test",
        action: "promote",
        target: APP,
        lingkungan: "production",
        exit: 0,
        // Penyetuju datang dari ledger (`approved_by`), pelaku dari sesi: dua nama
        // inilah yang ditampilkan berdampingan di dashboard.
        penyetuju: "sari",
        versi: "",
      });
    } finally {
      lepasSemuaKunci();
    }
  });

  it("promote mencatat versi rilis dari ledger", async () => {
    const berkas = ledgerTemp(disetujui(1, DIGEST_1).map((item) => ({ ...item, versi: "1.0.1" })));
    const audit = vi.fn();
    const hatch = hatchPromote({
      ledger: berkas,
      bin: "autore",
      spawn: async () => ({ code: 0, stderr: "" }),
      audit,
    });
    try {
      await hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(audit.mock.calls[0][0]).toMatchObject({ versi: "1.0.1", penyetuju: "sari", login: "budi" });
    } finally {
      lepasSemuaKunci();
    }
  });

  it("promote yang gagal memicu job tetap tercatat dengan exit bukan nol", async () => {
    const berkas = ledgerTemp(disetujui(1, DIGEST_1));
    const audit = vi.fn();
    const hatch = hatchPromote({
      ledger: berkas,
      bin: "autore",
      spawn: async () => ({ code: 7, stderr: "jenkins mati" }),
      audit,
    });
    try {
      const hasil = await hatch.promote(`${APP}:${COMMIT}:1`, orang("budi"));
      expect(hasil).toMatchObject({ ok: false, status: 502 });
      expect(audit).toHaveBeenCalledTimes(1);
      expect(audit.mock.calls[0][0]).toMatchObject({
        action: "promote",
        target: APP,
        lingkungan: "production",
        exit: 7,
        penyetuju: "sari",
      });
    } finally {
      lepasSemuaKunci();
    }
  });
});

describe("jalankanAutore", () => {
  it("proses CLI yang menggantung dibunuh setelah batas waktu (kode 124)", async () => {
    const mulai = Date.now();
    const hasil = await jalankanAutore(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], 120);
    expect(hasil.code).toBe(124);
    expect(Date.now() - mulai).toBeLessThan(5_000);
  });

  it("proses yang selesai cepat tetap memakai exit code aslinya", async () => {
    const hasil = await jalankanAutore(process.execPath, ["-e", "process.exit(3)"], 5_000);
    expect(hasil.code).toBe(3);
  });
});
