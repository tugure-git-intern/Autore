import { describe, expect, it } from "vitest";

import {
  BATAS_AUDIT_PERAN,
  JENDELA_PERAN_HARI,
  susunDokumenPeran,
  validateDokumenPeran,
  type BarisAuditPeran,
} from "./peran";
import type { Role } from "./roles";

const AKUN: Array<[string, Role]> = [
  ["andrian-maulana", "admin"],
  ["maliffadlan", "dev"],
  ["maliffadlan2", "admin"],
  ["ryusicode", "qa"],
  ["tugure-git-intern", "admin"],
];

/** Baris audit: `exit` default 0, `lingkungan` default kosong. */
function baris(nilai: Partial<BarisAuditPeran> & { ts: string; action: string }): BarisAuditPeran {
  return {
    login: "maliffadlan2",
    target: "cek-cek",
    lingkungan: "",
    exit: 0,
    ...nilai,
  };
}

const CETAK = "2026-12-13T12:00:00.000Z";

function susun(audit: BarisAuditPeran[], cetak = CETAK) {
  return susunDokumenPeran({
    akun: new Map(AKUN),
    audit,
    dicetak_oleh: "tugure-git-intern",
    cetak_pada: cetak,
  });
}

describe("susunDokumenPeran", () => {
  it("menghitung kuasa approve/promote dari urutan peran, bukan daftar terpisah", () => {
    const dok = susun([]);
    const cari = (login: string) => dok.akun.find((item) => item.login === login);

    expect(cari("maliffadlan")).toMatchObject({
      peran: "dev",
      dapat_approve: false,
      dapat_promote: false,
      kuasa_ganda: false,
    });
    expect(cari("ryusicode")).toMatchObject({
      peran: "qa",
      dapat_approve: true,
      dapat_promote: false,
      kuasa_ganda: false,
    });
    expect(cari("tugure-git-intern")).toMatchObject({
      peran: "admin",
      dapat_approve: true,
      dapat_promote: true,
      kuasa_ganda: true,
    });
  });

  it("mengurutkan akun dari peran tertinggi lalu oleh login", () => {
    const dok = susun([]);

    expect(dok.ringkasan).toEqual({ admin: 3, qa: 1, dev: 1, total: 5 });
    expect(dok.akun.map((item) => item.login)).toEqual([
      "andrian-maulana",
      "maliffadlan2",
      "tugure-git-intern",
      "ryusicode",
      "maliffadlan",
    ]);
  });

  it("membuang baris audit yang lebih tua dari jendela dan mencatatnya", () => {
    const dok = susun([
      baris({ ts: "2026-12-09T16:11:53.397Z", action: "promote", lingkungan: "production" }),
      baris({ ts: "2025-01-01T00:00:00.000Z", action: "approve" }),
    ]);

    expect(dok.keputusan).toHaveLength(1);
    expect(dok.keputusan[0]?.aksi).toBe("promote");
    expect(dok.baris_dibaca).toBe(2);
    expect(dok.catatan.some((teks) => teks.includes("lebih tua dari 90 hari"))).toBe(true);
  });

  it("menghitung rekap per aksi termasuk yang nol, dan tidak menyaring exit gagal", () => {
    const dok = susun([
      baris({ ts: "2026-12-09T16:01:10.899Z", action: "approve" }),
      baris({ ts: "2026-12-09T16:12:25.000Z", action: "promote", exit: 1, lingkungan: "production" }),
      baris({ ts: "2026-12-09T16:20:00.000Z", action: "deploy" }),
    ]);

    expect(dok.rekap_keputusan).toEqual([
      { aksi: "approve", jumlah: 1 },
      { aksi: "reject", jumlah: 0 },
      { aksi: "promote", jumlah: 1 },
      { aksi: "rollback", jumlah: 0 },
    ]);
    // Aksi yang gagal tetap tercatat: audit yang menyembunyikan kegagalan bukan bukti.
    expect(dok.keputusan.find((item) => item.aksi === "promote")?.exit).toBe(1);
    expect(dok.keputusan.map((item) => item.aksi)).not.toContain("deploy");
  });

  it("memisahkan jejak perubahan akun dan mengurutkan yang terbaru dulu", () => {
    const dok = susun([
      baris({
        ts: "2026-12-09T16:00:39.714Z",
        action: "settings-users",
        target: "users:5 +andrian-maulana:qa",
      }),
      baris({
        ts: "2026-12-09T16:06:27.360Z",
        action: "settings-users",
        login: "tugure-git-intern",
        target: "users:5 andrian-maulana:qa→admin",
      }),
    ]);

    expect(dok.perubahan_akun.map((item) => item.pelaku)).toEqual([
      "tugure-git-intern",
      "maliffadlan2",
    ]);
    expect(dok.perubahan_akun[0]?.target).toBe("users:5 andrian-maulana:qa→admin");
    expect(dok.keputusan).toHaveLength(0);
  });

  it("menyebut kuasa ganda dan jendela kosong sebagai catatan, bukan dibiarkan kosong", () => {
    const dok = susun([]);

    expect(dok.catatan.some((teks) => teks.includes("3 akun berperan admin"))).toBe(true);
    expect(dok.catatan.some((teks) => teks.includes("Belum ada keputusan rilis"))).toBe(true);
    expect(dok.catatan.some((teks) => teks.includes("Belum ada perubahan pengguna"))).toBe(true);
  });

  it("memisahkan peran hari ini dari pelaku yang tercatat di jejak", () => {
    const dok = susun([baris({ ts: "2026-12-09T16:01:10.899Z", action: "approve" })]);

    expect(
      dok.catatan.some((teks) => teks.includes("peran yang berlaku saat dokumen dibuat")),
    ).toBe(true);
  });

  it("memperingatkan saat jejak dipotong batas baca", () => {
    const penuh = Array.from({ length: BATAS_AUDIT_PERAN }, (_, i) =>
      baris({ ts: "2026-12-09T16:11:53.397Z", action: "approve", target: `app-${i}` }),
    );

    const dok = susun(penuh);

    expect(dok.baris_dibaca).toBe(BATAS_AUDIT_PERAN);
    expect(dok.catatan.some((teks) => teks.includes("baris audit terbaru saja"))).toBe(true);
    expect(dok.jendela_hari).toBe(JENDELA_PERAN_HARI);
  });

  it("memakai waktu cetak dari pemanggil supaya deterministik", () => {
    const dok = susun([], "2026-12-13T12:00:00.000Z");

    expect(dok.cetak_pada).toBe("2026-12-13T12:00:00.000Z");
    expect(dok.dicetak_oleh).toBe("tugure-git-intern");
  });
});

describe("validateDokumenPeran", () => {
  const dok = susun([
    baris({ ts: "2026-12-09T16:01:10.899Z", action: "approve" }),
    baris({ ts: "2026-12-09T16:00:39.714Z", action: "settings-users", target: "users:5" }),
  ]);

  it("menerima hasil susunan sendiri", () => {
    expect(validateDokumenPeran(dok)).toBe(dok);
  });

  it("menolak kunci tak dikenal dan exit yang bukan bilangan", () => {
    expect(() => validateDokumenPeran({ ...dok, ekstra: 1 })).toThrow(
      "invalid Autore dokumen peran payload",
    );
    expect(() =>
      validateDokumenPeran({
        ...dok,
        keputusan: [{ ...dok.keputusan[0], exit: "0" }],
      }),
    ).toThrow("invalid Autore dokumen peran payload");
  });

  it("menerima exit null (baris audit lama tanpa kolom exit)", () => {
    const denganNull = susun([baris({ ts: "2026-12-09T16:01:10.899Z", action: "approve", exit: null })]);

    expect(validateDokumenPeran(denganNull).keputusan[0]?.exit).toBeNull();
  });
});
