import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catatAudit, jalurAudit, bacaAudit } from "./audit";

const BARIS = {
  login: "MAliffadlan",
  email: "maliffadlan@users.noreply.github.com",
  action: "deploy",
  target: "java-tes",
  exit: 0,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  delete process.env.AUTORE_AUDIT_LOG;
});

describe("catatAudit", () => {
  it("menulis satu baris JSONL, sekaligus membuat folder state yang belum ada", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-"));
    const jalur = join(dir, "state", "autore", "audit.log");
    vi.spyOn(console, "log").mockImplementation(() => {});

    await catatAudit(BARIS, jalur);

    const isi = (await readFile(jalur, "utf8")).trim().split("\n");
    expect(isi).toHaveLength(1);
    expect(JSON.parse(isi[0])).toMatchObject(BARIS);
    expect(JSON.parse(isi[0]).ts).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it("membatasi folder dan berkas audit untuk pemilik saja", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-mode-"));
    const stateDir = join(dir, "state");
    const jalur = join(stateDir, "autore", "audit.log");
    vi.stubEnv("XDG_STATE_HOME", stateDir);
    vi.spyOn(console, "log").mockImplementation(() => {});

    await catatAudit(BARIS);

    expect((await stat(stateDir)).mode & 0o777).toBe(0o710);
    expect((await stat(join(stateDir, "autore"))).mode & 0o777).toBe(0o700);
    expect((await stat(jalur)).mode & 0o777).toBe(0o600);
  });

  it("merapatkan folder dan berkas lama yang dibuat longgar", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-mode-lama-"));
    const stateDir = join(dir, "state");
    const folder = join(stateDir, "autore");
    const jalur = join(folder, "audit.log");
    vi.stubEnv("XDG_STATE_HOME", stateDir);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await mkdir(folder, { recursive: true });
    await chmod(stateDir, 0o775);
    await chmod(folder, 0o775);
    await writeFile(jalur, "");
    await chmod(jalur, 0o664);

    await catatAudit(BARIS);

    expect((await stat(stateDir)).mode & 0o777).toBe(0o710);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    expect((await stat(jalur)).mode & 0o777).toBe(0o600);
  });

  it("membatasi local parent ke 0750 bila audit pakai default", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-state-shared-"));
    const localDir = join(dir, ".local");
    const stateDir = join(localDir, "state");
    const jalur = join(stateDir, "autore", "audit.log");
    vi.stubEnv("HOME", dir);
    vi.stubEnv("XDG_STATE_HOME", undefined);
    vi.spyOn(console, "log").mockImplementation(() => {});

    await catatAudit(BARIS);

    expect((await stat(localDir)).mode & 0o777).toBe(0o750);
    expect((await stat(stateDir)).mode & 0o777).toBe(0o710);
    expect((await stat(join(stateDir, "autore"))).mode & 0o777).toBe(0o700);
    expect((await stat(jalur)).mode & 0o777).toBe(0o600);
  });

  it("tidak mengubah izin folder custom", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-custom-"));
    await chmod(dir, 0o777);
    vi.spyOn(console, "log").mockImplementation(() => {});

    await catatAudit(BARIS, join(dir, "audit.log"));

    expect((await stat(dir)).mode & 0o777).toBe(0o777);
    expect((await stat(join(dir, "audit.log"))).mode & 0o777).toBe(0o600);
  });

  it("menambah baris, bukan menimpa: lima engineer = lima baris", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-"));
    const jalur = join(dir, "audit.log");
    vi.spyOn(console, "log").mockImplementation(() => {});

    for (const orang of ["MAliffadlan", "tugure-git-intern", "budi", "siti", "andi"]) {
      await catatAudit({ ...BARIS, login: orang }, jalur);
    }

    const baris = (await readFile(jalur, "utf8")).trim().split("\n");
    expect(baris).toHaveLength(5);
    expect(baris.map((b) => JSON.parse(b).login)).toEqual([
      "MAliffadlan",
      "tugure-git-intern",
      "budi",
      "siti",
      "andi",
    ]);
  });

  it("tidak melempar saat jalur tidak bisa ditulis — audit tidak boleh menggagalkan aksi", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-"));
    // `audit.log` "di dalam" sebuah berkas: mkdir/append gagal, tapi aksi tetap jalan.
    await writeFile(join(dir, "bukan-folder"), "");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const keluhan = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      catatAudit(BARIS, join(dir, "bukan-folder", "audit.log")),
    ).resolves.toBeUndefined();

    expect(keluhan).toHaveBeenCalledTimes(1);
  });
});

