import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ReleaseEvent } from "@autore/contracts";
import { ambilKunci, lepasSemuaKunci } from "./kunci";
import { hatchApprovals, jalurLedger } from "./release-approval";
import type { Identitas } from "./session";

const COMMIT = "a".repeat(40);
const APP = "tes-testing";
const ID = `${APP}:${COMMIT}:1`;
const DIGEST = "sha256:" + "1".repeat(64);

/** Identitas approver; nama/email tidak dipakai approval, login-lah yang dicatat. */
const orang = (login: string): Identitas => ({ login, nama: login, email: `${login}@contoh.test` });

/** Ledger di temp dir: tes tidak boleh menyentuh state produksi (~/.autore). */
function ledgerTemp(events: ReleaseEvent[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "autore-approval-"));
  const berkas = join(dir, "release-state.json");
  writeFileSync(berkas, JSON.stringify({ version: 1, events }, null, 2), "utf8");
  return berkas;
}

/** Event dasar; `build` memisahkan release dalam satu aplikasi. */
function ev(overrides: Partial<ReleaseEvent> = {}): ReleaseEvent {
  return {
    id: "evt-1",
    ts: "2026-11-13T04:00:00Z",
    kind: "requested",
    app: APP,
    environment: "staging",
    request_id: "req-1",
    commit: COMMIT,
    build_number: 1,
    actor: "operator",
    ...overrides,
  };
}

/** Rantai sampai staging sehat: release berakhir di menunggu_persetujuan. */
function menungguPersetujuan(build = 1, dibuatOleh = "operator"): ReleaseEvent[] {
  return [
    ev({ id: `req-${build}`, kind: "requested", build_number: build, actor: dibuatOleh }),
    ev({ id: `build-${build}`, kind: "build_started", build_number: build, actor: dibuatOleh }),
    ev({
      id: `digest-${build}`,
      kind: "digest_verified",
      digest: DIGEST,
      build_number: build,
      actor: dibuatOleh,
    }),
    ev({
      id: `deploy-stg-${build}`,
      kind: "deploy_result",
      digest: DIGEST,
      deployment_id: `dep-stg-${build}`,
      outcome: "success",
      health: "ok",
      active_before: null,
      active_after: { deployment_id: `dep-stg-${build}`, digest: DIGEST },
      build_number: build,
      actor: dibuatOleh,
    }),
  ];
}

/** Rantai yang berhenti di staging_berjalan: approval belum sah. */
function stagingBerjalan(): ReleaseEvent[] {
  return [
    ev({ id: "req-1", kind: "requested" }),
    ev({ id: "build-1", kind: "build_started" }),
    ev({ id: "digest-1", kind: "digest_verified", digest: DIGEST }),
  ];
}

/** Isi ledger setelah handler jalan; dibaca dari berkas, bukan dari hasil handler. */
/** Ledger gabungan: berkas lama + segmen bulanan, seperti yang dibaca produksi. */
function eventsDi(berkas: string): ReleaseEvent[] {
  const events: ReleaseEvent[] = [];
  try {
    events.push(...(JSON.parse(readFileSync(berkas, "utf8")) as { events: ReleaseEvent[] }).events);
  } catch {
    // Belum ada berkas lama: hanya segmen yang dibaca.
  }
  const dir = join(dirname(berkas), "release-state");
  let nama: string[] = [];
  try {
    nama = readdirSync(dir).filter((item) => item.endsWith(".jsonl")).sort();
  } catch {
    return events;
  }
  for (const satu of nama) {
    const isi = readFileSync(join(dir, satu), "utf8");
    for (const baris of isi.split("\n")) {
      if (baris.trim()) events.push(JSON.parse(baris) as ReleaseEvent);
    }
  }
  return events;
}

describe("jalurLedger", () => {
  it("memakai AUTORE_WORKSPACE bila di-set (workspace yang sama dengan CLI)", () => {
    expect(jalurLedger({ AUTORE_WORKSPACE: "/srv/ws", HOME: "/home/u" } as NodeJS.ProcessEnv)).toBe(
      "/srv/ws/release-state.json",
    );
  });

  it("jatuh ke ~/autore-workspace bila env kosong, tanpa bergantung cwd", () => {
    expect(jalurLedger({ HOME: "/home/u" } as NodeJS.ProcessEnv)).toBe(
      "/home/u/autore-workspace/release-state.json",
    );
    expect(jalurLedger({ AUTORE_WORKSPACE: "   ", HOME: "/home/u" } as NodeJS.ProcessEnv)).toBe(
      "/home/u/autore-workspace/release-state.json",
    );
  });
});

/** Kartu dianggap sudah dibuka: sasaran describe di bawah keputusannya, bukan gerbangnya. */
const sudahDibuka = async () => true;
/** Catatan persetujuan yang dipakai tes; isinya tidak penting, keberadaannya penting. */
const CATATAN = "Sudah dicek: diff dan hasil scan aman.";

