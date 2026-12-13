import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { susunDokumenPeran, type BarisAuditPeran, type Role } from "@autore/contracts";

import { buatDocxPeran } from "./peran-docx";

/** Baca `word/document.xml` dari .docx yang baru dibuat (header lokal saja). */
function isiDokumen(berkas: Uint8Array): string {
  const buf = Buffer.from(berkas);
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const padat = buf.readUInt32LE(pos + 18);
    const namaLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const nama = buf.toString("utf8", pos + 30, pos + 30 + namaLen);
    const mulai = pos + 30 + namaLen + extraLen;
    if (nama === "word/document.xml") {
      return inflateRawSync(buf.subarray(mulai, mulai + padat)).toString("utf8");
    }
    pos = mulai + padat;
  }
  throw new Error("word/document.xml tidak ada di arsip");
}

const AKUN: Array<[string, Role]> = [
  ["tugure-git-intern", "admin"],
  ["ryusicode", "qa"],
];

function baris(isi: Partial<BarisAuditPeran> & { ts: string; action: string }): BarisAuditPeran {
  return { login: "maliffadlan2", target: "cek-cek", lingkungan: "production", exit: 0, ...isi };
}

function dokumen(audit: BarisAuditPeran[]) {
  return susunDokumenPeran({
    akun: new Map(AKUN),
    audit,
    dicetak_oleh: "tugure-git-intern",
    cetak_pada: "2026-12-13T12:00:00.000Z",
  });
}

describe("buatDocxPeran", () => {
  it("memuat kepala dokumen dan tabel akun dengan kuasa ganda", () => {
    const isi = isiDokumen(
      buatDocxPeran(
        dokumen([
          baris({ ts: "2026-12-09T16:01:10.899Z", action: "approve", lingkungan: "" }),
          baris({ ts: "2026-12-09T16:12:25.012Z", action: "promote" }),
        ]),
      ),
    );

    expect(isi).toContain("Dokumen Pemisahan Peran");
    expect(isi).toContain("tugure-git-intern");
    expect(isi).toContain("Kuasa ganda");
    expect(isi).toContain("ryusicode");
    // Dua keputusan, satu perubahan akun (tidak ada), dan satu catatan kuasa ganda.
    expect(isi).toContain("promote");
    expect(isi).toContain("Belum ada perubahan pengguna &amp; role di jendela ini.");
    expect(isi).toContain("Catatan");
  });

  it("menyatakan jendela kosong alih-alih membuat tabel hampa", () => {
    const isi = isiDokumen(buatDocxPeran(dokumen([])));

    expect(isi).toContain("Belum ada keputusan tercatat di jendela ini.");
    expect(isi).toContain("Belum ada perubahan pengguna &amp; role di jendela ini.");
    expect(isi).toContain("Belum ada keputusan rilis dalam 90 hari terakhir.");
  });

  it("memuat jejak perubahan akun saat ada", () => {
    const isi = isiDokumen(
      buatDocxPeran(
        dokumen([
          baris({
            ts: "2026-12-09T16:06:27.360Z",
            action: "settings-users",
            login: "tugure-git-intern",
            target: "users:5 andrian-maulana:qa→admin",
          }),
        ]),
      ),
    );

    expect(isi).toContain("Perubahan akun &amp; peran (1)");
    expect(isi).toContain("users:5 andrian-maulana:qa");
  });
});
