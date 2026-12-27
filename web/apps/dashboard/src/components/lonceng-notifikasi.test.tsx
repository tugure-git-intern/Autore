import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LoncengNotifikasi } from "./lonceng-notifikasi";

/**
 * Lonceng ini satu-satunya pintu ke /notifikasi di layar sempit: sidebar
 * disembunyikan di bawah `lg` dan bar bawah tidak memuat Notifikasi.
 */
describe("LoncengNotifikasi", () => {
  it("menautkan ke halaman Notifikasi dengan label netral saat tidak ada yang baru", () => {
    render(<LoncengNotifikasi belum={0} />);

    const tautan = screen.getByRole("link", { name: "Notifikasi" });
    expect(tautan).toHaveAttribute("href", "/notifikasi");
    expect(screen.queryByTestId("lonceng-badge")).toBeNull();
  });

  it("menampilkan jumlah belum dibaca dan menyebutnya di label", () => {
    render(<LoncengNotifikasi belum={7} />);

    expect(screen.getByTestId("lonceng-badge")).toHaveTextContent("7");
    expect(screen.getByRole("link", { name: "7 belum dibaca" })).toHaveAttribute(
      "href",
      "/notifikasi",
    );
  });

  it("memampatkan angka besar jadi 99+", () => {
    render(<LoncengNotifikasi belum={240} />);

    expect(screen.getByTestId("lonceng-badge")).toHaveTextContent("99+");
  });

  it("hanya terlihat di bawah lg (disembunyikan di desktop)", () => {
    render(<LoncengNotifikasi belum={1} />);

    // Di desktop lencana sidebar yang tampil; dua penanda untuk satu angka
    // membingungkan, jadi lonceng ini tidak boleh muncul di sana.
    expect(screen.getByRole("link", { name: /belum dibaca/i }).className).toContain("lg:hidden");
  });
});