describe("approve", () => {
  it("menyetujui release dan menulis satu event approved ke ledger yang sama", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas, clock: () => "2026-11-13T05:00:00Z" })
      .approve(ID, orang("budi"), CATATAN);

    expect(hasil.ok && hasil.release.status).toBe("disetujui");
    expect(hasil.ok && hasil.release.approved_by).toBe("budi");
    const events = eventsDi(berkas);
    expect(events).toHaveLength(5);
    expect(events[4]).toMatchObject({
      id: `${APP}-1-approved`,
      kind: "approved",
      app: APP,
      environment: "staging",
      request_id: "web-budi",
      commit: COMMIT,
      build_number: 1,
      actor: "budi",
      ts: "2026-11-13T05:00:00Z",
    });
  });

  it("idempoten: approve kedua tidak menulis event kedua dan tidak mengubah approved_by", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const handler = hatchApprovals({ sudahDibuka, ledger: () => berkas });
    await handler.approve(ID, orang("budi"), CATATAN);
    const ulang = await handler.approve(ID, orang("siti"), CATATAN);

    expect(ulang.ok && ulang.release.approved_by).toBe("budi");
    expect(eventsDi(berkas).filter((event) => event.kind === "approved")).toHaveLength(1);
  });

  it("abaikan bila status bukan menunggu_persetujuan", async () => {
    const berkas = ledgerTemp(stagingBerjalan());
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(ID, orang("budi"), CATATAN);

    // abaikan: event tidak ditulis, status tidak berubah
    expect(hasil.ok).toBe(true);
    expect(eventsDi(berkas)).toHaveLength(3);
  });

  it("404 bila release tidak ada di ledger", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(
      `${APP}:${COMMIT}:9`,
      orang("budi"),
      CATATAN,
    );
    expect(hasil.ok === false && hasil.status).toBe(404);
  });

  it("404 bila id release tidak berisi id aplikasi", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve("commit:1", orang("budi"), CATATAN);
    expect(hasil.ok === false && hasil.status).toBe(404);
  });

  it("approve oleh pembuat commit ditolak 403 tanpa menulis event", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1, "operator"));
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(ID, orang("  Operator  "), CATATAN);

    expect(hasil.ok === false && hasil.status).toBe(403);
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("abaikan lewat handler, bukan 403", async () => {
    const berkas = ledgerTemp(menungguPersetujuan(1, "operator"));
    const handler = hatchApprovals({ sudahDibuka, ledger: () => berkas });
    await handler.reject(ID, orang("budi"), "Regresi klaim.");
    const hasil = await handler.approve(ID, orang("budi"), CATATAN);

    // abaikan: tidak menulis event baru
    expect(hasil.ok).toBe(true);
  });

  it("409 saat kunci aplikasi masih dipegang aksi lain", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const lepas = ambilKunci(APP, "deploy");
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(ID, orang("budi"), CATATAN);
    lepas?.();
    lepasSemuaKunci();

    expect(hasil.ok === false && hasil.status).toBe(409);
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("dua approve bersamaan hanya menghasilkan satu event (idempotensi + kunci)", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const handler = hatchApprovals({ sudahDibuka, ledger: () => berkas });
    const hasil = await Promise.all([
      handler.approve(ID, orang("budi"), CATATAN),
      handler.approve(ID, orang("siti"), CATATAN),
    ]);

    expect(hasil.every((satu) => satu.ok)).toBe(true);
    expect(eventsDi(berkas).filter((event) => event.kind === "approved")).toHaveLength(1);
  });

  it("tidak memangkas riwayat walau sudah lebih dari 500 event", async () => {
    const isi = [
      ...Array.from({ length: 496 }, (_, i) => ev({ id: `isi-${i}`, kind: "requested" })),
      ...menungguPersetujuan(),
    ];
    const berkas = ledgerTemp(isi);
    expect(eventsDi(berkas)).toHaveLength(500);

    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(ID, orang("budi"), CATATAN);
    const events = eventsDi(berkas);
    expect(hasil.ok).toBe(true);
    // 500 event lama tetap ada, event baru ditambahkan: tidak ada yang dipangkas.
    expect(events).toHaveLength(501);
    expect(events[0].id).toBe("isi-0");
    expect(events[500]).toMatchObject({ id: `${APP}-1-approved`, kind: "approved" });
  });
});

