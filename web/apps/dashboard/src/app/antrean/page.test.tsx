import type { ItemAntrean } from "@autore/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/antrean-client";
import AntreanPage from "./page";

const COMMIT = "a".repeat(40);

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

  it("menolak halaman untuk role di bawah QA alih-alih menampilkan daftar kosong", async () => {
    const muat = vi.spyOn(klien, "fetchAntrean");
    muat.mockRejectedValue(new klien.GalatAntrean("Aksi ini butuh role qa; role Anda dev.", 403));

    render(<AntreanPage />);

    await waitFor(() => expect(screen.getByText("Khusus QA")).toBeTruthy());
    expect(screen.queryByTestId("kartu-antrean")).toBeNull();
  });
});
