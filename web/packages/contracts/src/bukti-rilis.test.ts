import { describe, expect, it } from "vitest";

import type { ReleaseEvent } from "./release-events";
import type { Release } from "./releases";
import {
  BATAS_TIMELINE,
  PELAKU_TIDAK_TERCATAT,
  ringkasEvent,
  susunBuktiRilis,
  validateBuktiRilis,
} from "./bukti-rilis";

const DIGEST = `sha256:${"a".repeat(64)}`;
const COMMIT = "c1d19ff0381a3961e31bc10c8620438c93b5db76";
const ID_RILIS = `cek-cek:${COMMIT}:76`;

const event = (
  ubah: Partial<ReleaseEvent> & Pick<ReleaseEvent, "id" | "ts" | "kind">,
): ReleaseEvent => ({
  app: "cek-cek",
  environment: "staging",
  request_id: "req-1",
  commit: COMMIT,
  build_number: 76,
  ...ubah,
});

const staging = event({
  id: "cek-cek-76-deploy-staging",
  ts: "2026-12-13T10:18:41Z",
  kind: "deploy_result",
  versi: "1.0.1",
  digest: DIGEST,
  deployment_id: "dep-staging",
  outcome: "success",
  health: "ok",
  health_url: "http://192.168.0.89:8153/healthz",
  active_before: null,
  active_after: { deployment_id: "dep-staging", digest: DIGEST },
});

const promosi = event({
  id: "cek-cek-76-deploy-production",
  ts: "2026-12-13T11:05:00Z",
  kind: "deploy_result",
  environment: "production",
  versi: "1.0.1",
  digest: DIGEST,
  deployment_id: "dep-production",
  outcome: "success",
  health: "ok",
  active_before: null,
  active_after: { deployment_id: "dep-production", digest: DIGEST },
});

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
  versi: null,
  repo_url: "https://github.com/tugure-git-intern/cek-cek",
  menunggu_sejak: "2026-12-13T10:20:00Z",
};

const waktuCetak = "2026-12-13T12:00:00.000Z";

