import type { NotifikasiPayload } from "@autore/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { UserContext } from "@/components/app-shell";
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
    window.localStorage.clear();
  });

  it("merender header, ringkasan hari ini, dan feed", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload);

    render(<NotifikasiPage />);

    expect(screen.getByRole("heading", { name: "Notifikasi" })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText("Versi cek-cek naik 1.0.0 → 1.0.1 (staging)")).toBeTruthy();
    });
    expect(screen.getByText(/5 aktivitas hari ini/)).toBeTruthy();
  });

  it("menyimpan catatan baca di kunci akun yang sedang masuk", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload);

    render(
      <UserContext.Provider value={{ login: "budi", name: "Budi", image: null, role: "qa" }}>
        <NotifikasiPage />
      </UserContext.Provider>,
    );

    await waitFor(() => expect(klien.bacaTerakhirDibaca("budi")).toBe("2026-12-13T10:18:41Z"));
    // Akun lain di peramban yang sama tidak ikut tertandai terbaca.
    expect(klien.bacaTerakhirDibaca("siti")).toBe("");
  });

  it("menandai sudah dibaca dengan waktu kejadian terbaru", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload);

    render(<NotifikasiPage />);

    await waitFor(() => {
      expect(klien.bacaTerakhirDibaca()).toBe("2026-12-13T10:18:41Z");
    });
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
    expect(screen.getByText(/0 aktivitas hari ini/)).toBeTruthy();
  });
});
