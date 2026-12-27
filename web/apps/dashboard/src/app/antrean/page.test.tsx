import { susunKerja, type ItemAntrean, type RunRecord } from "@autore/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/antrean-client";
import * as kerjaKlien from "@/lib/kerja-client";
import AntreanPage from "./page";

const COMMIT = "a".repeat(40);
const PENULIS = "Alif <alif@tugu-re.com>";

/**
 * Rekap Kerja seperti yang dibaca halaman antrean: satu commit untuk satu
 * aplikasi. `sha` bisa diganti supaya tes "commitnya tak dikenal" punya bahan.
 */
function kerja(sha: string = COMMIT) {
  const run: RunRecord = {
    status: "passed",
    duration_ms: 1000,
    started_at: "2026-12-16T04:00:00.000Z",
    app: "cek-cek",
    number: 140,
    commit_sha: sha,
    commit_subject: "feat: rilis baru",
    author: PENULIS,
    url: "http://jenkins/job/cek-cek/140",
    versi: "0.6.59",
  };
  return susunKerja(
    [run],
    "2026-12-16T05:00:00.000Z",
    [],
    "ok",
    new Map([[sha, [{ status: "diubah", berkas: "VERSION", tambah: 1, hapus: 0 }]]]),
  );
}

function item(ubah: Partial<ItemAntrean> = {}): ItemAntrean {
  return {
    id: `cek-cek:${COMMIT}:140`,
    app: "cek-cek",
    versi: "0.6.59",
    build: 140,
    commit_sha: COMMIT,
    commit_subject: "feat: rilis baru",
    dibuat_oleh: "maliffadlan",
    dibuat_pada: "2026-12-16T04:00:00Z",
    menunggu_sejak: "2026-12-16T04:10:00Z",
    dibuka_oleh: null,
    dibuka_pada: null,
    ...ubah,
  };
}

const KEDUA = item({
  id: `kol:${"b".repeat(40)}:9`,
  app: "kol",
  versi: null,
  build: 9,
  dibuka_oleh: "ryusicode",
  dibuka_pada: "2026-12-16T04:30:00Z",
});

