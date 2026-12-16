import { describe, expect, it } from "vitest";
import { isAntreanPayload, validateAntreanPayload, type ItemAntrean } from "./antrean";

const COMMIT = "a".repeat(40);

function item(ubah: Partial<ItemAntrean> = {}): ItemAntrean {
  return {
    id: `cek-cek:${COMMIT}:140`,
    app: "cek-cek",
    versi: "0.6.59",
    build: 140,
    commit_sha: COMMIT,
    commit_subject: "feat: rilis",
    dibuat_oleh: "maliffadlan",
    dibuat_pada: "2026-12-16T04:00:00Z",
    menunggu_sejak: "2026-12-16T04:10:00Z",
    dibuka_oleh: null,
    dibuka_pada: null,
    ...ubah,
  };
}

describe("kontrak antrean QA", () => {
  it("menerima payload sah, termasuk baris yang sudah dibuka", () => {
    const payload = {
      dibuat_pada: "2026-12-16T05:00:00Z",
      items: [
        item(),
        item({ id: "lain", dibuka_oleh: "ryusicode", dibuka_pada: "2026-12-16T04:30:00Z" }),
      ],
    };
    expect(validateAntreanPayload(payload)).toBe(payload);
  });

  it("menolak kunci asing dan commit yang bukan sha 40 heks", () => {
    expect(isAntreanPayload({ dibuat_pada: "x", items: [{ ...item(), tambahan: 1 }] })).toBe(false);
    expect(isAntreanPayload({ dibuat_pada: "x", items: [item({ commit_sha: "abc" })] })).toBe(false);
  });

  it("menolak build pecahan dan penanda yang hanya separuh", () => {
    expect(isAntreanPayload({ dibuat_pada: "x", items: [item({ build: 1.5 })] })).toBe(false);
    expect(
      isAntreanPayload({ dibuat_pada: "x", items: [item({ dibuka_oleh: "ryusicode" })] }),
    ).toBe(false);
    expect(isAntreanPayload({ dibuat_pada: "x", items: [item({ dibuka_oleh: "" })] })).toBe(false);
  });
});