describe("jalurAudit", () => {
  it("default: $XDG_STATE_HOME/autore/audit.log", () => {
    vi.stubEnv("XDG_STATE_HOME", "/tmp/state-uji");

    expect(jalurAudit()).toBe("/tmp/state-uji/autore/audit.log");
  });

  it("AUTORE_AUDIT_LOG menang atas default (dipakai di tes dan kalau state dipindah)", () => {
    vi.stubEnv("AUTORE_AUDIT_LOG", "/tmp/audit-lain.log");

    expect(jalurAudit()).toBe("/tmp/audit-lain.log");
  });
});

describe("bacaAudit", () => {
  it("mengembalikan array kosong jika berkas audit belum ada", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-empty-"));
    const hasil = await bacaAudit(100, join(dir, "tidak-ada.log"));
    expect(hasil).toEqual([]);
  });

  it("membaca baris JSONL, mem-parse atribut, urut terbaru duluan (ts descending)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-read-"));
    const jalur = join(dir, "audit.log");
    const baris1 = { ts: "2026-11-06T10:00:00.000Z", login: "user1", email: "u1@tugu.com", action: "scan", target: "app1", exit: 0 };
    const baris2 = { ts: "2026-11-07T12:00:00.000Z", login: "user2", email: "u2@tugu.com", action: "deploy", target: "app2", exit: 0 };
    const baris3 = { ts: "2026-11-08T08:00:00.000Z", login: "user3", email: "u3@tugu.com", action: "quick-start", target: "app3", exit: 1 };
    await writeFile(jalur, `${JSON.stringify(baris1)}\n${JSON.stringify(baris2)}\n${JSON.stringify(baris3)}\n`, "utf8");

    const hasil = await bacaAudit(100, jalur);
    expect(hasil).toHaveLength(3);
    // Terbaru (baris3) harus di urutan index 0
    // `lingkungan` dinormalkan jadi string kosong untuk baris lama tanpa field itu.
    expect(hasil[0]).toEqual({ ...baris3, lingkungan: "", versi: "", penyetuju: "" });
    expect(hasil[1]).toEqual({ ...baris2, lingkungan: "", versi: "", penyetuju: "" });
    expect(hasil[2]).toEqual({ ...baris1, lingkungan: "", versi: "", penyetuju: "" });
  });

  it("membatasi jumlah baris sesuai parameter max", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-limit-"));
    const jalur = join(dir, "audit.log");
    let content = "";
    for (let i = 1; i <= 10; i++) {
      const pad = i.toString().padStart(2, "0");
      const b = { ts: `2026-11-08T00:${pad}:00.000Z`, login: `user${i}`, email: `u${i}@t.com`, action: "deploy", target: `app${pad}`, exit: 0 };
      content += JSON.stringify(b) + "\n";
    }
    await writeFile(jalur, content, "utf8");

    const hasil = await bacaAudit(3, jalur);
    expect(hasil).toHaveLength(3);
    expect(hasil[0].target).toBe("app10");
    expect(hasil[1].target).toBe("app09");
    expect(hasil[2].target).toBe("app08");
  });

  it("mengabaikan baris kosong atau bukan JSON yang sah", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-corrupt-"));
    const jalur = join(dir, "audit.log");
    const barisSah = { ts: "2026-11-08T10:00:00.000Z", login: "user1", email: "u1@t.com", action: "deploy", target: "app1", exit: 0 };
    await writeFile(jalur, `\n{bukan json}\n${JSON.stringify(barisSah)}\n   \n`, "utf8");

    const hasil = await bacaAudit(100, jalur);
    expect(hasil).toEqual([{ ...barisSah, lingkungan: "", versi: "", penyetuju: "" }]);
  });
});
describe("bacaAudit — QA audit log", () => {
  it("menjaga 10.000 baris tetap responsif: hanya 100 baris terbaru yang dihasilkan", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-besar-"));
    const jalur = join(dir, "audit.log");
    const baris: string[] = [];
    for (let i = 1; i <= 10_000; i++) {
      baris.push(
        JSON.stringify({
          ts: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
          login: `user${i}`,
          email: `u${i}@tugu.com`,
          action: "deploy",
          target: `app${i}`,
          exit: 0,
        }),
      );
    }
    await writeFile(jalur, `${baris.join("\n")}\n`, "utf8");

    const mulai = Date.now();
    const hasil = await bacaAudit(100, jalur);
    const durasi = Date.now() - mulai;

    expect(hasil).toHaveLength(100);
    expect(hasil[0].target).toBe("app10000");
    expect(hasil[99].target).toBe("app9901");
    expect(durasi).toBeLessThan(1000);
  });

  it("melengkapi baris yang field-nya hilang: string kosong dan exit null, bukan undefined", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-kurang-"));
    const jalur = join(dir, "audit.log");
    await writeFile(
      jalur,
      `${JSON.stringify({ ts: "2026-11-08T10:00:00.000Z", action: "deploy" })}\n`,
      "utf8",
    );

    const [baris] = await bacaAudit(100, jalur);

    expect(baris).toEqual({
      ts: "2026-11-08T10:00:00.000Z",
      action: "deploy",
      login: "",
      email: "",
      target: "",
      exit: null,
      lingkungan: "",
      versi: "",
      penyetuju: "",
    });
  });
});

