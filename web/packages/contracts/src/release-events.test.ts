import { describe, expect, it } from "vitest";
import { aksiRollback, foldReleaseEvents, isReleaseEvent, urutkanEvent, type ReleaseEvent } from "./release-events";

const COMMIT = "a".repeat(40);
const DIGEST_1 = "sha256:" + "1".repeat(64);
const DIGEST_2 = "sha256:" + "2".repeat(64);
/** Target production dipasok pemanggil (API) sejak konfigurasi pindah keluar core. */
const PROD = "127.0.0.1:8154";

/** Fold dengan production tes-testing terkonfigurasi, seperti di produksi. */
function fold(events: ReleaseEvent[]) {
  return foldReleaseEvents(events, PROD);
}

function event(overrides: Partial<ReleaseEvent> = {}): ReleaseEvent {
  return {
    id: "evt-1",
    ts: "2026-11-13T04:00:00Z",
    kind: "requested",
    app: "tes-testing",
    environment: "staging",
    request_id: "req-1",
    commit: COMMIT,
    build_number: 1,
    actor: "operator",
    ...overrides,
  };
}

function sukses(build: number, digest: string, deploymentId: string): ReleaseEvent[] {
  return [
    event({ id: `req-${build}`, kind: "requested", build_number: build, request_id: `req-${build}` }),
    event({ id: `build-${build}`, kind: "build_started", build_number: build, request_id: `req-${build}` }),
    event({
      id: `digest-${build}`,
      kind: "digest_verified",
      build_number: build,
      request_id: `req-${build}`,
      digest,
      image_ref: `127.0.0.1:5000/tes-testing@${digest}`,
    }),
    event({
      id: `deploy-${build}`,
      kind: "deploy_result",
      build_number: build,
      request_id: `req-${build}`,
      digest,
      deployment_id: deploymentId,
      outcome: "success",
      active_before: build === 1 ? null : { deployment_id: `dep-${build - 1}`, digest: DIGEST_1 },
      active_after: { deployment_id: deploymentId, digest },
      health: "ok",
    }),
  ];
}

