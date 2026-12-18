import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// AppShell membaca pathname App Router; tes ini mengunci rute aktifnya.
const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

import { UserContext } from "./app-shell";
import { NavBawah } from "./nav-bawah";

/** Bar dibaca dari context user: tanpa role/dev = 6 kolom, qa = 7, admin = 8. */
const renderBar = (role?: "dev" | "qa" | "admin") =>
  render(
    <UserContext.Provider value={{ login: "uji", name: "Uji", image: null, role }}>
      <NavBawah />
    </UserContext.Provider>,
  );

afterEach(() => {
  nav.pathname = "/";
});

describe("NavBawah", () => {
  it("enam tujuan dengan label pendek, semuanya sasaran sentuh 44px", () => {
    render(<NavBawah />);

    const tautan = screen.getAllByRole("link");
    expect(tautan.map((t) => t.textContent)).toEqual([
      "Dashboard",
      "Aplikasi",
      "Pipeline",
      "Kerja",
      "Keamanan",
      "Audit",
    ]);
    for (const t of tautan) expect(t.className).toContain("min-h-11");
    // "Daftar Aplikasi"/"Pipeline & Log" tidak muat di satu kolom 390px.
    expect(screen.queryByText("Daftar Aplikasi")).toBeNull();
  });

  it("qa mendapat Antrean di bar bawah; Setelan hanya admin; dev tidak dapat keduanya", () => {
    renderBar("admin");
    expect(screen.getAllByRole("link").map((t) => t.textContent)).toEqual([
      "Dashboard",
      "Aplikasi",
      "Pipeline",
      "Kerja",
      "Antrean",
      "Keamanan",
      "Audit",
      "Setelan",
    ]);
    // Console Log ada di sidebar desktop, bukan di bar bawah.
    expect(screen.queryByRole("link", { name: "Konsol" })).toBeNull();
    cleanup();

    renderBar("qa");
    expect(screen.getAllByRole("link").map((t) => t.textContent)).toEqual([
      "Dashboard",
      "Aplikasi",
      "Pipeline",
      "Kerja",
      "Antrean",
      "Keamanan",
      "Audit",
    ]);
    expect(screen.queryByRole("link", { name: "Setelan" })).toBeNull();
    cleanup();

    renderBar("dev");
    expect(screen.getAllByRole("link")).toHaveLength(6);
    expect(screen.queryByRole("link", { name: "Antrean" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Setelan" })).toBeNull();
  });

  it("menandai rute aktif saja, dan subpath ikut induknya", () => {
    nav.pathname = "/applications/sbom";
    render(<NavBawah />);

    expect(screen.getByRole("link", { name: "Aplikasi" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Keamanan" })).not.toHaveAttribute("aria-current");
  });

  it("menempel di bawah layar, aman dari home indicator, dan menyembunyikan diri di desktop", () => {
    const { container } = renderBar("admin");

    const bar = screen.getByRole("navigation", { name: "Navigasi bawah" });
    expect(bar.className).toContain("fixed");
    expect(bar.className).toContain("bottom-0");
    expect(bar.className).toContain("lg:hidden");
    expect(bar.className).toContain("pb-[env(safe-area-inset-bottom)]");
    // Satu kolom per tujuan: 8 untuk admin (dengan Antrean), label dirapatkan.
    expect(container.querySelector("nav > div")?.getAttribute("style")).toContain(
      "repeat(8, minmax(0, 1fr))",
    );
    expect(screen.getAllByRole("link")[0]?.className).toContain("text-[10px]");
    expect(screen.getAllByRole("link")[0]?.className).toContain("max-[389px]:text-[9px]");
  });

  it("qa 7 kolom dan admin 8 kolom merapatkan label; dev 6 kolom tetap 12px", () => {
    const { container } = renderBar("qa");
    expect(container.querySelector("nav > div")?.getAttribute("style")).toContain(
      "repeat(7, minmax(0, 1fr))",
    );
    expect(screen.getAllByRole("link")[0]?.className).toContain("text-[10px]");
    cleanup();

    renderBar("dev");
    expect(screen.getAllByRole("link")[0]?.className).toContain("text-xs");
  });

  it("memakai latar GCP Console #F0F5FE agar menyatu dengan topbar dan kanvas", () => {
    render(<NavBawah />);

    const bar = screen.getByRole("navigation", { name: "Navigasi bawah" });
    expect(bar.className).toContain("bg-[#F0F5FE]");
    expect(bar.className).not.toContain("bg-white");
    expect(bar.className).toContain("border-t");
    expect(bar.className).toContain("border-gray-200");
  });

  it("mewarnai menu aktif dan non-aktif dengan palet sidebar", () => {
    nav.pathname = "/pipeline";
    render(<NavBawah />);

    const aktif = screen.getByRole("link", { name: "Pipeline" });
    // Teks aktif memakai warna teks sidebar, bukan hijau: penandanya sorotan
    // penuh, sama seperti menu desktop.
    expect(aktif.className).toContain("text-[#2E406B]");
    expect(aktif.className).not.toContain("text-green-700");
    // Bar bawah memakai palet yang sama dengan sidebar (gaya Google Cloud):
    // sorotan #DBEDFC / #2A3F5E, bukan hijau pastel.
    expect(aktif.className).toContain("bg-[#DBEDFC]");
    expect(aktif.className).toContain("dark:bg-[#2A3F5E]");
    expect(aktif.className).not.toContain("bg-green-100");
    expect(aktif.className).not.toContain("bg-green-50");

    const nonAktif = screen.getByRole("link", { name: "Keamanan" });
    expect(nonAktif.className).toContain("text-[#2E406B]");
    expect(nonAktif.className).not.toContain("text-muted");
  });

  it("mendukung palet dark mode #282c32, border #50638b, dan teks #DDE0E5", () => {
    nav.pathname = "/pipeline";
    render(<NavBawah />);
    const bar = screen.getByRole("navigation", { name: "Navigasi bawah" });
    expect(bar.className).toContain("dark:bg-[#282c32]");
    expect(bar.className).toContain("dark:border-[#50638b]");

    const nonAktif = screen.getByRole("link", { name: "Keamanan" });
    expect(nonAktif.className).toContain("dark:text-[#DDE0E5]");
  });
});
