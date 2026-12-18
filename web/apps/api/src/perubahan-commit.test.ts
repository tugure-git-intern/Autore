import { describe, expect, it } from "vitest";

import {
  bacaIsiPerubahan,
  bacaPerubahan,
  type ExecGit,
  uraiAngkaBaris,
  uraiPerubahan,
} from "./perubahan-commit";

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
function blokPer(keluaran: string): Map<string, string[]> {
  const blok = new Map<string, string[]>();
  for (const baris of keluaran.split("\n")) {
    if (baris.startsWith("\u0001")) {
      blok.set(baris.slice(1).trim(), []);
      continue;
    }
    const terakhir = [...blok.values()].pop();
    if (terakhir && baris !== "") terakhir.push(baris);
  }
  return blok;
}

function execPalsu(
  keluaran: string,
  sah: readonly string[] | null = null,
  numstat = "",
  /** Kalau diisi, setiap panggilan git dicatat di sini (untuk memeriksa urutannya). */
  catatan: string[][] = [],
): ExecGit {
  const blok = blokPer(keluaran);
  const blokAngka = blokPer(numstat);

  return async (_cwd, args, masukan) => {
    catatan.push([...args]);
    if (args[0] === "cat-file") {
      return (masukan ?? "")
        .trim()
        .split("\n")
        .filter((baris) => baris !== "")
        .map((sha) => (sah === null || sah.includes(sha) ? `${sha} commit 12` : `${sha} missing`))
        .join("\n");
    }
    const angka = args.includes("--numstat");
    const sumber = angka ? blokAngka : blok;
    return args
      .slice(4)
      .filter((sha) => sumber.has(sha))
      .map((sha) => [`\u0001${sha}`, ...(sumber.get(sha) ?? [])].join("\n"))
      .join("\n");
  };
}

describe("uraiPerubahan", () => {
  it("membaca status dan nama berkas, termasuk penggantian nama", () => {
    const peta = uraiPerubahan(KELUARAN);
    expect(peta.get("aaa111")).toEqual([
      { status: "diubah", berkas: "VERSION", tambah: null, hapus: null },
      { status: "ditambah", berkas: "server.py", tambah: null, hapus: null },
    ]);
    expect(peta.get("bbb222")).toEqual([
      { status: "dinamai", berkas: "baru.py", tambah: null, hapus: null },
      { status: "dihapus", berkas: "hapus.py", tambah: null, hapus: null },
    ]);
  });

  it("mengabaikan baris yang bukan status berkas", () => {
    const peta = uraiPerubahan(["\u0001aaa111", "M\tVERSION", "sampah tanpa tab", "X\taneh"].join("\n"));
    expect(peta.get("aaa111")).toEqual([{ status: "diubah", berkas: "VERSION", tambah: null, hapus: null }]);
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
      { status: "diubah", berkas: "VERSION", tambah: null, hapus: null },
      { status: "ditambah", berkas: "server.py", tambah: null, hapus: null },
    ]);
    expect(peta.get("bbb222")).toEqual([
      { status: "dinamai", berkas: "baru.py", tambah: null, hapus: null },
      { status: "dihapus", berkas: "hapus.py", tambah: null, hapus: null },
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
    // Tarik ref dulu boleh; yang penting tidak ada `log` tanpa sha yang sah.
    expect(panggilan.filter((nama) => nama !== "fetch")).toEqual(["cat-file"]);
  });

  it("menarik ref dulu supaya commit yang baru dipush terbaca", async () => {
    const catatan: string[][] = [];
    await bacaPerubahan(
      new Map([["cek-tertarik", ["aaa111"]]]),
      execPalsu(KELUARAN, ["aaa111"], "", catatan),
      () => "/ws-tarik",
    );

    expect(catatan[0]).toEqual(["fetch", "--prune", "--quiet", "origin"]);
    expect(catatan[1]?.[0]).toBe("cat-file");
  });

  it("tidak menarik ref lagi dalam lima menit untuk salinan yang sama", async () => {
    const catatan: string[][] = [];
    const exec = execPalsu(KELUARAN, ["aaa111"], "", catatan);
    const sha = new Map([["cek-sekali", ["aaa111"]]]);

    await bacaPerubahan(sha, exec, () => "/ws-sekali");
    await bacaPerubahan(sha, exec, () => "/ws-sekali");

    expect(catatan.filter((args) => args[0] === "fetch")).toHaveLength(1);
  });

  it("tarikan yang gagal tetap memakai salinan lokal", async () => {
    const exec: ExecGit = async (_cwd, args, masukan) => {
      if (args[0] === "fetch") throw new Error("fatal: unable to access remote");
      if (args[0] === "cat-file") return `${(masukan ?? "").trim()} commit 12`;
      return args.includes("--numstat") ? "" : KELUARAN;
    };

    const peta = await bacaPerubahan(new Map([["cek-luring", ["aaa111"]]]), exec, () => "/ws-luring");
    expect(peta.get("aaa111")).toEqual([
      { status: "diubah", berkas: "VERSION", tambah: null, hapus: null },
      { status: "ditambah", berkas: "server.py", tambah: null, hapus: null },
    ]);
  });
});

