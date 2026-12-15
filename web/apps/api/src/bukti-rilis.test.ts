import { describe, expect, it } from "vitest";

import { getBuktiRilis } from "./bukti-rilis";

/**
 * Fixture event nyata: `isReleaseEvent` menuntut request_id, commit 40 hex,
 * build_number, dan untuk deploy_result: digest 64 hex, health "ok", deployment_id,
 * serta active_before/active_after yang konsisten.
 */
const DIGEST = `sha256:${"a".repeat(64)}`;
const COMMIT = "c1d19ff0381a3961e31bc10c8620438c93b5db76";
const ID_RILIS = `cek-cek:${COMMIT}:76`;

const deploy = (environment: "staging" | "production", actor?: string) => ({
  id: `cek-cek-76-deploy-${environment}`,
  ts: environment === "staging" ? "2026-12-13T10:18:41Z" : "2026-12-13T10:40:41Z",
  kind: "deploy_result",
  app: "cek-cek",
  environment,
  request_id: "req-1",
  commit: COMMIT,
  build_number: 76,
  commit_subject: "chore: naikkan versi",
  versi: "1.0.1",
  digest: DIGEST,
  deployment_id: `dep-cek-cek-${environment}`,
  outcome: "success",
  health: "ok",
  health_url: "http://192.168.0.89:8153/healthz",
  active_before: null,
  active_after: { deployment_id: `dep-cek-cek-${environment}`, digest: DIGEST },
  ...(actor ? { actor } : {}),
});

const STAGING = deploy("staging");
const keluaran = (events: unknown[]): string => JSON.stringify({ version: 1, events });

describe("getBuktiRilis: perjalanan versi", () => {
  const PRODUKSI = deploy("production");
  const APPROVE = {
    id: "cek-cek-76-approved",
    ts: "2026-12-13T10:25:00Z",
    kind: "approved",
    app: "cek-cek",
    environment: "staging",
    request_id: "web-ryusicode",
    commit: COMMIT,
    build_number: 76,
    actor: "ryusicode",
  };

  it("merangkai staging, persetujuan, dan production dari satu versi", async () => {
    const hasil = await getBuktiRilis(
      "cek-cek",
      ID_RILIS,
      "tugure-git-intern",
      async () => keluaran([STAGING, APPROVE, PRODUKSI]),
      async () => [],
      // Production wajib terkonfigurasi, kalau tidak fold menolak deploy production.
      () => ({
        productionTarget: "127.0.0.1:8154",
        productionDeployPort: 8154,
        productionContainerPort: 3000,
      }),
    );

    expect(hasil?.perjalanan?.langkah.map((l) => `${l.lingkungan}:${l.kind}`)).toEqual([
      "staging:deploy_result",
      "staging:approved",
      "production:deploy_result",
    ]);
  });

  it("tetap satu panggilan CLI walau perjalanan butuh event build lain", async () => {
    let panggilan = 0;
    const hasil = await getBuktiRilis(
      "cek-cek",
      ID_RILIS,
      "tugure-git-intern",
      async () => {
        panggilan += 1;
        return keluaran([STAGING, PRODUKSI]);
      },
      async () => [],
      () => ({ productionTarget: null, productionDeployPort: null, productionContainerPort: null }),
    );

    expect(panggilan).toBe(1);
    expect(hasil?.perjalanan?.langkah).toHaveLength(2);
  });
});

describe("getBuktiRilis", () => {
  it("mengembalikan null saat rilis itu tidak ada di ledger", async () => {
    const hasil = await getBuktiRilis(
      "cek-cek",
      `cek-cek:${COMMIT}:99`,
      "tugure-git-intern",
      async () => keluaran([STAGING]),
      async () => [],
    );

    expect(hasil).toBeNull();
  });

  it("tidak mencampur event aplikasi lain", async () => {
    const lain = { ...STAGING, id: "lain-1", app: "lain", commit: "b".repeat(40) };
    const hasil = await getBuktiRilis(
      "cek-cek",
      ID_RILIS,
      "tugure-git-intern",
      async () => keluaran([STAGING, lain]),
      async () => [],
      () => ({ productionTarget: null, productionDeployPort: null, productionContainerPort: null }),
    );

    expect(hasil?.app).toBe("cek-cek");
    expect(hasil?.timeline).toHaveLength(1);
  });

  it("menyusun dokumen dan memakai waktu cetak dari jam yang disuntik", async () => {
    const hasil = await getBuktiRilis(
      "cek-cek",
      ID_RILIS,
      "tugure-git-intern",
      async () => keluaran([STAGING]),
      async () => [],
      () => ({ productionTarget: null, productionDeployPort: null, productionContainerPort: null }),
      () => Date.parse("2026-12-13T12:00:00Z"),
    );

    expect(hasil?.versi).toBe("1.0.1");
    expect(hasil?.build_number).toBe(76);
    expect(hasil?.digest).toBe(DIGEST);
    expect(hasil?.dicetak_oleh).toBe("tugure-git-intern");
    expect(hasil?.cetak_pada).toBe("2026-12-13T12:00:00.000Z");
    expect(hasil?.deploy?.environment).toBe("staging");
  });

  it("meneruskan galat CLI supaya route bisa menjawab 502, bukan mengarang dokumen", async () => {
    await expect(
      getBuktiRilis("cek-cek", ID_RILIS, "tugure-git-intern", async () => {
        throw new Error("autore mati");
      }),
    ).rejects.toThrow("autore mati");
  });
});
