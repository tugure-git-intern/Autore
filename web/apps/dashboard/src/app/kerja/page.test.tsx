import { susunKerja, type RunRecord } from "@autore/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as auditKlien from "@/lib/audit-client";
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
      app: "kol",
      number: 67,
      commit_sha: "def5678",
      author: "Budi <budi@tugu-re.com>",
      commit_subject: "fix: hapus URL http harfiah",
      started_at: "2026-12-13T02:00:00.000Z",
    }),
  ],
  "2026-12-14T03:00:00.000Z",
  [],
  "ok",
  new Map([
    ["abc1234", [{ status: "diubah", berkas: "VERSION", tambah: 1, hapus: 1 }]],
  ]),
);

describe("KerjaPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Tanpa catatan promosi: mayoritas tes tidak menguji blok Rilis.
    vi.spyOn(auditKlien, "fetchAuditLog").mockResolvedValue({ data: [], total: 0 });
    // Laci meminta isi perubahannya; tes di sini bukan tentang itu.
    vi.spyOn(klien, "fetchIsiPerubahan").mockResolvedValue({ jenis: "kosong" });
  });

  it("kegagalan menampilkan sebab dari server, bukan kalimat umum", async () => {
    const sebab = "Terlalu banyak permintaan (maksimal 120 aksi per menit). Silakan tunggu sebentar.";
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "gagal", pesan: sebab });

    render(<KerjaPage />);

    await waitFor(() => expect(screen.getByText(sebab)).toBeTruthy());
    expect(screen.queryByText("Server tidak mengembalikan data rekap kerja.")).toBeNull();
  });

  it("tanpa sebab dari server, kalimat umum halaman tetap dipakai", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "gagal", pesan: null });

    render(<KerjaPage />);

    await waitFor(() =>
      expect(screen.getByText("Server tidak mengembalikan data rekap kerja.")).toBeTruthy(),
    );
  });

  it("mendaftar orang dulu, pekerjaan orang terpilih di sebelahnya", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });

    render(<KerjaPage />);

    await waitFor(() => expect(screen.getByText("Budi")).toBeTruthy());
    // Email dipisah ke barisnya sendiri supaya tidak membungkus di tengah kata.
    expect(screen.getByText("budi@tugu-re.com")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Rekap Kerja" })).toBeTruthy();

    // Yang terpilih pertama = orang paling banyak berkarya; pekerjaannya tampil.
    expect(screen.getByText("chore: naikkan versi aplikasi ke 1.0.1")).toBeTruthy();
    expect(screen.queryByText("fix: hapus URL http harfiah")).toBeNull();

    fireEvent.click(screen.getByText("Budi"));
    expect(screen.getByText("fix: hapus URL http harfiah")).toBeTruthy();
    expect(screen.queryByText("chore: naikkan versi aplikasi ke 1.0.1")).toBeNull();
  });

  it("membuka satu pekerjaan sebagai laci berisi berkas dan angka barisnya", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });

    render(<KerjaPage />);
    await waitFor(() => expect(screen.getByTestId("kerja-baris")).toBeTruthy());
    // Sebelum diklik lacinya di luar pohon aksesibilitas: bukan dialog yang aktif.
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByTestId("kerja-baris"));

    const laci = screen.getByRole("dialog");
    expect(laci.getAttribute("aria-modal")).toBe("true");
    expect(laci.textContent).toContain("VERSION");
    expect(laci.textContent).toContain("Total baris");
    expect(laci.textContent).toContain("+1");
    expect(laci.textContent).toContain("−1");
  });

  it("memilih orang dari ?dev= supaya tautannya bisa dibagikan", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });
    window.history.pushState({}, "", `/kerja?dev=${encodeURIComponent("Budi <budi@tugu-re.com>")}`);

    try {
      render(<KerjaPage />);

      // Budi yang terpilih dari alamat, bukan Alif yang biasanya paling atas.
      await waitFor(() => expect(screen.getByText("fix: hapus URL http harfiah")).toBeTruthy());
      expect(screen.queryByText("chore: naikkan versi aplikasi ke 1.0.1")).toBeNull();
    } finally {
      window.history.pushState({}, "", "/kerja");
    }
  });

  it("membedakan akun tanpa wewenang dari server yang rusak", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "terlarang" });
    render(<KerjaPage />);
    await waitFor(() =>
      expect(screen.getByText("Akun ini tidak berwenang membaca rekap kerja.")).toBeTruthy(),
    );
  });
});

