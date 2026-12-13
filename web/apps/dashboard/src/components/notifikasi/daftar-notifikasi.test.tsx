import type { NotifikasiItem } from "@autore/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DaftarNotifikasi } from "./daftar-notifikasi";

const item = (ubah: Partial<NotifikasiItem>): NotifikasiItem => ({
  id: "run:cek-cek:76",
  ts: new Date(Date.now() - 60_000).toISOString(),
  jenis: "build",
  app: "cek-cek",
  pelaku: "MAliffadlan",
  judul: "Build #76 lulus",
  detail: "c1d19ff",
  versi: "",
  versi_sebelum: "",
  hasil: "sukses",
  tautan: "/pipeline",
  ...ubah,
});

const ITEMS: NotifikasiItem[] = [
  item({}),
  item({
    id: "event:2",
    jenis: "versi",
    app: "cek-cek",
    judul: "Versi cek-cek naik 1.0.0 → 1.0.1 (staging)",
    versi: "1.0.1",
    versi_sebelum: "1.0.0",
  }),
  item({
    id: "event:3",
    jenis: "build",
    app: "cek",
    judul: "Build #38 gagal",
    detail: "4b. SonarQube SAST",
    hasil: "gagal",
  }),
];

describe("DaftarNotifikasi", () => {
  it("merender kejadian dengan jenis, pelaku, dan tautan", () => {
    render(<DaftarNotifikasi items={ITEMS} />);

    expect(screen.getByText("Versi cek-cek naik 1.0.0 → 1.0.1 (staging)")).toBeTruthy();
    expect(screen.getByText("Build #38 gagal")).toBeTruthy();
    expect(screen.getByText("4b. SonarQube SAST")).toBeTruthy();
    // Pelaku tampil dengan inisialnya.
    expect(screen.getAllByText("MAliffadlan").length).toBe(3);
    // Tautan ke halaman asal kejadian.
    expect(screen.getAllByRole("link").some((a) => a.getAttribute("href") === "/pipeline")).toBe(true);
  });

  it("menyaring jadi kegagalan saja", () => {
    render(<DaftarNotifikasi items={ITEMS} />);

    fireEvent.click(screen.getByLabelText(/gagal saja/i));

    expect(screen.getByText("Build #38 gagal")).toBeTruthy();
    expect(screen.queryByText("Build #76 lulus")).toBeNull();
  });

  it("mencari dengan kata kunci", () => {
    render(<DaftarNotifikasi items={ITEMS} />);

    fireEvent.change(screen.getByPlaceholderText(/cari aplikasi, pelaku, atau pesan/i), {
      target: { value: "sonarqube" },
    });

    expect(screen.getByText("Build #38 gagal")).toBeTruthy();
    expect(screen.queryByText("Build #76 lulus")).toBeNull();
  });

  it("beda pesan antara feed kosong dan saringan tanpa hasil", () => {
    const { unmount } = render(<DaftarNotifikasi items={[]} />);
    expect(screen.getByText("Belum ada aktivitas.")).toBeTruthy();
    unmount();

    render(<DaftarNotifikasi items={ITEMS} />);
    fireEvent.change(screen.getByPlaceholderText(/cari aplikasi, pelaku, atau pesan/i), {
      target: { value: "tidak-ada-sama-sekali" },
    });
    expect(screen.getByText(/tidak ada kejadian yang cocok/i)).toBeTruthy();
  });

  it("memberi tahu feed dibatasi kejadian terbaru", () => {
    render(<DaftarNotifikasi items={ITEMS} />);
    expect(screen.getByText(/Menampilkan 3 kejadian terbaru/)).toBeTruthy();
  });
});