describe("fold event release", () => {
  it("membuat dua deployment dan pointer staging, tanpa status aktif", () => {
    const hasil = fold([...sukses(1, DIGEST_1, "dep-1"), ...sukses(2, DIGEST_2, "dep-2")]);

    expect(hasil.releases).toHaveLength(2);
    expect(hasil.releases.every((release) => release.status === "menunggu_persetujuan")).toBe(true);
    expect(hasil.releases.some((release) => release.status === "aktif")).toBe(false);
    expect(hasil.deployments.map((deployment) => deployment.image_digest)).toEqual([DIGEST_1, DIGEST_2]);
    expect(hasil.environments.find((environment) => environment.nama === "staging")?.active_deployment_id)
      .toBe("dep-2");
  });

  it("rollback mempertahankan pointer lama dan menandai release baru rolled_back", () => {
    const hasil = fold([
      ...sukses(1, DIGEST_1, "dep-1"),
      event({
        id: "deploy-2",
        kind: "deploy_result",
        build_number: 2,
        request_id: "req-2",
        digest: DIGEST_2,
        deployment_id: "dep-2",
        outcome: "rolled_back",
        active_before: { deployment_id: "dep-1", digest: DIGEST_1 },
        active_after: { deployment_id: "dep-1", digest: DIGEST_1 },
        health: "gagal",
        error: "health gagal",
      }),
    ]);

    const staging = hasil.environments.find((environment) => environment.nama === "staging");
    const baru = hasil.releases.find((release) => release.commit_sha === COMMIT && release.id.endsWith(":2"));
    expect(staging?.active_deployment_id).toBe("dep-1");
    expect(baru?.status).toBe("rolled_back");
    expect(baru?.status).not.toBe("aktif");
    expect(hasil.releases.every((release) => release.status !== "aktif")).toBe(true);
  });

  it("kegagalan tanpa deployment lama tidak membuat pointer palsu", () => {
    const hasil = fold([
      event({
        id: "deploy-1",
        kind: "deploy_result",
        build_number: 1,
        digest: DIGEST_1,
        deployment_id: "dep-1",
        outcome: "failed_no_active",
        active_before: null,
        active_after: null,
        error: "container tidak sehat",
      }),
    ]);

    expect(hasil.environments.find((environment) => environment.nama === "staging")?.active_deployment_id)
      .toBeNull();
    expect(hasil.releases[0]?.status).toBe("gagal");
  });

  it("R41 rollback_failed tanpa active_before diterima, rolled_back tanpa active_before ditolak", () => {
    const gagal = event({
      kind: "deploy_result",
      digest: DIGEST_1,
      deployment_id: "dep-prod-1",
      outcome: "rollback_failed",
      active_before: null,
      active_after: null,
      health: "gagal",
      error: "port host tidak diketahui",
    });
    expect(isReleaseEvent(gagal)).toBe(true);
    expect(isReleaseEvent({ ...gagal, outcome: "rolled_back" })).toBe(false);
  });

  it("menolak field asing dan event yang tidak lengkap", () => {
    expect(isReleaseEvent({ ...event(), asing: true })).toBe(false);
    expect(isReleaseEvent({ ...event(), kind: "deploy_result" })).toBe(false);
    expect(() => fold([{ ...event(), asing: true } as ReleaseEvent])).toThrow(
      "invalid release event",
    );
  });

  it("metadata commit opsional: teks kosong ditolak, teks berisi diterima", () => {
    expect(isReleaseEvent(event({ commit_subject: "perbaiki login" }))).toBe(true);
    expect(isReleaseEvent(event({ branch: "main" }))).toBe(true);
    expect(isReleaseEvent(event({ repo_url: "https://github.com/a/b" }))).toBe(true);
    expect(isReleaseEvent(event({ commit_subject: "   " }))).toBe(false);
    expect(isReleaseEvent(event({ branch: "" }))).toBe(false);
  });

  it("versi aplikasi opsional: event lama tanpa versi tetap sah, teks kosong ditolak", () => {
    expect(isReleaseEvent(event())).toBe(true);
    expect(isReleaseEvent(event({ versi: "1.0.1" }))).toBe(true);
    expect(isReleaseEvent(event({ versi: "   " }))).toBe(false);
    const angka = { ...event(), versi: 7 } as unknown as ReleaseEvent;
    expect(isReleaseEvent(angka)).toBe(false);
  });

  it("metadata commit terlipat ke release, event lama tetap null", () => {
    const tanpaMetadata = fold([event()]).releases[0]!;
    expect(tanpaMetadata.commit_subject).toBeNull();
    expect(tanpaMetadata.branch).toBeNull();
    expect(tanpaMetadata.repo_url).toBeNull();
    expect(tanpaMetadata.menunggu_sejak).toBeNull();

    const berMetadata = sukses(1, DIGEST_1, "dep-1").map((item) =>
      item.kind === "digest_verified"
        ? { ...item, commit_subject: "perbaiki login", branch: "main", repo_url: "https://github.com/a/b" }
        : item
    );
    const release = fold(berMetadata).releases[0]!;
    expect(release.commit_subject).toBe("perbaiki login");
    expect(release.branch).toBe("main");
    expect(release.repo_url).toBe("https://github.com/a/b");
    // Umur antrean approval dihitung dari event staging sehat, bukan waktu render.
    expect(release.menunggu_sejak).toBe("2026-11-13T04:00:00Z");
  });
});