describe("susunBuktiRilis", () => {
  it("mengisi identitas dari release dan versi dari event", () => {
    const bukti = susunBuktiRilis({
      release,
      events: [staging],
      audit: [],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    expect(bukti.app).toBe("cek-cek");
    expect(bukti.release_id).toBe(ID_RILIS);
    expect(bukti.versi).toBe("1.0.1");
    expect(bukti.build_number).toBe(76);
    expect(bukti.commit_subject).toBe("chore: naikkan versi");
    expect(bukti.digest).toBe(DIGEST);
    expect(bukti.dicetak_oleh).toBe("tugure-git-intern");
    expect(bukti.cetak_pada).toBe(waktuCetak);
  });

  it("lolos validator kontraknya sendiri", () => {
    const bukti = susunBuktiRilis({
      release,
      events: [staging, promosi],
      audit: [],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    expect(validateBuktiRilis(bukti)).toEqual(bukti);
  });

  it("mencatat promosi sebagai keputusan, pelakunya dari catatan audit bila ledger kosong", () => {
    const bukti = susunBuktiRilis({
      release,
      events: [staging, promosi],
      audit: [
        {
          ts: "2026-12-13T11:05:30Z",
          login: "tugure-git-intern",
          action: "promote",
          target: "cek-cek",
          lingkungan: "production",
        },
      ],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    const promote = bukti.pejabat.find((item) => item.aksi === "promote");
    expect(promote?.pelaku).toBe("tugure-git-intern");
    expect(bukti.catatan).toEqual([]);
  });

  it("menulis 'tidak tercatat' alih-alih menebak pelaku dari baris audit yang jauh", () => {
    const bukti = susunBuktiRilis({
      release,
      events: [staging, promosi],
      audit: [
        {
          ts: "2026-12-13T09:00:00Z",
          login: "orang-lain",
          action: "promote",
          target: "cek-cek",
          lingkungan: "production",
        },
      ],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    expect(bukti.pejabat.find((item) => item.aksi === "promote")?.pelaku).toBe(
      PELAKU_TIDAK_TERCATAT,
    );
    expect(bukti.catatan).toHaveLength(1);
    expect(bukti.catatan[0]).toContain("tidak merekam pelaku");
  });

  it("membedakan pelaku per lingkungan: baris audit staging tidak dipakai untuk promosi", () => {
    const bukti = susunBuktiRilis({
      release,
      events: [staging, promosi],
      audit: [
        {
          ts: "2026-12-13T10:18:40Z",
          login: "qa-lain",
          action: "promote",
          target: "cek-cek",
          lingkungan: "staging",
        },
      ],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    expect(bukti.pejabat).toHaveLength(1);
    expect(bukti.pejabat[0]?.pelaku).toBe(PELAKU_TIDAK_TERCATAT);
  });

  it("memakai actor ledger lebih dulu daripada catatan audit", () => {
    const bukti = susunBuktiRilis({
      release,
      events: [{ ...promosi, actor: "tugure-git-intern" }],
      audit: [
        {
          ts: "2026-12-13T11:05:10Z",
          login: "orang-lain",
          action: "promote",
          target: "cek-cek",
          lingkungan: "production",
        },
      ],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    expect(bukti.pejabat[0]?.pelaku).toBe("tugure-git-intern");
  });

  it("mencatat rollback sebagai keputusan tersendiri", () => {
    const rollback = event({
      id: "cek-cek-76-rollback",
      ts: "2026-12-13T11:20:00Z",
      kind: "deploy_result",
      environment: "production",
      digest: DIGEST,
      deployment_id: "dep-production-lama",
      outcome: "rolled_back",
      health: "ok",
      active_before: { deployment_id: "dep-production", digest: DIGEST },
      active_after: null,
      error: "kambuh setelah deploy",
    });

    const bukti = susunBuktiRilis({
      release,
      events: [staging, promosi, rollback],
      audit: [],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    expect(bukti.pejabat.map((item) => item.aksi)).toEqual(["promote", "rollback"]);
    expect(bukti.pejabat[1]?.catatan).toBe("kambuh setelah deploy");
  });

  it("memotong timeline dan menyebutkan pemotongannya di catatan", () => {
    const banyak = Array.from({ length: BATAS_TIMELINE + 5 }, (_, i) =>
      event({
        id: `cek-cek-76-build-${i}`,
        ts: `2026-12-13T10:${String(i).padStart(2, "0")}:00Z`,
        kind: "build_started",
      }),
    );

    const bukti = susunBuktiRilis({
      release,
      events: banyak,
      audit: [],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    expect(bukti.timeline).toHaveLength(BATAS_TIMELINE);
    expect(bukti.timeline_total).toBe(BATAS_TIMELINE + 5);
    expect(bukti.catatan.join(" ")).toContain("dipotong");
  });

  it("menandai rilis tanpa event deploy alih-alih mengosongkan diam-diam", () => {
    const bukti = susunBuktiRilis({
      release,
      events: [event({ id: "cek-cek-76-requested", ts: "2026-12-13T10:10:00Z", kind: "requested" })],
      audit: [],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: waktuCetak,
    });

    expect(bukti.deploy).toBeNull();
    expect(bukti.catatan.join(" ")).toContain("belum punya event deploy");
  });

  it("menolak payload yang tidak sesuai kontrak", () => {
    expect(() => validateBuktiRilis({ app: "cek-cek" })).toThrow(
      "invalid Autore bukti rilis payload",
    );
  });
});

describe("ringkasEvent", () => {
  it("menulis kalimat yang bisa dibaca operator", () => {
    expect(ringkasEvent(staging)).toContain("Deploy staging berhasil versi 1.0.1");
    expect(ringkasEvent(event({ id: "g", ts: "2026-12-13T10:11:00Z", kind: "build_failed", error: "4b. SonarQube SAST" })))
      .toBe("Build #76 gagal: 4b. SonarQube SAST");
    expect(ringkasEvent(event({ id: "r", ts: "2026-12-13T10:12:00Z", kind: "requested", actor: "maliffadlan" })))
      .toBe("Permintaan rilis oleh maliffadlan");
  });
});