describe("reject", () => {
  it("400 bila alasan kosong atau hanya spasi, tanpa menulis event", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const handler = hatchApprovals({ sudahDibuka, ledger: () => berkas });

    expect((await handler.reject(ID, orang("budi"), "")).ok).toBe(false);
    expect((await handler.reject(ID, orang("budi"), "   ")).ok).toBe(false);
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("reject sah membuat release ditolak dan alasannya tercatat sebagai error event", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).reject(
      ID,
      orang("budi"),
      "  Regresi pembayaran klaim.  ",
    );

    expect(hasil.ok && hasil.release.status).toBe("ditolak");
    expect(hasil.ok && hasil.release.alasan).toBe("Regresi pembayaran klaim.");
    expect(eventsDi(berkas)[4]).toMatchObject({
      id: `${APP}-1-rejected`,
      kind: "rejected",
      actor: "budi",
      error: "Regresi pembayaran klaim.",
    });
  });

  it("abaikan bila release sudah disetujui (tidak ada jalan disetujui -> ditolak)", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const handler = hatchApprovals({ sudahDibuka, ledger: () => berkas });
    await handler.approve(ID, orang("budi"), CATATAN);
    const hasil = await handler.reject(ID, orang("siti"), "berubah pikiran");

    // abaikan: tidak menulis event baru
    expect(hasil.ok).toBe(true);
    expect(eventsDi(berkas)).toHaveLength(5);
  });

  it("404 bila release tidak ada", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).reject(
      `${APP}:${COMMIT}:7`,
      orang("budi"),
      "tidak ada",
    );
    expect(hasil.ok === false && hasil.status).toBe(404);
  });
});

describe("ledger rusak", () => {
  it("berkas rusak diperlakukan sebagai ledger kosong: release tidak ditemukan", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autore-approval-"));
    const berkas = join(dir, "release-state.json");
    writeFileSync(berkas, "{bukan json", "utf8");
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(ID, orang("budi"), CATATAN);
    expect(hasil.ok === false && hasil.status).toBe(404);
  });

  it("berkas belum ada tidak dibuat saat release tidak ditemukan", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autore-approval-"));
    const berkas = join(dir, "release-state.json");
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(ID, orang("budi"), CATATAN);
    expect(hasil.ok === false && hasil.status).toBe(404);
  });
});

describe("jejak audit keputusan rilis", () => {
  it("approve menulis satu baris audit staging atas nama penyetuju", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const audit = vi.fn();

    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas, audit }).approve(ID, orang("budi"), CATATAN);

    expect(hasil.ok).toBe(true);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][0]).toMatchObject({
      login: "budi",
      email: "budi@contoh.test",
      action: "approve",
      target: APP,
      lingkungan: "staging",
      exit: 0,
    });
  });

  it("reject menulis baris audit dengan aksi reject, bukan approve", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const audit = vi.fn();

    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas, audit }).reject(
      ID,
      orang("sari"),
      "hasil uji tidak lolos",
    );

    expect(hasil.ok).toBe(true);
    expect(audit.mock.calls[0][0]).toMatchObject({
      login: "sari",
      action: "reject",
      target: APP,
      lingkungan: "staging",
      exit: 0,
    });
  });

  it("keputusan yang ditolak guard tidak menulis baris audit", async () => {
    // Pembuat release tidak boleh menyetujui rilisnya sendiri: 403, ledger utuh,
    // dan audit tidak boleh mengklaim ada keputusan yang terjadi.
    const berkas = ledgerTemp(menungguPersetujuan(1, "budi"));
    const audit = vi.fn();

    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas, audit }).approve(ID, orang("budi"), CATATAN);

    expect(hasil).toMatchObject({ ok: false, status: 403 });
    expect(audit).not.toHaveBeenCalled();
    expect(eventsDi(berkas)).toHaveLength(4);
  });
});

describe("jejak audit approve", () => {
  it("menolak persetujuan tanpa catatan (400) dan tidak menulis event", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(
      ID,
      orang("budi"),
      "   ",
    );

    expect(hasil).toMatchObject({ ok: false, status: 400 });
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("menolak persetujuan kalau kartu rilisnya belum pernah dibuka (409)", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const hasil = await hatchApprovals({ sudahDibuka: async () => false, ledger: () => berkas }).approve(
      ID,
      orang("budi"),
      CATATAN,
    );

    expect(hasil).toMatchObject({ ok: false, status: 409 });
    expect(hasil.ok === false ? hasil.error : "").toContain("buka");
    expect(eventsDi(berkas)).toHaveLength(4);
  });

  it("gerbang buka diperiksa per akun, bukan per rilis", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const diperiksa: string[] = [];
    const hasil = await hatchApprovals({
      ledger: () => berkas,
      sudahDibuka: async (login, id) => {
        diperiksa.push(`${login}:${id}`);
        return login === "siti";
      },
    }).approve(ID, orang("budi"), CATATAN);

    expect(diperiksa).toEqual([`budi:${ID}`]);
    expect(hasil).toMatchObject({ ok: false, status: 409 });
  });

  it("menyimpan catatan di event approved dan di rilis", async () => {
    const berkas = ledgerTemp(menungguPersetujuan());
    const hasil = await hatchApprovals({ sudahDibuka, ledger: () => berkas }).approve(
      ID,
      orang("budi"),
      CATATAN,
    );

    expect(hasil.ok && hasil.release.catatan).toBe(CATATAN);
    expect(eventsDi(berkas)[4]).toMatchObject({ kind: "approved", catatan: CATATAN });
  });
});