describe("uraiAngkaBaris", () => {
  it("membaca jumlah baris ditambah/dihapus per berkas", () => {
    const peta = uraiAngkaBaris(
      ["\u0001aaa111", "1\t2\tVERSION", "38\t0\tDockerfile"].join("\n"),
    );
    expect([...(peta.get("aaa111") ?? [])]).toEqual([
      ["VERSION", { tambah: 1, hapus: 2 }],
      ["Dockerfile", { tambah: 38, hapus: 0 }],
    ]);
  });

  it("berkas biner ditandai kosong, bukan nol baris", () => {
    const peta = uraiAngkaBaris(["\u0001aaa111", "-\t-\tlogo.png"].join("\n"));
    expect(peta.get("aaa111")?.get("logo.png")).toEqual({ tambah: null, hapus: null });
  });

  it("baris tanpa tab ketiga diabaikan", () => {
    const peta = uraiAngkaBaris(["\u0001aaa111", "sampah"].join("\n"));
    expect(peta.get("aaa111")?.size).toBe(0);
  });
});

describe("bacaPerubahan dengan angka baris", () => {
  const NUMSTAT = [
    "\u0001aaa111",
    "1\t1\tVERSION",
    "-\t-\tlogo.png",
    "12\t0\tserver.py",
    "\u0001bbb222",
    "0\t7\thapus.py",
  ].join("\n");

  it("menempelkan angka baris ke berkas yang cocok", async () => {
    const peta = await bacaPerubahan(
      new Map([["cek", ["aaa111", "bbb222"]]]),
      execPalsu(KELUARAN, null, NUMSTAT),
      () => "/ws",
    );
    expect(peta.get("aaa111")).toEqual([
      { status: "diubah", berkas: "VERSION", tambah: 1, hapus: 1 },
      { status: "ditambah", berkas: "server.py", tambah: 12, hapus: 0 },
    ]);
    expect(peta.get("bbb222")).toEqual([
      { status: "dinamai", berkas: "baru.py", tambah: null, hapus: null },
      { status: "dihapus", berkas: "hapus.py", tambah: 0, hapus: 7 },
    ]);
  });

  it("numstat gagal tidak menghapus daftar berkasnya", async () => {
    const exec: ExecGit = async (cwd, args, masukan) => {
      if (args[0] === "cat-file") return (masukan ?? "").trim().split("\n").map((s) => `${s} commit 1`).join("\n");
      if (args.includes("--numstat")) throw new Error("numstat tak didukung");
      return execPalsu(KELUARAN)(cwd, args, masukan);
    };
    const peta = await bacaPerubahan(new Map([["cek", ["aaa111"]]]), exec, () => "/ws");
    expect(peta.get("aaa111")).toEqual([
      { status: "diubah", berkas: "VERSION", tambah: null, hapus: null },
      { status: "ditambah", berkas: "server.py", tambah: null, hapus: null },
    ]);
  });
});