describe("production environment", () => {
  it("target production dari pemanggil dipakai apa adanya", () => {
    const hasil = foldReleaseEvents([...sukses(1, DIGEST_1, "dep-1")], "127.0.0.1:8160");
    const prod = hasil.environments.find((e) => e.nama === "production");
    expect(prod?.status_konfigurasi).toBe("terkonfigurasi");
    expect(prod?.target).toBe("127.0.0.1:8160");
    expect(prod?.active_deployment_id).toBeNull();
  });

  it("tanpa target dari pemanggil production belum dikonfigurasi, termasuk tes-testing", () => {
    const hasil = foldReleaseEvents([...sukses(1, DIGEST_1, "dep-1")]);
    const prod = hasil.environments.find((e) => e.nama === "production");
    expect(prod?.status_konfigurasi).toBe("belum_dikonfigurasi");
    expect(prod?.target).toBeNull();
  });

  it("aplikasi lain production environment belum dikonfigurasi", () => {
    // App tanpa entri di environments.json: pemanggil tidak memasok target.
    const hasil = foldReleaseEvents([
      event({ id: "req-1", kind: "requested", app: "java-tes" }),
    ], null);
    const prod = hasil.environments.find((e) => e.nama === "production");
    expect(prod?.status_konfigurasi).toBe("belum_dikonfigurasi");
    expect(prod?.target).toBeNull();
  });

  it("production deploy tanpa approval ditolak (state machine)", () => {
    const hasil = fold([
      ...sukses(1, DIGEST_1, "dep-stg-1"),
      event({
        id: "dep-prod-1",
        kind: "deploy_result",
        environment: "production",
        digest: DIGEST_1,
        deployment_id: "dep-prod-1",
        outcome: "success",
        health: "ok",
        active_before: null,
        active_after: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
      }),
    ]);
    expect(hasil.diabaikan.some(d => d.alasan.includes("production deploy hanya untuk release"))).toBe(true);
    expect(hasil.releases[0].status).toBe("menunggu_persetujuan");
    expect(hasil.environments.find(e => e.id.includes("production"))?.active_deployment_id).toBeNull();
  });

  it("production deploy tanpa menunggu_persetujuan ditolak", () => {
    const hasil = fold([
      event({
        id: "dep-prod-1",
        kind: "deploy_result",
        environment: "production",
        digest: DIGEST_1,
        deployment_id: "dep-prod-1",
        outcome: "success",
        health: "ok",
        active_before: null,
        active_after: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
      }),
    ]);
    expect(hasil.diabaikan.some(d => d.alasan.includes("production deploy hanya untuk release"))).toBe(true);
    expect(hasil.releases.length).toBe(0);
  });
});

/** Rantai sampai release aktif: staging sehat, disetujui, production sehat. */
function aktif(digest = DIGEST_1): ReleaseEvent[] {
  return [
    ...sukses(1, digest, "dep-stg-1"),
    event({ id: "approve-1", kind: "approved", actor: "budi" }),
    event({
      id: "deploy-prod-1",
      kind: "deploy_result",
      environment: "production",
      digest,
      deployment_id: "dep-prod-1",
      outcome: "success",
      active_before: null,
      active_after: { deployment_id: "dep-prod-1", digest },
      health: "ok",
    }),
  ];
}

/** Event rollback sengaja: digest target deployment sehat lama, bukan build baru. */
function rollback(environment: "staging" | "production"): ReleaseEvent {
  return event({
    id: "rb-1",
    kind: "deploy_result",
    environment,
    digest: DIGEST_1,
    deployment_id: environment === "staging" ? "dep-stg-1" : "dep-prod-1",
    outcome: "rolled_back",
    active_before: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
    ...(environment === "staging"
      ? { active_after: { deployment_id: "dep-stg-1", digest: DIGEST_1 } }
      : {}),
    health: "ok",
  });
}

