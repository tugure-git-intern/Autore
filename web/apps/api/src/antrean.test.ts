import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { KonfigLingkungan } from "./lingkungan";
import type { ReleaseEvent } from "@autore/contracts";
import { bacaPenanda, getAntrean, susunAntrean, tandaiDibuka } from "./antrean";

const COMMIT_A = "a".repeat(40);
const COMMIT_B = "b".repeat(40);
const COMMIT_C = "c".repeat(40);
const DIGEST = (digit: string) => `sha256:${digit.repeat(64)}`;
/** Tanpa target production: semua rilis staging tetap menunggu persetujuan. */
const KONFIG = (): KonfigLingkungan => ({ productionTarget: null } as KonfigLingkungan);

/** Satu rilis yang sudah lolos staging: deploy sukses, menunggu persetujuan. */
function menunggu(
  app: string,
  commit: string,
  build: number,
  mulai: string,
  digest = DIGEST("1"),
): ReleaseEvent[] {
  const dasar = {
    app,
    environment: "staging" as const,
    request_id: `req-${build}`,
    commit,
    build_number: build,
  };
  return [
    { ...dasar, id: `req-${app}-${build}`, ts: mulai, kind: "requested", actor: "pengaju" },
    { ...dasar, id: `build-${app}-${build}`, ts: mulai, kind: "build_started" },
    {
      ...dasar,
      id: `digest-${app}-${build}`,
      ts: mulai,
      kind: "digest_verified",
      digest,
      image_ref: `127.0.0.1:5000/${app}@${digest}`,
    },
    {
      ...dasar,
      id: `deploy-${app}-${build}`,
      ts: mulai,
      kind: "deploy_result",
      digest,
      deployment_id: `dep-${app}-${build}`,
      outcome: "success",
      active_before: null,
      active_after: { deployment_id: `dep-${app}-${build}`, digest },
      health: "ok",
    },
  ];
}

