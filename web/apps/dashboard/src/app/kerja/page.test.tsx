import { susunKerja, type RunRecord } from "@autore/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/kerja-client";
import KerjaPage from "./page";

function run(isi: Partial<RunRecord> & { app: string; number: number }): RunRecord {
  return {
    status: "passed",
    duration_ms: 1000,
    started_at: "2026-12-14T02:00:00.000Z",
    commit_sha: "abc1234",
    author: "Alif <alif@tugu-re.com>",
    url: "http://jenkins/job/x/1",
    ...isi,
  };
}

const KERJA = susunKerja(
  [
    run({
      app: "cek-cek",
      number: 86,
      versi: "1.0.1",
      commit_subject: "chore: naikkan versi aplikasi ke 1.0.1",
    }),
    run({
      app: "cek",
      number: 50,
      status: "failed",
      started_at: "2026-12-12T02:00:00.000Z",
    }),
    run({
      app: "uji-dotnet-e2e",
      number: 28,
      author: "Budi <budi@tugu-re.com>",
      commit_subject: "fix: hapus URL http harfiah",
      started_at: "2026-12-13T02:00:00.000Z",
    }),
  ],
  "2026-12-14T03:00:00.000Z",
);

describe("KerjaPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("merender satu kartu per developer dengan kerja tiap build", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });

    render(<KerjaPage />);

    expect(screen.getByRole("heading", { name: "Rekap Kerja" })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/Alif <alif@tugu-re\.com>/).length).toBe(1));

    // Dua developer, bukan tiga: build `cek` tetap milik Alif, hanya gagal.
    expect(screen.getByText("Budi <budi@tugu-re.com>")).toBeTruthy();
    expect(
      screen.getByText("chore: naikkan versi aplikasi ke 1.0.1"),
    ).toBeTruthy();
    expect(screen.getByText("fix: hapus URL http harfiah")).toBeTruthy();
    // 3 build, 2 developer, 0 tanpa penulis.
    expect(screen.getByText(/3 build · 2 developer · 0 tanpa penulis/)).toBeTruthy();
    // Badge gagal hanya untuk developer yang punya build gagal.
    expect(screen.getAllByText("1 gagal")).toHaveLength(1);
  });

  it("build tanpa catatan commit menampilkan penanda, bukan baris kosong", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });
    render(<KerjaPage />);

    await waitFor(() => expect(screen.getAllByText("belum ada catatan commit").length).toBe(1));
  });

  it("keadaan kosong menjelaskan sebabnya", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({
      jenis: "ada",
      kerja: susunKerja([], "2026-12-14T03:00:00.000Z"),
    });
    render(<KerjaPage />);

    await waitFor(() =>
      expect(
        screen.getByText("Belum ada build yang bisa diatribusikan ke seorang penulis commit."),
      ).toBeTruthy(),
    );
    expect(screen.getByText(/0 build · 0 developer · 0 tanpa penulis/)).toBeTruthy();
  });

  it("menampilkan PR terbuka per aplikasi: apa yang dikerjakan dan di app mana", async () => {
    const denganPr = susunKerja(
      [run({ app: "cek", number: 62 })],
      "2026-12-14T03:00:00.000Z",
      [
        {
          app: "cek",
          nomor: 12,
          judul: "Fix login timeout",
          penulis: "budi",
          url: "https://github.com/MAliffadlan/cek/pull/12",
          dibuat_pada: "2026-12-11T02:00:00.000Z",
          draft: false,
        },
      ],
      "ok",
    );
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: denganPr });

    render(<KerjaPage />);

    await waitFor(() => expect(screen.getByText("Fix login timeout")).toBeTruthy());
    expect(screen.getByRole("heading", { name: "Pull request terbuka" })).toBeTruthy();
    expect(screen.getByText(/#12/)).toBeTruthy();
    expect(screen.getByText(/budi/)).toBeTruthy();
  });

  it("PR kosong dan PR tak terbaca dibedakan, bukan kotak merah", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({
      jenis: "ada",
      kerja: susunKerja([run({ app: "cek", number: 62 })], "2026-12-14T03:00:00.000Z", [], "ok"),
    });
    const pertama = render(<KerjaPage />);
    await waitFor(() =>
      expect(screen.getByText("Tidak ada pull request terbuka.")).toBeTruthy(),
    );
    pertama.unmount();

    vi.spyOn(klien, "fetchKerja").mockResolvedValue({
      jenis: "ada",
      kerja: susunKerja([run({ app: "cek", number: 62 })], "2026-12-14T03:00:00.000Z", [], "gagal"),
    });
    render(<KerjaPage />);
    await waitFor(() =>
      expect(
        screen.getByText("Pull request tidak bisa dibaca dari GitHub saat ini."),
      ).toBeTruthy(),
    );
  });

  it("PR dikelompokkan per aplikasi, bukan tabel datar lintas app", async () => {
    const duaApp = susunKerja(
      [run({ app: "cek", number: 62 })],
      "2026-12-14T03:00:00.000Z",
      [
        {
          app: "cek",
          nomor: 12,
          judul: "Fix login timeout",
          penulis: "budi",
          url: "https://github.com/MAliffadlan/cek/pull/12",
          dibuat_pada: "2026-12-11T02:00:00.000Z",
          draft: false,
        },
        {
          app: "kol",
          nomor: 7,
          judul: "Tambah endpoint klaim",
          penulis: "sari",
          url: "https://github.com/tugure-reasuransi/kol/pull/7",
          dibuat_pada: "2026-12-12T02:00:00.000Z",
          draft: false,
        },
      ],
      "ok",
    );
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: duaApp });

    const { container } = render(<KerjaPage />);
    await waitFor(() => expect(screen.getByText("Fix login timeout")).toBeTruthy());

    // Judul PR langsung terlihat: tidak ada yang perlu diklik untuk menemuinya.
    expect(screen.getByText("Tambah endpoint klaim")).toBeVisible();
    expect(screen.queryByText("Aplikasi")).toBeNull();

    // Blok PR bukan tabel, dan tidak ada daftar terlipat yang menyembunyikan judul.
    const blok = container.querySelector("section");
    expect(blok?.querySelector("table")).toBeNull();
    expect(blok?.querySelector("details")).toBeNull();

    // Nama app muncul sekali per kelompok, bukan diulang tiap baris.
    const labelApp = [...(blok?.querySelectorAll("li > span.font-mono") ?? [])]
      .map((el) => el.textContent ?? "")
      .filter((teks) => teks !== "");
    expect(labelApp).toEqual(["cek", "kol"]);
  });

  it("PR draft diberi penanda", async () => {
    const draft = susunKerja(
      [run({ app: "cek", number: 62 })],
      "2026-12-14T03:00:00.000Z",
      [
        {
          app: "cek",
          nomor: 13,
          judul: "WIP refactor",
          penulis: "sari",
          url: "https://github.com/MAliffadlan/cek/pull/13",
          dibuat_pada: "2026-12-12T02:00:00.000Z",
          draft: true,
        },
      ],
      "ok",
    );
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: draft });

    render(<KerjaPage />);
    await waitFor(() => expect(screen.getByText("draft")).toBeTruthy());
  });

  it("akun tanpa wewenang dan server rusak dibedakan", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "terlarang" });
    const pertama = render(<KerjaPage />);
    await waitFor(() =>
      expect(screen.getByText("Akun ini tidak berwenang membaca rekap kerja.")).toBeTruthy(),
    );
    // Halaman membaca sekali saat dipasang; ganti mock butuh render baru.
    pertama.unmount();

    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "gagal", pesan: "HTTP 500" });
    render(<KerjaPage />);
    await waitFor(() => expect(screen.getByText("Rekap kerja gagal dimuat")).toBeTruthy());
    expect(screen.getByText("HTTP 500")).toBeTruthy();
  });

  it("satu baris per commit, rincian berkasnya muncul saat dibuka", async () => {
    const kerja = susunKerja(
      [
        run({
          app: "cek",
          number: 116,
          commit_sha: "aaa",
          status: "failed",
          commit_subject: "chore: naikkan versi aplikasi ke 1.0.1",
        }),
        run({
          app: "cek",
          number: 115,
          commit_sha: "aaa",
          commit_subject: "chore: naikkan versi aplikasi ke 1.0.1",
          started_at: "2026-12-14T01:00:00.000Z",
        }),
        run({
          app: "cek",
          number: 114,
          commit_sha: "aaa",
          commit_subject: "chore: naikkan versi aplikasi ke 1.0.1",
          started_at: "2026-12-14T00:00:00.000Z",
        }),
      ],
      "2026-12-15T03:00:00.000Z",
      [],
      "ok",
      new Map([
        [
          "aaa",
          [
            { status: "diubah" as const, berkas: "VERSION", tambah: 1, hapus: 1 },
            { status: "ditambah" as const, berkas: "server.py", tambah: 12, hapus: 0 },
          ],
        ],
      ]),
    );
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja });

    render(<KerjaPage />);
    await waitFor(() => expect(screen.getByText("chore: naikkan versi aplikasi ke 1.0.1")).toBeTruthy());

    // Tiga build dari satu commit tampil sebagai satu baris, dengan jumlah buildnya.
    expect(screen.getByText("3 build")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(2); // kepala + satu baris pekerjaan

    // Rincian belum tampil sebelum dibuka.
    expect(screen.queryByText("VERSION")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Lihat perubahan/ }));
    expect(screen.getByText("VERSION")).toBeTruthy();
    expect(screen.getByText("server.py")).toBeTruthy();

    // Angka baris tiap berkas + totalnya sekali di baris pekerjaan.
    expect(screen.getByText("+12")).toBeTruthy();
    expect(screen.getByText("−1")).toBeTruthy();
    expect(screen.getByRole("button", { name: /\+13 −1/ })).toBeTruthy();
  });

  it("pekerjaan tanpa rincian memberi keterangan, bukan tombol", async () => {
    const kerja = susunKerja(
      [run({ app: "cek", number: 116, commit_sha: "aaa" })],
      "2026-12-15T03:00:00.000Z",
    );
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja });

    render(<KerjaPage />);

    await waitFor(() =>
      expect(screen.getByText("rincian perubahan belum tersedia")).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: /Lihat perubahan/ })).toBeNull();
  });

  it("menampilkan lima berkas lalu memperingkas sisanya", async () => {
    const berkas = Array.from({ length: 7 }, (_, i) => ({
      status: "diubah" as const,
      berkas: `berkas${i}.py`,
      tambah: 1,
      hapus: 0,
    }));
    const kerja = susunKerja(
      [run({ app: "cek", number: 116, commit_sha: "aaa", commit_subject: "fix: bersih-bersih" })],
      "2026-12-15T03:00:00.000Z",
      [],
      "ok",
      new Map([["aaa", berkas]]),
    );
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja });

    render(<KerjaPage />);
    await waitFor(() => expect(screen.getByText("fix: bersih-bersih")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Lihat perubahan/ }));

    expect(screen.getByText("berkas4.py")).toBeTruthy();
    expect(screen.queryByText("berkas5.py")).toBeNull();
    expect(screen.getByText("+2 berkas lain")).toBeTruthy();
    // Lima berkas yang tampil masing-masing membawa angkanya sendiri.
    expect(screen.getAllByText("−0")).toHaveLength(5);

    fireEvent.click(screen.getByText("+2 berkas lain"));
    expect(screen.getByText("berkas6.py")).toBeTruthy();
  });
});