describe("rollback sengaja (mode rollback skrip emitor)", () => {
  it("R26 rollback staging dari release aktif menandai rolled_back dan mengembalikan pointer staging", () => {
    const hasil = fold([...aktif(DIGEST_1), rollback("staging")]);
    const rel = hasil.releases.find((release) => release.id.endsWith(":1"));
    expect(rel?.status).toBe("rolled_back");
    expect(hasil.diabaikan).toEqual([]);
    expect(hasil.environments.find((environment) => environment.nama === "staging")?.active_deployment_id)
      .toBe("dep-stg-1");
    expect(hasil.deployments.find((deployment) => deployment.id === "dep-stg-1")?.status).toBe("sehat");
  });

  it("R27 rollback production dari release aktif tidak lewat gerbang promosi dan tetap rolled_back", () => {
    const hasil = fold([...aktif(DIGEST_1), rollback("production")]);
    const rel = hasil.releases.find((release) => release.id.endsWith(":1"));
    expect(rel?.status).toBe("rolled_back");
    expect(hasil.diabaikan).toEqual([]);
    expect(hasil.environments.find((environment) => environment.nama === "production")?.active_deployment_id)
      .toBe("dep-prod-1");
  });

  it("rollback ke digest release lama tidak memindahkan kepemilikan deployment", () => {
    const hasil = fold([
      ...aktif(DIGEST_1),
      ...sukses(2, DIGEST_2, "dep-stg-2"),
      event({ id: "approve-2", kind: "approved", build_number: 2, request_id: "req-2", actor: "budi" }),
      event({
        id: "deploy-prod-2",
        kind: "deploy_result",
        environment: "production",
        build_number: 2,
        request_id: "req-2",
        digest: DIGEST_2,
        deployment_id: "dep-prod-2",
        outcome: "success",
        active_before: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
        active_after: { deployment_id: "dep-prod-2", digest: DIGEST_2 },
        health: "ok",
      }),
      event({
        id: "rb-2",
        kind: "deploy_result",
        environment: "production",
        build_number: 2,
        request_id: "req-2",
        digest: DIGEST_1,
        deployment_id: "dep-prod-1",
        outcome: "rolled_back",
        active_before: { deployment_id: "dep-prod-2", digest: DIGEST_2 },
        active_after: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
        health: "ok",
      }),
    ]);

    expect(hasil.diabaikan).toEqual([]);
    expect(hasil.deployments.find((d) => d.id === "dep-prod-1")?.release_id.endsWith(":1")).toBe(true);
    expect(hasil.releases.find((r) => r.id.endsWith(":2"))?.status).toBe("rolled_back");
  });

  it("promosi release baru menurunkan release lama dari aktif", () => {
    const hasil = fold([
      ...aktif(DIGEST_1),
      ...sukses(2, DIGEST_2, "dep-stg-2"),
      event({ id: "approve-2", kind: "approved", build_number: 2, request_id: "req-2", actor: "budi" }),
      event({
        id: "deploy-prod-2",
        kind: "deploy_result",
        environment: "production",
        build_number: 2,
        request_id: "req-2",
        digest: DIGEST_2,
        deployment_id: "dep-prod-2",
        outcome: "success",
        active_before: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
        active_after: { deployment_id: "dep-prod-2", digest: DIGEST_2 },
        health: "ok",
      }),
    ]);

    expect(hasil.releases.find((r) => r.id.endsWith(":1"))?.status).toBe("digantikan");
    expect(hasil.releases.find((r) => r.id.endsWith(":2"))?.status).toBe("aktif");
    expect(hasil.releases.filter((r) => r.status === "aktif")).toHaveLength(1);
  });

  it("rollback ke release yang digantikan mengaktifkannya kembali", () => {
    const hasil = fold([
      ...aktif(DIGEST_1),
      ...sukses(2, DIGEST_2, "dep-stg-2"),
      event({ id: "approve-2", kind: "approved", build_number: 2, request_id: "req-2", actor: "budi" }),
      event({
        id: "deploy-prod-2",
        kind: "deploy_result",
        environment: "production",
        build_number: 2,
        request_id: "req-2",
        digest: DIGEST_2,
        deployment_id: "dep-prod-2",
        outcome: "success",
        active_before: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
        active_after: { deployment_id: "dep-prod-2", digest: DIGEST_2 },
        health: "ok",
      }),
      event({
        id: "rb-2",
        kind: "deploy_result",
        environment: "production",
        build_number: 2,
        request_id: "req-2",
        digest: DIGEST_1,
        deployment_id: "dep-prod-1",
        outcome: "rolled_back",
        active_before: { deployment_id: "dep-prod-2", digest: DIGEST_2 },
        active_after: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
        health: "ok",
      }),
    ]);

    expect(hasil.releases.find((r) => r.id.endsWith(":1"))?.status).toBe("aktif");
    expect(hasil.releases.find((r) => r.id.endsWith(":2"))?.status).toBe("rolled_back");
  });

  it("event tanpa health_url tidak dikarang port 8154/8153", () => {
    const hasil = fold([
      ...sukses(1, DIGEST_1, "dep-stg-1"),
    ]);

    const deployment = hasil.deployments.find((d) => d.id === "dep-stg-1");
    expect(deployment?.health_check_url).toBe("");
    expect(deployment?.status).toBe("sehat");
  });

  it("event deploy yang diabaikan tidak mendaftarkan deployment", () => {
    const hasil = fold([
      ...sukses(1, DIGEST_1, "dep-stg-1"),
      event({
        id: "dep-prod-x",
        kind: "deploy_result",
        environment: "production",
        digest: DIGEST_1,
        deployment_id: "dep-prod-x",
        outcome: "success",
        health: "ok",
        active_before: null,
        active_after: { deployment_id: "dep-prod-x", digest: DIGEST_1 },
      }),
    ]);

    expect(hasil.diabaikan).toHaveLength(1);
    expect(hasil.deployments.some((d) => d.id === "dep-prod-x")).toBe(false);
  });

  it("rollback tanpa transisi sah tidak mendaftarkan deployment", () => {
    const hasil = fold([
      ...sukses(1, DIGEST_1, "dep-stg-1"),
      event({
        id: "rb-x",
        kind: "deploy_result",
        environment: "production",
        digest: DIGEST_1,
        deployment_id: "dep-asing",
        outcome: "rolled_back",
        health: "ok",
        active_before: { deployment_id: "dep-stg-1", digest: DIGEST_1 },
        active_after: { deployment_id: "dep-asing", digest: DIGEST_1 },
      }),
    ]);

    expect(hasil.diabaikan).toHaveLength(1);
    expect(hasil.deployments.some((d) => d.id === "dep-asing")).toBe(false);
  });

  it("R28 pemilihan aksi rollback mengikuti status dan environment yang eksplisit", () => {
    expect(aksiRollback("aktif", false)).toBe("rollback_staging_dari_aktif");
    expect(aksiRollback("aktif", true)).toBe("rollback_production_dari_aktif");
    expect(aksiRollback("menunggu_persetujuan", false)).toBe("rollback_staging_dari_menunggu_persetujuan");
    expect(aksiRollback("disetujui", false)).toBe("rollback_staging_dari_disetujui");
    expect(aksiRollback("ditolak", false)).toBe("rollback_staging_dari_ditolak");
    expect(aksiRollback("gagal", false)).toBe("rollback_selesai");
    expect(aksiRollback("menunggu_persetujuan", true)).toBeNull();
    expect(aksiRollback("staging_berjalan", false)).toBeNull();
  });

  it("R29 rollback tanpa transisi sah dicatat diabaikan, bukan melempar", () => {
    const hasil = fold([
      event({ id: "req-1", kind: "requested" }),
      event({ id: "build-1", kind: "build_started" }),
      event({ id: "digest-1", kind: "digest_verified", digest: DIGEST_1 }),
      rollback("staging"),
    ]);
    expect(hasil.releases[0]?.status).toBe("staging_berjalan");
    expect(hasil.diabaikan).toHaveLength(1);
    expect(hasil.diabaikan[0].event_id).toBe("rb-1");
    expect(hasil.diabaikan[0].alasan).toContain("rollback tanpa transisi sah");
  });

  it("R30 rollback tidak menimpa image_digest release yang di-rollback", () => {
    const hasil = fold([...aktif(DIGEST_2), rollback("staging")]);
    const rel = hasil.releases.find((release) => release.id.endsWith(":1"));
    expect(rel?.image_digest).toBe(DIGEST_2);
  });
});