describe("antrean QA", () => {
  it("mengumpulkan rilis menunggu dari beberapa aplikasi, terlama dulu", () => {
    const events = [
      ...menunggu("baru", COMMIT_A, 7, "2026-12-16T04:00:00Z"),
      ...menunggu("lama", COMMIT_B, 3, "2026-12-15T09:00:00Z"),
    ];

    const { items } = susunAntrean(events, KONFIG, {}, new Date("2026-12-16T05:00:00Z"));

    expect(items.map((item) => item.app)).toEqual(["lama", "baru"]);
    expect(items[0]).toMatchObject({
      app: "lama",
      build: 3,
      commit_sha: COMMIT_B,
      dibuat_oleh: "pengaju",
      dibuka_oleh: null,
      dibuka_pada: null,
    });
    expect(items[0].id).toBe(`lama:${COMMIT_B}:3`);
  });

  it("hanya menampilkan build yang benar-benar menunggu di staging, bukan tumpukan lama", () => {
    // Dua build sukses ke staging: yang kedua menggantikan yang pertama, jadi
    // hanya build 4 yang masih bisa dipromosikan.
    const events = [
      ...menunggu("sering-dibangun", COMMIT_B, 3, "2026-12-15T09:00:00Z", DIGEST("1")),
      ...menunggu("sering-dibangun", COMMIT_C, 4, "2026-12-16T03:00:00Z", DIGEST("2")),
    ];

    const { items } = susunAntrean(events, KONFIG);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ app: "sering-dibangun", build: 4, commit_sha: COMMIT_C });
  });

  it("menempelkan tanda dibuka milik pemanggil, bukan milik akun lain", () => {
    const events = [...menunggu("lama", COMMIT_B, 3, "2026-12-15T09:00:00Z")];
    const penanda = {
      [`ryusicode:lama:${COMMIT_B}:3`]: { login: "ryusicode", pada: "2026-12-16T04:30:00Z" },
      [`admin:lama:${COMMIT_B}:3`]: { login: "admin", pada: "2026-12-16T04:10:00Z" },
      [`ryusicode:lama:${COMMIT_B}:2`]: { login: "ryusicode", pada: "2026-12-15T04:30:00Z" },
    };

    const { items } = susunAntrean(events, KONFIG, penanda, new Date(), undefined, "ryusicode");

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ dibuka_oleh: "ryusicode", dibuka_pada: "2026-12-16T04:30:00Z" });
  });

  it("tidak menandai rilis yang hanya dibuka akun lain", () => {
    // Admin yang sudah mengintip rilis tidak boleh memotong antrean QA.
    const events = [...menunggu("lama", COMMIT_B, 3, "2026-12-15T09:00:00Z")];
    const penanda = {
      [`admin:lama:${COMMIT_B}:3`]: { login: "admin", pada: "2026-12-16T04:10:00Z" },
    };

    const { items } = susunAntrean(events, KONFIG, penanda, new Date(), undefined, "ryusicode");

    expect(items[0]).toMatchObject({ dibuka_oleh: null, dibuka_pada: null });
  });

  it("aplikasi yang konfigurasinya rusak dilewati, aplikasi lain tetap tampil", () => {
    // Satu aplikasi gagal di tengah fold (mis. environment-nya tidak terbaca)
    // tidak boleh menjatuhkan seluruh antrean — sisanya harus tetap terbit.
    const konfig = (app: string): KonfigLingkungan => {
      if (app === "cacat") throw new Error("environment belum dikonfigurasi");
      return KONFIG();
    };
    const jurnal = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { items } = susunAntrean(
      [
        ...menunggu("cacat", COMMIT_A, 1, "2026-12-14T09:00:00Z"),
        ...menunggu("sehat", COMMIT_B, 9, "2026-12-15T09:00:00Z"),
      ],
      konfig,
    );

    expect(items.map((item) => item.app)).toEqual(["sehat"]);
    expect(jurnal).toHaveBeenCalled();
    jurnal.mockRestore();
  });

  it("melewati aplikasi yang sudah dihapus dari daftar aplikasi", () => {
    // Jejak rilis aplikasi yang sudah dihapus masih ada di ledger, tapi kartunya
    // hanya menautkan ke halaman yang menjawab "Aplikasi <x> tidak ditemukan".
    const events = [
      ...menunggu("dihapus", COMMIT_A, 5, "2026-12-14T09:00:00Z"),
      ...menunggu("sehat", COMMIT_B, 9, "2026-12-15T09:00:00Z"),
    ];

    const { items } = susunAntrean(events, KONFIG, {}, new Date(), new Set(["sehat"]));

    expect(items.map((item) => item.app)).toEqual(["sehat"]);
  });

  it("membaca event lewat runner yang disuntik dan berkas penanda yang diberikan", async () => {
    const dir = await mkdtemp(join(tmpdir(), "antrean-"));
    const jalur = join(dir, "antrean-dibuka.json");
    const events = [...menunggu("lama", COMMIT_B, 3, "2026-12-15T09:00:00Z")];

    const payload = await getAntrean(
      async () => JSON.stringify({ version: 1, events }),
      KONFIG,
      jalur,
      undefined,
      "ryusicode",
    );

    expect(payload.items).toHaveLength(1);
    await tandaiDibuka("ryusicode", `lama:${COMMIT_B}:3`, jalur, new Date("2026-12-16T04:30:00Z"));

    const mentah = JSON.parse(await readFile(jalur, "utf8")) as Record<string, unknown>;
    expect(mentah).toEqual({
      [`ryusicode:lama:${COMMIT_B}:3`]: { login: "ryusicode", pada: "2026-12-16T04:30:00.000Z" },
    });
    await expect(bacaPenanda(jalur)).resolves.toEqual(mentah);
  });

  it("berkas penanda rusak tidak menjatuhkan antrean", async () => {
    const dir = await mkdtemp(join(tmpdir(), "antrean-"));
    const jalur = join(dir, "antrean-dibuka.json");

    await expect(bacaPenanda(jalur)).resolves.toEqual({});
  });
});
