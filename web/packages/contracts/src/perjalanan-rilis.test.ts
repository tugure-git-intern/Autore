import { describe, expect, it } from "vitest";

import { PELAKU_TIDAK_TERCATAT } from "./pelaku-audit";
import { isPerjalananRilis, susunPerjalananRilis } from "./perjalanan-rilis";
import type { ReleaseEvent } from "./release-events";

const COMMIT = "829d4e01fbd60268c45edccdb77a5ba5e40cb0f2";
const DIGEST = `sha256:${"a".repeat(64)}`;

const event = (
  ubah: Partial<ReleaseEvent> & Pick<ReleaseEvent, "id" | "ts" | "kind">,
): ReleaseEvent => ({
  app: "cek-cek",
  environment: "staging",
  request_id: "web-ryusicode",
  commit: COMMIT,
  build_number: 2,
  ...ubah,
});

// Bentuk nyata dari ledger Des: staging sehat, lalu approve (tanpa `versi`,
// karena ditulis sebelum gerbang versi ada), lalu promosi production.
const STAGING = event({
  id: "cek-cek-2-deploy-staging",
  ts: "2026-12-07T03:30:00Z",
  kind: "deploy_result",
  versi: "1.0.1",
  outcome: "success",
  digest: DIGEST,
  deployment_id: "cek-cek-2",
});

const APPROVE = event({
  id: "cek-cek-2-approved",
  ts: "2026-12-07T03:39:41Z",
  kind: "approved",
  actor: "ryusicode",
});

const PRODUKSI = event({
  id: "cek-cek-2-deploy-production",
  ts: "2026-12-09T16:11:53Z",
  kind: "deploy_result",
  environment: "production",
  versi: "1.0.1",
  outcome: "success",
  digest: DIGEST,
  deployment_id: "cek-cek-2",
});

