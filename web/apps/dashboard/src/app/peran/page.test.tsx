import { susunDokumenPeran, type BarisAuditPeran, type Role } from "@autore/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/peran-client";
import PeranPage from "./page";

const AKUN: Array<[string, Role]> = [
  ["tugure-git-intern", "admin"],
  ["ryusicode", "qa"],
  ["maliffadlan", "dev"],
];

function baris(isi: Partial<BarisAuditPeran> & { ts: string; action: string }): BarisAuditPeran {
  return { login: "maliffadlan2", target: "cek-cek", lingkungan: "", exit: 0, ...isi };
}

const dokumen = susunDokumenPeran({
  akun: new Map(AKUN),
  audit: [
    baris({ ts: "2026-12-09T16:01:10.899Z", action: "approve" }),
    baris({ ts: "2026-12-09T16:12:25.012Z", action: "promote", lingkungan: "production" }),
    baris({ ts: "2026-12-09T15:00:00.000Z", action: "settings-users", target: "users:5 andrian-maulana:qa→admin" }),
  ],
  dicetak_oleh: "tugure-git-intern",
  cetak_pada: "2026-12-13T12:00:00.000Z",
});

describe("PeranPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("merender akun, rekap, keputusan, perubahan akun, dan catatan", async () => {
    vi.spyOn(klien, "fetchDokumenPeran").mockResolvedValue({ jenis: "ada", dokumen });

    render(<PeranPage />);

    expect(screen.getByRole("heading", { name: "Dokumen Peran" })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("tugure-git-intern").length).toBeGreaterThan(0));

    // Akun & peran: tiga akun dengan kolom kuasa ganda.
    expect(screen.getByText("ryusicode")).toBeTruthy();
    expect(screen.getByText("maliffadlan")).toBeTruthy();
    expect(screen.getByText("Kuasa ganda")).toBeTruthy();

    // Rekap menghitung per aksi termasuk yang nol; "approve" muncul juga di jejak.
    expect(screen.getAllByText("approve").length).toBeGreaterThan(1);
    expect(screen.getByText("rollback")).toBeTruthy();
    expect(screen.getAllByText("production").length).toBeGreaterThan(0);
    expect(screen.getByText("users:5 andrian-maulana:qa→admin")).toBeTruthy();
    expect(screen.getByText(/1 akun berperan admin bisa menyetujui DAN mempromosikan/)).toBeTruthy();
    expect(screen.getByText(/Dicetak oleh/)).toBeTruthy();
  });

  it("menautkan tombol Unduh Word ke endpoint docx", async () => {
    vi.spyOn(klien, "fetchDokumenPeran").mockResolvedValue({ jenis: "ada", dokumen });

    render(<PeranPage />);

    const tautan = screen.getByRole("link", { name: /Unduh Word/ });
    expect(tautan.getAttribute("href")).toBe("/api/peran.docx");
  });

  it("menjelaskan akun yang tidak berwenang alih-alih menampilkan galat server", async () => {
    vi.spyOn(klien, "fetchDokumenPeran").mockResolvedValue({ jenis: "terlarang" });

    render(<PeranPage />);

    await waitFor(() =>
      expect(screen.getByText(/tidak berwenang membaca dokumen peran/)).toBeTruthy(),
    );
  });

  it("menampilkan pesan galat apa adanya", async () => {
    vi.spyOn(klien, "fetchDokumenPeran").mockResolvedValue({
      jenis: "gagal",
      pesan: "invalid Autore dokumen peran payload",
    });

    render(<PeranPage />);

    await waitFor(() =>
      expect(screen.getByText("invalid Autore dokumen peran payload")).toBeTruthy(),
    );
  });
});
