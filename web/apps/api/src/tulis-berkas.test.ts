import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bacaPenanda, tandaiDibuka } from "./antrean";
import { bacaPenandaDibaca, tandaiDibaca } from "./notifikasi-dibaca";
import { tulisBerkas } from "./allowlist-berkas";
import type { Role } from "@autore/contracts";

const folder = () => mkdtemp(join(tmpdir(), "autore-tulis-"));

describe("tulis bersamaan ke berkas state", () => {
  it("20 tandaiDibuka paralel: semua sukses dan semua penanda tersimpan", async () => {
    const dir = await folder();
    const jalur = join(dir, "antrean-dibuka.json");
    const hasil = await Promise.all(
      Array.from({ length: 20 }, (_, i) => tandaiDibuka(`qa${i}`, `app:abc:${i}`, jalur)),
    );
    expect(hasil).toHaveLength(20);
    const penanda = await bacaPenanda(jalur);
    expect(Object.keys(penanda)).toHaveLength(20);
  });

  it("20 tandaiDibaca paralel: semua sukses dan semua akun tercatat", async () => {
    const dir = await folder();
    const jalur = join(dir, "notifikasi-dibaca.json");
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        tandaiDibaca(`user${i}`, new Date(Date.UTC(2026, 11, 27, 0, 0, i)).toISOString(), jalur),
      ),
    );
    expect(Object.keys(await bacaPenandaDibaca(jalur))).toHaveLength(20);
  });

  it("20 tulisBerkas paralel: tidak ada ENOENT dan berkas tetap JSON sah", async () => {
    const dir = await folder();
    const jalur = join(dir, "allowed-users.json");
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        tulisBerkas(new Map<string, Role>([[`user${i}`, "dev"]]), jalur),
      ),
    );
    const isi = JSON.parse(await readFile(jalur, "utf8")) as Record<string, string>;
    // Seluruh peta ditulis ulang, jadi pemenangnya satu penulisan — yang
    // dibuktikan di sini: tidak ada ENOENT dan berkas tidak pernah separuh.
    expect(Object.keys(isi)).toHaveLength(1);
    expect(Object.values(isi)[0]).toBe("dev");
    expect((await readdir(dir)).filter((nama) => nama.includes(".tmp"))).toEqual([]);
  });
});