describe("susunPerjalananRilis", () => {
  it("merangkai staging, persetujuan, lalu production sesuai waktu", () => {
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [PRODUKSI, APPROVE, STAGING],
      audit: [],
    });

    expect(hasil).not.toBeNull();
    expect(hasil!.langkah.map((l) => `${l.lingkungan}:${l.kind}`)).toEqual([
      "staging:deploy_result",
      "staging:approved",
      "production:deploy_result",
    ]);
    expect(hasil!.langkah[1]!.pelaku).toBe("ryusicode");
  });

  it("versi yang baru di staging tidak punya langkah production", () => {
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [STAGING],
      audit: [],
    });

    expect(hasil!.langkah.map((l) => l.lingkungan)).toEqual(["staging"]);
  });

  it("build yang sama dilaporkan dua kali jadi satu langkah", () => {
    const ulang = { ...STAGING, ts: "2026-12-07T03:31:00Z" };
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [STAGING, ulang],
      audit: [],
    });

    expect(hasil!.langkah).toHaveLength(1);
    expect(hasil!.langkah_total).toBe(1);
  });

  it("build sukses mencatat percobaan ulang setelah build gagal sebelumnya", () => {
    const gagal = event({
      id: "cek-cek-94-build_failed",
      ts: "2026-12-14T04:21:36Z",
      kind: "build_failed",
      versi: "1.0.1",
      build_number: 94,
      error: "8. Verify Checksums",
    });
    const sukses = event({
      id: "cek-cek-130-deploy-staging",
      ts: "2026-12-15T19:22:54Z",
      kind: "deploy_result",
      versi: "1.0.1",
      outcome: "success",
      build_number: 130,
      digest: DIGEST,
      deployment_id: "cek-cek-130",
    });

    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [gagal, sukses],
      audit: [],
    });

    const langkahSukses = hasil!.langkah.find((l) => l.kind === "deploy_result")!;
    expect(langkahSukses.ulangan).toEqual({ build_number: 94, tahap: "8. Verify Checksums" });
  });

  it("build sukses sebelum kegagalan tidak dicap percobaan ulang", () => {
    const sukses = event({
      id: "cek-cek-70-deploy-staging",
      ts: "2026-12-13T02:00:00Z",
      kind: "deploy_result",
      versi: "1.0.1",
      outcome: "success",
      build_number: 70,
      digest: DIGEST,
    });
    const gagal = event({
      id: "cek-cek-94-build_failed",
      ts: "2026-12-14T04:21:36Z",
      kind: "build_failed",
      versi: "1.0.1",
      build_number: 94,
      error: "8. Verify Checksums",
    });

    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [sukses, gagal],
      audit: [],
    });

    const langkahSukses = hasil!.langkah.find((l) => l.kind === "deploy_result")!;
    expect(langkahSukses.ulangan).toBeUndefined();
  });

  it("deploy yang sama ke lingkungan yang sama diringkas, build terakhir menang", () => {
    const lebihBaru = { ...STAGING, ts: "2026-12-09T15:43:34Z", build_number: 50 };
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [STAGING, lebihBaru],
      audit: [],
    });

    expect(hasil!.langkah).toHaveLength(1);
    expect(hasil!.langkah[0]!.build_number).toBe(50);
    expect(hasil!.langkah_total).toBe(1);
  });

  it("dua approval tetap dua langkah walau build-nya sama", () => {
    const kedua = { ...APPROVE, id: "cek-cek-2-approved-2", actor: "maliffadlan2", ts: "2026-12-07T03:45:00Z" };
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [APPROVE, kedua],
      audit: [],
    });

    expect(hasil!.langkah.map((l) => l.pelaku)).toEqual(["ryusicode", "maliffadlan2"]);
  });

  it("rilis tanpa versi dikelompokkan per commit, bukan mencampur commit lain", () => {
    const lain = { ...STAGING, commit: "f".repeat(40), versi: undefined };
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "", commit: COMMIT },
      events: [{ ...STAGING, versi: undefined }, lain],
      audit: [],
    });

    expect(hasil!.langkah).toHaveLength(1);
    expect(hasil!.commit).toBe(COMMIT);
  });

  it("pelaku diambil dari catatan audit saat ledger tidak merekam actor", () => {
    const tanpaActor = { ...APPROVE, actor: undefined };
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [tanpaActor],
      audit: [
        {
          ts: "2026-12-07T03:39:41.239Z",
          login: "ryusicode",
          action: "approve",
          target: "cek-cek",
          lingkungan: "staging",
        },
      ],
    });

    expect(hasil!.langkah[0]!.pelaku).toBe("ryusicode");
  });

  it("pelaku yang benar-benar tidak ada ditulis apa adanya, tidak ditebak", () => {
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [{ ...APPROVE, actor: undefined }],
      audit: [],
    });

    expect(hasil!.langkah[0]!.pelaku).toBe(PELAKU_TIDAK_TERCATAT);
  });

  it("aplikasi lain tidak ikut terbawa", () => {
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [STAGING, { ...PRODUKSI, app: "aplikasi-lain" }],
      audit: [],
    });

    expect(hasil!.langkah.map((l) => l.lingkungan)).toEqual(["staging"]);
  });

  it("rollback tampil sebagai langkah sendiri, langkah sebelumnya tetap ada", () => {
    const rollback = event({
      id: "cek-cek-2-rollback",
      ts: "2026-12-09T17:00:00Z",
      kind: "deploy_result",
      environment: "production",
      versi: "1.0.1",
      outcome: "rolled_back",
      error: "kembali ke versi sebelumnya",
    });
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [STAGING, PRODUKSI, rollback],
      audit: [],
    });

    expect(hasil!.langkah.map((l) => l.outcome)).toEqual(["success", "success", "rolled_back"]);
    expect(hasil!.langkah[2]!.catatan).toBe("kembali ke versi sebelumnya");
  });

  it("tanpa versi maupun commit tidak mengarang perjalanan", () => {
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "", commit: "" },
      events: [STAGING],
      audit: [],
    });

    expect(hasil).toBeNull();
  });

  it("validator menerima hasil sendiri dan menolak bentuk asing", () => {
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [STAGING],
      audit: [],
    });

    expect(isPerjalananRilis(hasil)).toBe(true);
    expect(isPerjalananRilis({ app: "cek-cek", versi: "1.0.1" })).toBe(false);
    expect(isPerjalananRilis(null)).toBe(false);
  });
});
describe("catatan persetujuan di perjalanan rilis", () => {
  it("menampilkan catatan penyetuju sebagai catatan langkah", () => {
    const disetujui = { ...APPROVE, catatan: "Sudah dicek: diff dan hasil scan aman." };
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [STAGING, disetujui, PRODUKSI],
      audit: [],
    });

    expect(hasil!.langkah[1]!.catatan).toBe("Sudah dicek: diff dan hasil scan aman.");
  });

  it("approval lama tanpa catatan tetap tampil sebagai langkah tanpa catatan", () => {
    const hasil = susunPerjalananRilis({
      app: "cek-cek",
      kunci: { versi: "1.0.1", commit: COMMIT },
      events: [STAGING, APPROVE, PRODUKSI],
      audit: [],
    });

    expect(hasil!.langkah[1]!.catatan).toBe("");
  });
});
