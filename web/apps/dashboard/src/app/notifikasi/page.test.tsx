import type { NotifikasiPayload } from "@autore/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/notifikasi-client";
import NotifikasiPage from "./page";

const payload: NotifikasiPayload = {
  generated_at: "2026-12-13T11:00:00Z",
  items: [
    {
      id: "event:cek-cek-76-deploy_result",
      ts: "2026-12-13T10:18:41Z",
      jenis: "versi",
      app: "cek-cek",
      pelaku: "tugure-git-intern",
      judul: "Versi cek-cek naik 1.0.0 → 1.0.1 (staging)",
      detail: "chore: naikkan versi",
      versi: "1.0.1",
      versi_sebelum: "1.0.0",
      hasil: "sukses",
      tautan: "/pipeline",
    },
  ],
  ringkas: { hari_ini: 5, gagal: 1, versi_naik: 1 },
};

describe("NotifikasiPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("merender header, ringkasan hari ini, dan feed", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload);

    render(<NotifikasiPage />);

    expect(screen.getByRole("heading", { name: "Notifikasi" })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(payload.items[0]!.judul)).toBeTruthy();
    });
    expect(screen.getByText("1 gagal · 1 versi naik · 5 aktivitas hari ini")).toBeTruthy();
  });

  it("mencatat kunjungan ke API dengan waktu kejadian terbaru", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload);
    const catat = vi.spyOn(klien, "catatSudahDibaca").mockResolvedValue();

    render(<NotifikasiPage />);

    await waitFor(() => expect(catat).toHaveBeenCalledWith("2026-12-13T10:18:41Z"));
  });

  it("menampilkan galat yang bisa dicoba lagi", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockRejectedValue(new Error("Gagal memuat notifikasi: HTTP 502"));

    render(<NotifikasiPage />);

    await waitFor(() => {
      expect(screen.getByText("Gagal memuat notifikasi: HTTP 502")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /coba lagi/i })).toBeTruthy();
  });

  it("feed kosong tidak menampilkan angka karangan", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue({
      generated_at: "2026-12-13T11:00:00Z",
      items: [],
      ringkas: { hari_ini: 0, gagal: 0, versi_naik: 0 },
    });

    render(<NotifikasiPage />);

    await waitFor(() => expect(screen.getByText("Belum ada aktivitas.")).toBeTruthy());
    expect(screen.getByText("Tidak ada yang gagal hari ini · 0 aktivitas")).toBeTruthy();
  });

  it("tidak mengaku nol aktivitas saat riwayat lama masih tampil", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue({
      generated_at: "2027-01-02T11:00:00Z",
      items: [payload.items[0]!],
      ringkas: { hari_ini: 0, gagal: 0, versi_naik: 0 },
    });

    render(<NotifikasiPage />);

    await waitFor(() =>
      expect(screen.getByText("Hari ini belum ada aktivitas · 1 kejadian sebelumnya")).toBeTruthy(),
    );
    expect(screen.queryByText(/Tidak ada yang gagal hari ini/)).toBeNull();
  });

  it("memakai ringkasan tenang saat tidak ada yang gagal", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue({
      generated_at: "2026-12-13T11:00:00Z",
      items: [payload.items[0]!],
      ringkas: { hari_ini: 3, gagal: 0, versi_naik: 0 },
    });

    render(<NotifikasiPage />);

    await waitFor(() =>
      expect(screen.getByText("Tidak ada yang gagal hari ini · 3 aktivitas")).toBeTruthy(),
    );
  });
});
