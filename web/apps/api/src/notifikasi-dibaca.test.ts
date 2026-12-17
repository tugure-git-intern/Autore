import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { bacaPenandaDibaca, jalurPenandaDibaca, tandaiDibaca } from "./notifikasi-dibaca";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "notif-dibaca-"));
});

describe("penanda notifikasi sudah dibaca", () => {
  it("belum ada berkas berarti belum pernah dibaca", async () => {
    expect(await bacaPenandaDibaca(jalurPenandaDibaca(dir))).toEqual({});
  });

  it("catatan tiap akun tidak saling menimpa", async () => {
    const jalur = jalurPenandaDibaca(dir);
    await tandaiDibaca("budi", "2026-12-13T10:20:00Z", jalur);
    await tandaiDibaca("siti", "2026-12-13T11:00:00Z", jalur);

    expect(await bacaPenandaDibaca(jalur)).toEqual({
      budi: "2026-12-13T10:20:00Z",
      siti: "2026-12-13T11:00:00Z",
    });
  });

  it("waktu tidak mundur, jadi peramban berjam telat tidak membuka ulang", async () => {
    const jalur = jalurPenandaDibaca(dir);
    await tandaiDibaca("budi", "2026-12-13T11:00:00Z", jalur);

    expect(await tandaiDibaca("budi", "2026-12-13T09:00:00Z", jalur)).toEqual({
      terakhir_dibaca: "2026-12-13T11:00:00Z",
    });
    expect((await bacaPenandaDibaca(jalur)).budi).toBe("2026-12-13T11:00:00Z");
  });

  it("berkas rusak atau entri aneh tidak menjatuhkan pembacaan", async () => {
    const jalur = jalurPenandaDibaca(dir);
    await writeFile(jalur, "{bukan json", "utf8");
    expect(await bacaPenandaDibaca(jalur)).toEqual({});

    await writeFile(
      jalur,
      JSON.stringify({ budi: 42, " ": "2026-12-13T10:00:00Z", siti: "2026-12-13T10:00:00Z" }),
      "utf8",
    );
    expect(await bacaPenandaDibaca(jalur)).toEqual({ siti: "2026-12-13T10:00:00Z" });
  });

  it("login kosong tidak menulis apa pun", async () => {
    const jalur = jalurPenandaDibaca(dir);
    expect(await tandaiDibaca("", "2026-12-13T10:20:00Z", jalur)).toEqual({ terakhir_dibaca: "" });
    expect(await bacaPenandaDibaca(jalur)).toEqual({});
  });
});