describe("bacaIsiPerubahan", () => {
  const PATCH = [
    "diff --git a/VERSION b/VERSION",
    "--- a/VERSION",
    "+++ b/VERSION",
    "@@ -1 +1 @@",
    "-1.0.0",
    "+1.0.1",
    "",
  ].join("\n");

  /**
   * Git palsu. `cat-file` meniru kelakuan git sungguhan: sha pendek tetap
   * dijawab dengan bentuk panjangnya, dan urutan barisnya mengikuti masukan.
   */
  function execIsi(keluaran: string, hilang: readonly string[] = []): ExecGit {
    return async (_cwd, args, masukan) => {
      if (args[0] === "cat-file") {
        return (masukan ?? "")
          .trim()
          .split("\n")
          .filter((baris) => baris !== "")
          .map((sha) => (hilang.includes(sha) ? `${sha} missing` : `${sha.padEnd(40, "0")} commit 12`))
          .join("\n");
      }
      if (args[0] === "show") return keluaran;
      return "";
    };
  }

  it("mengembalikan teks perubahannya apa adanya", async () => {
    const isi = await bacaIsiPerubahan("cek", "aaa111", undefined, execIsi(PATCH), () => "/ws");
    expect(isi).toEqual({ sha: "aaa111", teks: PATCH, dipotong: false });
  });

  it("meminta git show tanpa kepala commit dan tanpa warna", async () => {
    const catatan: string[][] = [];
    const exec: ExecGit = async (_cwd, args) => {
      catatan.push([...args]);
      return args[0] === "cat-file" ? "aaa111 commit 12" : "";
    };
    await bacaIsiPerubahan("cek", "aaa111", undefined, exec, () => "/ws");

    const show = catatan.find((args) => args[0] === "show");
    expect(show).toContain("--patch");
    expect(show).toContain("--format=");
    expect(show).toContain("--no-color");
    // Commit yang diminta adalah sha YANG SUDAH dipastikan ada di salinan repo.
    expect(show?.at(-1)).toBe("aaa111");
  });


  it("path membatasi git show ke satu berkas", async () => {
    const catatan: string[][] = [];
    const exec: ExecGit = async (_cwd, args) => {
      catatan.push([...args]);
      return args[0] === "cat-file" ? "aaa111 commit 12" : PATCH;
    };
    const isi = await bacaIsiPerubahan("cek", "aaa111", "berkas-uji/uji-01.md", exec, () => "/ws");

    const show = catatan.find((args) => args[0] === "show");
    expect(show?.slice(-2)).toEqual(["--", "berkas-uji/uji-01.md"]);
    expect(isi?.teks).toBe(PATCH);
  });

  it("sha yang tidak ada di salinan repo dijawab null, bukan teks kosong", async () => {
    const isi = await bacaIsiPerubahan("cek", "ccc333", undefined, execIsi(PATCH, ["ccc333"]), () => "/ws");
    expect(isi).toBeNull();
  });

  it("sha pendek tetap dilayani: git menulis bentuk panjangnya", async () => {
    const isi = await bacaIsiPerubahan("cek", "aaa111", undefined, execIsi(PATCH), () => "/ws");
    expect(isi?.teks).toBe(PATCH);
  });

  it("commit raksasa dipotong di batas baris dan ditandai", async () => {
    const besar = Array.from({ length: 30_000 }, (_, i) => `+baris ${i}`).join("\n");
    const isi = await bacaIsiPerubahan("cek", "aaa111", undefined, execIsi(besar), () => "/ws");

    expect(isi?.dipotong).toBe(true);
    expect(isi?.teks.length).toBeLessThanOrEqual(200_000);
    // Tidak ada baris yang terbelah tengah.
    expect(isi?.teks.split("\n").every((baris) => /^\+baris \d+$/.test(baris))).toBe(true);
  });
});