describe("AntreanPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Halaman ini juga membaca Rekap Kerja; tes yang tidak mengujinya cukup
    // dapat jawaban "tanpa wewenang" supaya tak ada permintaan sungguhan.
    vi.spyOn(kerjaKlien, "fetchKerja").mockResolvedValue({ jenis: "terlarang" });
    vi.spyOn(kerjaKlien, "fetchIsiPerubahan").mockResolvedValue({ jenis: "kosong" });
  });

  it("menampilkan rilis yang belum dibuka lebih dulu dan menyembunyikan yang sudah", async () => {
    vi.spyOn(klien, "fetchAntrean").mockResolvedValue({
      dibuat_pada: "2026-12-16T05:00:00Z",
      items: [item(), KEDUA],
    });

    render(<AntreanPage />);

    await waitFor(() => expect(screen.getByTestId("kartu-antrean")).toBeTruthy());
    expect(screen.getByRole("heading", { name: "Antrean QA" })).toBeTruthy();
    expect(screen.getByText("cek-cek")).toBeTruthy();
    expect(screen.getByText("v0.6.59 · build #140")).toBeTruthy();
    // Chip di dalam kartu, bukan label penyaring yang berbunyi sama.
    expect(within(screen.getByTestId("kartu-antrean")).getByText("Belum dibuka")).toBeTruthy();
    expect(screen.queryByText("kol")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Semua" }));
    expect(screen.getByText("kol")).toBeTruthy();
    expect(screen.getByText(/Dibuka ryusicode/)).toBeTruthy();
  });

  it("mengganti label \"Diminta pipeline\" jadi masuk antrean dari pipeline", async () => {
    vi.spyOn(klien, "fetchAntrean").mockResolvedValue({
      dibuat_pada: "2026-12-16T05:00:00Z",
      items: [item({ dibuat_oleh: "pipeline" })],
    });

    render(<AntreanPage />);
    await waitFor(() => expect(screen.getByTestId("kartu-antrean")).toBeTruthy());

    expect(screen.getByText(/Masuk antrean dari pipeline/)).toBeTruthy();
    expect(screen.queryByText(/Diminta pipeline/)).toBeNull();
  });

  it("menandai kartu dibuka lewat server saat tautan Pipeline ditekan", async () => {
    const tandai = vi.spyOn(klien, "tandaiDibuka").mockResolvedValue({
      dibuka_oleh: "ryusicode",
      dibuka_pada: "2026-12-16T04:40:00Z",
    });
    vi.spyOn(klien, "fetchAntrean").mockResolvedValue({
      dibuat_pada: "2026-12-16T05:00:00Z",
      items: [item()],
    });

    render(<AntreanPage />);
    await waitFor(() => expect(screen.getByTestId("kartu-antrean")).toBeTruthy());

    fireEvent.click(screen.getByRole("link", { name: "Buka Pipeline" }));

    expect(tandai).toHaveBeenCalledWith(`cek-cek:${COMMIT}:140`);
    // Kartu yang sudah dibuka keluar dari daftar "Belum dibuka" — itu daftar
    // kerja QA, bukan arsip.
    await waitFor(() => expect(screen.queryByTestId("kartu-antrean")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Semua" }));
    expect(screen.getByText(/Dibuka ryusicode/)).toBeTruthy();
  });

  it("menampilkan penulis commit dan membuka rinciannya sebagai laci", async () => {
    // Build yang mengantre sengaja beda dari build terakhir commit itu di Rekap
    // Kerja (#140): lacinya harus menyebut yang mengantre, bukan yang lain.
    vi.spyOn(klien, "fetchAntrean").mockResolvedValue({
      dibuat_pada: "2026-12-16T05:00:00Z",
      items: [item({ build: 141 })],
    });
    vi.spyOn(kerjaKlien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: kerja() });

    render(<AntreanPage />);

    // Penulis diambil dari Rekap Kerja: antrean sendiri cuma menyimpan pengaju rilis.
    await waitFor(() => expect(screen.getByText("Kerja: Alif")).toBeTruthy());

    fireEvent.click(screen.getByTestId("buka-rincian"));

    const laci = screen.getByRole("dialog");
    expect(laci.textContent).toContain("Menunggu persetujuan: build #141");
    expect(laci.textContent).toContain("VERSION");
    expect(laci.textContent).toContain("Penulis = penulis commit");
    const tautan = screen.getByRole("link", { name: "Semua pekerjaan Alif" });
    expect(tautan.getAttribute("href")).toBe(`/kerja?dev=${encodeURIComponent(PENULIS)}`);
  });

  it("bilang jujur kalau commitnya belum ada di Rekap Kerja", async () => {
    vi.spyOn(klien, "fetchAntrean").mockResolvedValue({
      dibuat_pada: "2026-12-16T05:00:00Z",
      items: [item()],
    });
    vi.spyOn(kerjaKlien, "fetchKerja").mockResolvedValue({
      jenis: "ada",
      kerja: kerja("b".repeat(40)),
    });

    render(<AntreanPage />);
    await waitFor(() => expect(screen.getByTestId("kartu-antrean")).toBeTruthy());

    fireEvent.click(screen.getByTestId("buka-rincian"));

    expect(screen.getByRole("dialog").textContent).toContain("belum ada di Rekap Kerja");
  });

  it("menandai kartu sudah dibuka saat rinciannya ditutup, bukan saat dibuka", async () => {
    const tandai = vi.spyOn(klien, "tandaiDibuka").mockResolvedValue({
      dibuka_oleh: "ryusicode",
      dibuka_pada: "2026-12-16T04:40:00Z",
    });
    vi.spyOn(klien, "fetchAntrean").mockResolvedValue({
      dibuat_pada: "2026-12-16T05:00:00Z",
      items: [item()],
    });
    vi.spyOn(kerjaKlien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: kerja() });

    render(<AntreanPage />);
    await waitFor(() => expect(screen.getByTestId("kartu-antrean")).toBeTruthy());

    fireEvent.click(screen.getByTestId("buka-rincian"));
    // Selama lacinya terbuka kartunya tetap di daftar "Belum dibuka".
    expect(screen.getByTestId("kartu-antrean")).toBeTruthy();
    expect(tandai).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));

    expect(tandai).toHaveBeenCalledWith(`cek-cek:${COMMIT}:140`);
  });

  it("saat gagal memuat, hanya alert yang tampil tanpa kartu antrean kosong", async () => {
    vi.spyOn(klien, "fetchAntrean").mockRejectedValue(new klien.GalatAntrean("Server sibuk", 500));

    render(<AntreanPage />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toContain("Antrean gagal dimuat.");
    expect(screen.queryByText("Tidak ada yang menunggu persetujuan")).toBeNull();
  });

  it("menolak halaman untuk role di bawah QA alih-alih menampilkan daftar kosong", async () => {
    const muat = vi.spyOn(klien, "fetchAntrean");
    muat.mockRejectedValue(new klien.GalatAntrean("Aksi ini butuh role qa; role Anda dev.", 403));

    render(<AntreanPage />);

    await waitFor(() => expect(screen.getByText("Khusus QA")).toBeTruthy());
    expect(screen.queryByTestId("kartu-antrean")).toBeNull();
  });
});