describe("blok Rilis di laci Rekap Kerja", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("menyebut siapa yang menaikkan versi ke production", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });
    vi.spyOn(auditKlien, "fetchAuditLog").mockResolvedValue({
      total: 1,
      data: [
        {
          ts: "2026-12-14T02:30:00.000Z",
          login: "andrian",
          email: "andrian@tugu-re.com",
          action: "promote",
          target: "cek-cek",
          exit: 0,
          lingkungan: "production",
          versi: "1.0.1",
          penyetuju: "ryusicode",
        },
      ],
    });

    render(<KerjaPage />);

    await waitFor(() => expect(screen.getByText("Budi")).toBeTruthy());
    // Orang pertama (Alif) yang terpilih otomatis; barisnya memuat pekerjaan cek-cek.
    await waitFor(() =>
      expect(
        screen.getAllByTestId("kerja-baris").some((el) => el.textContent?.includes("cek-cek")),
      ).toBe(true),
    );
    const baris = screen.getAllByTestId("kerja-baris").find((el) => el.textContent?.includes("cek-cek"));
    if (!baris) throw new Error("baris cek-cek tidak ditemukan");
    fireEvent.click(baris);

    await waitFor(() => expect(screen.getByText(/dijalankan andrian/)).toBeTruthy());
    expect(screen.getByText(/disetujui ryusicode/)).toBeTruthy();
  });

  it("promosi staging untuk versi yang sama bukan bukti naik production", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });
    vi.spyOn(auditKlien, "fetchAuditLog").mockResolvedValue({
      total: 1,
      data: [
        {
          ts: "2026-12-14T02:30:00.000Z",
          login: "andrian",
          email: "andrian@tugu-re.com",
          action: "promote",
          target: "cek-cek",
          exit: 0,
          lingkungan: "staging",
          versi: "1.0.1",
          penyetuju: "ryusicode",
        },
      ],
    });

    render(<KerjaPage />);

    await waitFor(() =>
      expect(
        screen.getAllByTestId("kerja-baris").some((el) => el.textContent?.includes("cek-cek")),
      ).toBe(true),
    );
    const baris = screen.getAllByTestId("kerja-baris").find((el) => el.textContent?.includes("cek-cek"));
    if (!baris) throw new Error("baris cek-cek tidak ditemukan");
    fireEvent.click(baris);

    await waitFor(() => expect(screen.getAllByText(/VERSION|1\.0\.1/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/→ production/)).toBeNull();
  });

  it("tidak menampilkan blok Rilis kalau promosinya untuk versi lain", async () => {
    vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });
    vi.spyOn(auditKlien, "fetchAuditLog").mockResolvedValue({
      total: 1,
      data: [
        {
          ts: "2026-12-14T02:30:00.000Z",
          login: "andrian",
          email: "andrian@tugu-re.com",
          action: "promote",
          target: "cek-cek",
          exit: 0,
          lingkungan: "production",
          versi: "0.9.0",
          penyetuju: "ryusicode",
        },
      ],
    });

    render(<KerjaPage />);

    await waitFor(() => expect(screen.getByText("Budi")).toBeTruthy());
    // Orang pertama (Alif) yang terpilih otomatis; barisnya memuat pekerjaan cek-cek.
    await waitFor(() =>
      expect(
        screen.getAllByTestId("kerja-baris").some((el) => el.textContent?.includes("cek-cek")),
      ).toBe(true),
    );
    const baris = screen.getAllByTestId("kerja-baris").find((el) => el.textContent?.includes("cek-cek"));
    if (!baris) throw new Error("baris cek-cek tidak ditemukan");
    fireEvent.click(baris);

    // Laci terbuka (ditandai berkas VERSION pada pekerjaan cek-cek), tanpa blok Rilis.
    await waitFor(() => expect(screen.getAllByText(/VERSION|1\.0\.1/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/→ production/)).toBeNull();
    expect(screen.queryByText(/dijalankan andrian/)).toBeNull();
  });
});
