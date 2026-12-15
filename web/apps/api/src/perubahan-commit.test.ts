import { describe, expect, it } from "vitest";

import { bacaPerubahan, type ExecGit, uraiPerubahan } from "./perubahan-commit";

const KELUARAN = [
  "\u0001aaa111",
  "",
  "M\tVERSION",
  "A\tserver.py",
  "\u0001bbb222",
  "",
  "R100\tlama.py\tbaru.py",
  "D\thapus.py",
].join("\n");

/**
 * Git palsu yang meniru bentuk asli: `cat-file` menjawab `<sha> commit <ukuran>`
 * untuk sha yang dikenalnya (`sah` null = semua dikenali), dan `log --no-walk`
 * hanya mengembalikan blok commit yang diminta, bukan seluruh keluaran.
 */
function execPalsu(keluaran: string, sah: readonly string[] | null = null): ExecGit {
  const blok = new Map<string, string[]>();
  for (const baris of keluaran.split("\n")) {
    if (baris.startsWith("\u0001")) {
      blok.set(baris.slice(1).trim(), []);
      continue;
    }
    const terakhir = [...blok.values()].pop();
    if (terakhir && baris !== "") terakhir.push(baris);
  }

  return async (_cwd, args, masukan) => {
    if (args[0] === "cat-file") {
      return (masukan ?? "")
        .trim()
        .split("\n")
        .filter((baris) => baris !== "")
        .map((sha) => (sah === null || sah.includes(sha) ? `${sha} commit 12` : `${sha} missing`))
        .join("\n");
    }
    return args
      .slice(4)
      .filter((sha) => blok.has(sha))
      .map((sha) => [`\u0001${sha}`, ...(blok.get(sha) ?? [])].join("\n"))
      .join("\n");
  };
}

describe("uraiPerubahan", () => {
  it("membaca status dan nama berkas, termasuk penggantian nama", () => {
    const peta = uraiPerubahan(KELUARAN);
    expect(peta.get("aaa111")).toEqual([
      { status: "diubah", berkas: "VERSION" },
      { status: "ditambah", berkas: "server.py" },
    ]);
    expect(peta.get("bbb222")).toEqual([
      { status: "dinamai", berkas: "baru.py" },
      { status: "dihapus", berkas: "hapus.py" },
    ]);
  });

  it("mengabaikan baris yang bukan status berkas", () => {
    const peta = uraiPerubahan(["\u0001aaa111", "M\tVERSION", "sampah tanpa tab", "X\taneh"].join("\n"));
    expect(peta.get("aaa111")).toEqual([{ status: "diubah", berkas: "VERSION" }]);
  });

  it("commit tanpa perubahan tetap ada dengan daftar kosong", () => {
    expect(uraiPerubahan("\u0001aaa111\n").get("aaa111")).toEqual([]);
  });
});

describe("bacaPerubahan", () => {
  it("membaca nama berkas dan jenis perubahannya per commit", async () => {
    const peta = await bacaPerubahan(
      new Map([["cek", ["aaa111", "bbb222"]]]),
      execPalsu(KELUARAN),
      () => "/ws",
    );
    expect(peta.get("aaa111")).toEqual([
      { status: "diubah", berkas: "VERSION" },
      { status: "ditambah", berkas: "server.py" },
    ]);
    expect(peta.get("bbb222")).toEqual([
      { status: "dinamai", berkas: "baru.py" },
      { status: "dihapus", berkas: "hapus.py" },
    ]);
  });

  it("git gagal atau salinan tidak ada tidak menjatuhkan halaman", async () => {
    const exec: ExecGit = async () => {
      throw new Error("fatal: not a git repository");
    };
    await expect(
      bacaPerubahan(new Map([["cek", ["aaa111"]]]), exec, () => "/ws"),
    ).resolves.toEqual(new Map());
  });

  it("sha yang tidak ada di salinan repo tidak muncul di peta", async () => {
    const peta = await bacaPerubahan(
      new Map([["cek", ["aaa111", "ccc333"]]]),
      execPalsu(KELUARAN, ["aaa111"]),
      () => "/ws",
    );
    expect([...peta.keys()]).toEqual(["aaa111"]);
  });

  it("hanya memanggil git untuk app yang punya sha", async () => {
    const dikunjungi: string[] = [];
    const exec: ExecGit = async (cwd, args, masukan) => {
      dikunjungi.push(cwd);
      if (args[0] === "cat-file") {
        return (masukan ?? "").trim().split("\n").map((sha) => `${sha} commit 1`).join("\n");
      }
      return "";
    };
    await bacaPerubahan(new Map([["cek", ["aaa111"]], ["kosong", []]]), exec, () => "/ws");
    expect([...new Set(dikunjungi)]).toEqual(["/ws/cek"]);
  });

  it("tidak menjalankan git log kalau tak ada sha yang sah", async () => {
    const panggilan: string[] = [];
    const exec: ExecGit = async (_cwd, args) => {
      panggilan.push(args[0]);
      return "aaa111 missing";
    };
    await bacaPerubahan(new Map([["cek", ["aaa111"]]]), exec, () => "/ws");
    expect(panggilan).toEqual(["cat-file"]);
  });
});