describe("lingkungan pada baris audit", () => {
  it("lingkungan ikut tersimpan dan terbaca kembali, aksi tanpa lingkungan tetap kosong", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-"));
    const jalur = join(dir, "audit.log");
    vi.spyOn(console, "log").mockImplementation(() => {});

    await catatAudit({ ...BARIS, action: "promote", lingkungan: "production", exit: 0 }, jalur);
    await catatAudit({ ...BARIS, action: "connect", exit: 0 }, jalur);

    const hasil = await bacaAudit(10, jalur);
    expect(hasil).toHaveLength(2);
    // Urut terbaru dulu: connect tanpa lingkungan, lalu promote production.
    expect(hasil[0]).toMatchObject({ action: "connect", lingkungan: "" });
    expect(hasil[1]).toMatchObject({ action: "promote", lingkungan: "production" });
  });
});

describe("versi dan penyetuju pada baris audit", () => {
  it("tersimpan dan terbaca kembali untuk baris promosi", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-versi-"));
    const jalur = join(dir, "audit.log");
    vi.spyOn(console, "log").mockImplementation(() => {});

    await catatAudit(
      { ...BARIS, action: "promote", lingkungan: "production", versi: "1.0.1", penyetuju: "ryusicode" },
      jalur,
    );

    const [baris] = await bacaAudit(10, jalur);
    expect(baris).toMatchObject({ versi: "1.0.1", penyetuju: "ryusicode" });
  });

  it("baris lama tanpa kedua field jadi string kosong, bukan undefined", async () => {
    const dir = await mkdtemp(join(tmpdir(), "autore-audit-lama-"));
    const jalur = join(dir, "audit.log");
    await writeFile(jalur, `${JSON.stringify({ ...BARIS, ts: "2026-11-06T13:52:34.781Z" })}\n`);

    const [baris] = await bacaAudit(10, jalur);
    expect(baris.versi).toBe("");
    expect(baris.penyetuju).toBe("");
  });
});
