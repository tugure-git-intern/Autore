import { describe, expect, it } from "vitest";

import type { Role } from "@autore/contracts";

import type { BarisAuditLengkap } from "./audit";
import { getDokumenPeran } from "./peran";

function barisAudit(
  isi: Partial<BarisAuditLengkap> & { ts: string; action: string },
): BarisAuditLengkap {
  return {
    login: "maliffadlan2",
    email: "maliffadlan2@tugu-re.com",
    target: "cek-cek",
    exit: 0,
    lingkungan: "",
    versi: "",
    penyetuju: "",
    ...isi,
  };
}

const AKUN: Array<[string, Role]> = [
  ["ryusicode", "qa"],
  ["maliffadlan", "dev"],
  ["tugure-git-intern", "admin"],
];

describe("getDokumenPeran", () => {
  it("menggabungkan allowlist, audit, dan waktu cetak yang dipatok", async () => {
    const dokumen = await getDokumenPeran(
      "tugure-git-intern",
      () => new Map(AKUN),
      async () => [
        barisAudit({ ts: "2026-12-09T16:01:10.899Z", action: "approve" }),
        barisAudit({ ts: "2025-01-01T00:00:00.000Z", action: "promote" }),
      ],
      () => Date.parse("2026-12-13T12:00:00.000Z"),
    );

    expect(dokumen.dicetak_oleh).toBe("tugure-git-intern");
    expect(dokumen.cetak_pada).toBe("2026-12-13T12:00:00.000Z");
    expect(dokumen.ringkasan).toEqual({ admin: 1, qa: 1, dev: 1, total: 3 });
    expect(dokumen.keputusan.map((item) => item.aksi)).toEqual(["approve"]);
    expect(dokumen.baris_dibaca).toBe(2);
  });

  it("membaca allowlist ulang tiap panggilan, tidak menyimpan salinan", async () => {
    const akun = new Map<string, Role>(AKUN);
    const audit = async () => [] as BarisAuditLengkap[];

    const pertama = await getDokumenPeran("dev", () => new Map(akun), audit);
    akun.set("andrian-maulana", "admin");
    const kedua = await getDokumenPeran("dev", () => new Map(akun), audit);

    expect(pertama.ringkasan.admin).toBe(1);
    expect(kedua.ringkasan.admin).toBe(2);
  });

  it("meneruskan baris audit apa adanya, termasuk exit null", async () => {
    const dokumen = await getDokumenPeran(
      "dev",
      () => new Map(AKUN),
      async () => [barisAudit({ ts: "2026-12-09T16:11:53.397Z", action: "rollback", exit: null })],
    );

    expect(dokumen.keputusan[0]).toMatchObject({ aksi: "rollback", pelaku: "maliffadlan2", exit: null });
  });
});
