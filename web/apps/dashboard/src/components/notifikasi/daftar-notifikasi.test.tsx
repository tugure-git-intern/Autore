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
  item({ id: "run:76", judul: "Build #76 lulus" }),
  item({ id: "run:75", ts: new Date(Date.now() - 120_000).toISOString(), judul: "Build #75 lulus" }),
  item({
    id: "event:2",
    ts: new Date(Date.now() - 180_000).toISOString(),
    jenis: "versi",
    app: "cek-cek",
    judul: "Versi cek-cek naik 1.0.0 → 1.0.1 (staging)",
    versi: "1.0.1",
    versi_sebelum: "1.0.0",
  }),
  item({
    id: "event:3",
    ts: new Date(Date.now() - 240_000).toISOString(),
    jenis: "build",
    app: "cek",
    judul: "Build #38 gagal",
    detail: "4b. SonarQube SAST",
    hasil: "gagal",
  }),
  item({
    id: "event:4",
    ts: new Date(Date.now() - 300_000).toISOString(),
    jenis: "versi",
    app: "cek-cek",
    judul: "Deploy staging cek-cek",
    versi: "1.0.0",
    versi_sebelum: "",
  }),
];

describe("DaftarNotifikasi", () => {
  it("menampilkan yang perlu perhatian dan menyembunyikan aktivitas rutin di balik kelompok", () => {
    render(<DaftarNotifikasi items={ITEMS} />);

    expect(screen.getByRole("heading", { name: "Perlu perhatian" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Aktivitas rutin" })).toBeTruthy();
    expect(screen.getByText("Build #38 gagal")).toBeTruthy();
    expect(screen.getByText("Versi cek-cek naik 1.0.0 → 1.0.1 (staging)")).toBeTruthy();
    expect(screen.queryByText("Build #76 lulus")).toBeNull();
    expect(screen.queryByText("Deploy staging cek-cek")).toBeNull();

    const kelompok = screen.getByRole("button", { name: /cek-cek: 2 kejadian Build/ });
    expect(kelompok.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(kelompok);

    expect(kelompok.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Build #76 lulus")).toBeTruthy();
    expect(screen.getByText("Build #75 lulus")).toBeTruthy();
    expect(screen.getByRole("button", { name: /cek-cek: 1 kejadian Versi/ })).toBeTruthy();
  });

  it("tidak punya bilah saring ala audit", () => {
    render(<DaftarNotifikasi items={ITEMS} />);

    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("build yang menaikkan versi tampil di perlu perhatian dengan versi lama dan baru", () => {
    render(
      <DaftarNotifikasi
        items={[
          item({
            id: "build-naik",
            jenis: "build",
            judul: "Build #76 lulus",
            versi: "1.0.1",
            versi_sebelum: "1.0.0",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Build #76 lulus")).toBeTruthy();
    expect(screen.getByText("Versi 1.0.0 → 1.0.1")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Aktivitas rutin" })).toBeNull();
  });

  it("deploy yang menaikkan versi masuk perlu perhatian, bukan kelompok rutin", () => {
    render(
      <DaftarNotifikasi
        items={[
          item({
            id: "naik",
            jenis: "versi",
            judul: "Versi cek-cek naik 1.0.0 → 1.0.1 (staging)",
            versi: "1.0.1",
            versi_sebelum: "1.0.0",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Versi cek-cek naik 1.0.0 → 1.0.1 (staging)")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Aktivitas rutin" })).toBeNull();
  });

  it("membedakan feed kosong dari hari tanpa kejadian penting", () => {
    const { unmount } = render(<DaftarNotifikasi items={[]} />);
    expect(screen.getByText("Belum ada aktivitas.")).toBeTruthy();
    unmount();

    render(<DaftarNotifikasi items={[item({ id: "satu-sukses" })]} />);
    expect(screen.getByText("Tidak ada yang perlu perhatian saat ini.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Aktivitas rutin" })).toBeTruthy();
  });

  it("memberi tahu feed dibatasi kejadian terbaru", () => {
    render(<DaftarNotifikasi items={ITEMS} />);
    expect(screen.getByText(/Menampilkan 5 kejadian terbaru/)).toBeTruthy();
  });

  it("memisah daftar perlu perhatian per hari", () => {
    const siang = new Date();
    siang.setHours(12, 0, 0, 0);
    const hariLalu = (n: number) => new Date(siang.getTime() - n * 86_400_000).toISOString();

    render(
      <DaftarNotifikasi
        items={[
          item({ id: "a", ts: hariLalu(0), hasil: "gagal", judul: "A" }),
          item({ id: "b", ts: hariLalu(1), hasil: "gagal", judul: "B" }),
          item({ id: "c", ts: hariLalu(5), hasil: "gagal", judul: "C" }),
        ]}
      />,
    );

    expect(screen.getAllByText("Hari ini").length).toBe(1);
    expect(screen.getAllByText("Kemarin").length).toBe(1);
    const pemisah = screen.getAllByTestId("notif-pemisah-hari");
    expect(pemisah.length).toBe(3);
    expect(pemisah[0].textContent).toContain("Hari ini");
    expect(pemisah[1].textContent).toContain("Kemarin");
    expect(pemisah[2].textContent).not.toContain("Kemarin");
    expect(screen.getAllByRole("link").length).toBe(3);
  });

  it("memilih label tautan sesuai jenis kejadian", () => {
    render(
      <DaftarNotifikasi
        items={[
          item({ id: "gagal-build", judul: "Build gagal", hasil: "gagal", tautan: "/pipeline" }),
          item({ id: "promosi", jenis: "promosi", judul: "Promosi production", tautan: "/applications" }),
          item({ id: "aksi", jenis: "aksi", app: "", judul: "Pindai keamanan", hasil: "gagal", tautan: "/audit" }),
          item({
            id: "versi-pipeline",
            jenis: "versi",
            judul: "Versi naik",
            versi: "1.0.1",
            versi_sebelum: "1.0.0",
            tautan: "/pipeline",
          }),
        ]}
      />,
    );

    expect(screen.getByRole("link", { name: "Lihat build" }).getAttribute("href")).toBe("/pipeline");
    expect(screen.getByRole("link", { name: "Lihat rilis" }).getAttribute("href")).toBe("/applications");
    expect(screen.getByRole("link", { name: "Lihat audit" }).getAttribute("href")).toBe("/audit");
    expect(screen.getByRole("link", { name: "Lihat pipeline" }).getAttribute("href")).toBe("/pipeline");
  });
});