describe("higiene fold", () => {
  it("success tanpa health ok bukan event sah", () => {
    const dasar = event({
      kind: "deploy_result",
      digest: DIGEST_1,
      deployment_id: "dep-1",
      outcome: "success",
      active_before: null,
      active_after: { deployment_id: "dep-1", digest: DIGEST_1 },
    });
    const tanpaHealth: Partial<ReleaseEvent> = { ...dasar };
    delete tanpaHealth.health;
    expect(isReleaseEvent(tanpaHealth)).toBe(false);
    expect(isReleaseEvent({ ...dasar, health: "gagal" })).toBe(false);
    expect(isReleaseEvent({ ...dasar, health: "ok" })).toBe(true);
  });

  it("mengurutkan lintas format waktu dan mendeduplikasi id", () => {
    const hasil = urutkanEvent([
      event({ id: "c", ts: "1794798355Z" }),
      event({ id: "a", ts: "2026-11-13T04:00:00Z" }),
      event({ id: "b", ts: "2026-11-14T04:00:00Z" }),
      event({ id: "a", ts: "2026-11-15T04:00:00Z" }),
    ]);
    expect(hasil.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(hasil.find((item) => item.id === "a")?.ts).toBe("2026-11-13T04:00:00Z");
  });

  it("urutan event terbalik menghasilkan fold yang sama", () => {
    const maju = [...sukses(1, DIGEST_1, "dep-1"), ...sukses(2, DIGEST_2, "dep-2")
      .map((item) => ({ ...item, ts: "2026-11-13T05:00:00Z" }))];
    expect(fold([...maju].reverse())).toEqual(fold(maju));
  });

  it("event ganda dengan id sama tidak menggeser status dua kali", () => {
    const satu = sukses(1, DIGEST_1, "dep-1");
    const hasil = fold([...satu, ...satu]);
    expect(hasil.releases).toHaveLength(1);
    expect(hasil.deployments).toHaveLength(1);
  });

  it("pointer ke deployment asing tidak dipakai dan dicatat diabaikan", () => {
    const hasil = fold([
      ...sukses(1, DIGEST_1, "dep-1"),
      event({
        id: "deploy-2",
        kind: "deploy_result",
        build_number: 2,
        request_id: "req-2",
        digest: DIGEST_2,
        deployment_id: "dep-2",
        outcome: "rolled_back",
        active_before: { deployment_id: "dep-1", digest: DIGEST_1 },
        active_after: { deployment_id: "dep-hantu", digest: DIGEST_1 },
        health: "gagal",
        error: "health gagal",
      }),
    ]);
    expect(hasil.environments.find((environment) => environment.nama === "staging")?.active_deployment_id)
      .toBe("dep-1");
    expect(hasil.diabaikan.map((item) => item.alasan).join(" ")).toContain("dep-hantu");
  });
});

describe("promosi ulang setelah promosi gagal", () => {
  const gagalPromosi = (id: string, ts: string): ReleaseEvent =>
    event({
      id,
      ts,
      kind: "deploy_result",
      environment: "production",
      digest: DIGEST_1,
      deployment_id: "dep-prod-1",
      outcome: "failed_no_active",
      active_before: null,
      active_after: null,
      health: "gagal",
      error: "kandidat gagal health; tidak ada container lama",
    });
  const disetujui = [
    ...sukses(1, DIGEST_1, "dep-stg-1"),
    event({ id: "approve-1", ts: "2026-11-13T04:30:00Z", kind: "approved", actor: "budi" }),
  ];

  it("promosi gagal kedua tidak melempar dan release tetap gagal", () => {
    const hasil = fold([
      ...disetujui,
      gagalPromosi("promote-1", "2026-11-13T05:00:00Z"),
      gagalPromosi("promote-2", "2026-11-13T05:01:00Z"),
    ]);
    expect(hasil.releases[0].status).toBe("gagal");
    const prod = hasil.environments.find((e) => e.nama === "production");
    expect(prod?.active_deployment_id).toBeNull();
  });

  it("promosi ulang yang sehat membawa release ke aktif", () => {
    const hasil = fold([
      ...disetujui,
      gagalPromosi("promote-1", "2026-11-13T05:00:00Z"),
      event({
        id: "promote-2",
        ts: "2026-11-13T05:01:00Z",
        kind: "deploy_result",
        environment: "production",
        digest: DIGEST_1,
        deployment_id: "dep-prod-1",
        outcome: "success",
        health: "ok",
        active_before: null,
        active_after: { deployment_id: "dep-prod-1", digest: DIGEST_1 },
      }),
    ]);
    expect(hasil.releases[0].status).toBe("aktif");
    const prod = hasil.environments.find((e) => e.nama === "production");
    expect(prod?.active_deployment_id).toBe("dep-prod-1");
  });
});

describe("catatan persetujuan di event dan rilis", () => {
  it("menerima event approved dengan catatan", () => {
    const denganCatatan = event({
      id: "approve-1",
      kind: "approved",
      catatan: "Sudah dicek: diff dan hasil scan aman.",
    });
    expect(isReleaseEvent(denganCatatan)).toBe(true);
    expect(isReleaseEvent({ ...denganCatatan, catatan: 42 })).toBe(false);
  });

  it("menyimpan catatan di rilis dan tetap menghitungnya sebagai disetujui", () => {
    const hasil = fold([
      ...sukses(1, DIGEST_1, "dep-1"),
      event({ id: "approve-1", kind: "approved", actor: "budi", catatan: "aman" }),
    ]);

    expect(hasil.releases[0]?.status).toBe("disetujui");
    expect(hasil.releases[0]?.approved_by).toBe("budi");
    expect(hasil.releases[0]?.catatan).toBe("aman");
  });

  it("rilis lama tanpa catatan tetap disetujui dengan catatan null", () => {
    const hasil = fold([
      ...sukses(1, DIGEST_1, "dep-1"),
      event({ id: "approve-1", kind: "approved", actor: "budi" }),
    ]);

    expect(hasil.releases[0]?.status).toBe("disetujui");
    expect(hasil.releases[0]?.catatan).toBeNull();
  });
});
