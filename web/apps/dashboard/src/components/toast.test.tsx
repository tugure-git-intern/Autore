import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toast } from "./toast";

afterEach(() => {
  vi.useRealTimers();
});

describe("Toast", () => {
  it("sukses: role status, teks persis, ikon centang", () => {
    render(<Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={() => {}} />);

    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent("Data berhasil disinkronkan.");
    expect(toast.querySelector("svg.lucide-circle-check")).not.toBeNull();
    expect(toast.className).not.toContain("gradient");
  });

  it("gagal: role alert dan ikon peringatan", () => {
    render(<Toast pesan="Gagal menyinkronkan data." jenis="gagal" onTutup={() => {}} />);

    const toast = screen.getByRole("alert");
    expect(toast).toHaveTextContent("Gagal menyinkronkan data.");
    expect(toast.querySelector("svg.lucide-triangle-alert")).not.toBeNull();
  });

  it("gagal: tidak menutup sendiri, pesan panjang tetap bisa dibaca", () => {
    vi.useFakeTimers();
    const onTutup = vi.fn();
    const panjang =
      "Push ditolak GitHub (403): akun `tugure-git-intern` tidak punya izin tulis ke " +
      "https://github.com/MAliffadlan/cek-cek. Perbaikan: buka .../settings/access, " +
      "tambahkan akun itu sebagai collaborator dengan akses Write.";

    render(<Toast pesan={panjang} jenis="gagal" onTutup={onTutup} />);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(onTutup).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Push ditolak GitHub (403)");
  });

  it("gagal: tombol tutup menempuh animasi turun lalu onTutup", () => {
    vi.useFakeTimers();
    const onTutup = vi.fn();
    render(<Toast pesan="Gagal." jenis="gagal" onTutup={onTutup} />);

    fireEvent.click(screen.getByRole("button", { name: "Tutup notifikasi" }));
    expect(screen.getByTestId("toast")).toHaveAttribute("data-keluar", "true");
    expect(onTutup).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(240);
    });
    expect(onTutup).toHaveBeenCalled();
  });

  it("menutup sendiri setelah 4 detik tayang, lalu animasi turun selesai", () => {
    vi.useFakeTimers();
    const onTutup = vi.fn();

    render(<Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={onTutup} />);
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(onTutup).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onTutup).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(239);
    });
    expect(onTutup).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onTutup).toHaveBeenCalledTimes(1);
  });

  it("mengambang di tengah bawah", () => {
    render(<Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={() => {}} />);

    const toast = screen.getByRole("status").className;
    expect(toast).toContain("fixed bottom-6 left-0 right-0");
    expect(toast).toContain("mx-auto w-fit");
    expect(toast).toContain("shadow-lg");
  });

  it("naik dari bawah, diam, lalu turun sebelum benar-benar hilang", () => {
    vi.useFakeTimers();

    render(<Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={() => {}} />);

    const toast = screen.getByTestId("toast");
    expect(toast.className).toContain("motion-safe:animate-[toast-naik_240ms_cubic-bezier(.22,1,.36,1)_both]");
    expect(toast.dataset.keluar).toBe("false");

    act(() => {
      vi.advanceTimersByTime(4_000);
    });

    // Masih di layar: sedang turun, belum dilepas pemanggil.
    expect(screen.getByTestId("toast").className).toContain(
      "motion-safe:animate-[toast-turun_240ms_ease-in_both]",
    );
    expect(screen.getByTestId("toast").dataset.keluar).toBe("true");
    expect(screen.getByText("Data berhasil disinkronkan.")).toBeInTheDocument();
  });

  it("pesan baru di tengah animasi turun mengembalikan toast ke posisi naik", () => {
    vi.useFakeTimers();
    const onTutup = vi.fn();

    const { rerender } = render(<Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={onTutup} />);
    act(() => {
      vi.advanceTimersByTime(4_100);
    });
    expect(screen.getByTestId("toast").dataset.keluar).toBe("true");

    // Toast gagal tidak menutup sendiri, jadi uji reset timer memakai pesan sukses.
    rerender(<Toast pesan="Data lain berhasil disinkronkan." jenis="sukses" onTutup={onTutup} />);

    expect(screen.getByTestId("toast").dataset.keluar).toBe("false");

    // Hitungan penuh sejak pesan baru, lalu fase turun sesudahnya.
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(onTutup).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(240);
    });
    expect(onTutup).toHaveBeenCalledTimes(1);
  });

  it("pesan baru me-reset timer, tidak menutup di tengah jalan", () => {
    vi.useFakeTimers();
    const onTutup = vi.fn();

    const { rerender } = render(
      <Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={onTutup} />,
    );
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    rerender(<Toast pesan="Data lain berhasil disinkronkan." jenis="sukses" onTutup={onTutup} />);
    // 4 detik tayang penuh sejak pesan baru, bukan sisa waktu pesan lama.
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(onTutup).not.toHaveBeenCalled();

    // 240 ms animasi turun setelahnya.
    act(() => {
      vi.advanceTimersByTime(240);
    });
    expect(onTutup).toHaveBeenCalledTimes(1);
  });

  it("unmount menghentikan timer", () => {
    vi.useFakeTimers();
    const onTutup = vi.fn();

    const { unmount } = render(
      <Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={onTutup} />,
    );
    unmount();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(onTutup).not.toHaveBeenCalled();
  });

  it("jeda tayang saat kursor di atas toast, lalu lanjut dari sisa waktunya", () => {
    vi.useFakeTimers();
    const onTutup = vi.fn();

    render(<Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={onTutup} />);
    act(() => {
      vi.advanceTimersByTime(3_000);
    });

    act(() => {
      fireEvent.mouseEnter(screen.getByTestId("toast"));
    });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    // Sedang dibaca: tidak boleh menutup walau jauh melewati 4 detik.
    expect(onTutup).not.toHaveBeenCalled();
    expect(screen.getByTestId("toast").dataset.keluar).toBe("false");

    act(() => {
      fireEvent.mouseLeave(screen.getByTestId("toast"));
    });
    // Lanjut dari sisa 1 detik, bukan mengulang 4 detik dari awal.
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(onTutup).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(240);
    });
    expect(onTutup).toHaveBeenCalledTimes(1);
  });

  it("Escape menutup lebih awal, tetap lewat animasi turun", () => {
    vi.useFakeTimers();
    const onTutup = vi.fn();

    render(<Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={onTutup} />);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.getByTestId("toast").dataset.keluar).toBe("true");
    expect(onTutup).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(240);
    });
    expect(onTutup).toHaveBeenCalledTimes(1);
  });

  it("permukaan navy gelap ala Google Cloud: teks terang, ikon bertinta jenis", () => {
    const { unmount } = render(
      <Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={() => {}} />,
    );

    const sukses = screen.getByTestId("toast");
    expect(sukses.className).toContain("bg-[#273a52]");
    expect(sukses.className).toContain("text-[#eaedf3]");
    expect(sukses.className).toContain("rounded-lg");
    expect(sukses.className).not.toContain("bg-white");
    // Teks #eaedf3 di atas #273a52 = 9.8:1; jenis pesan dibaca dari tint ikon.
    expect(sukses.querySelector("svg")?.getAttribute("class")).toContain("text-green-300");
    unmount();

    render(<Toast pesan="Gagal menyinkronkan data." jenis="gagal" onTutup={() => {}} />);
    expect(screen.getByTestId("toast").querySelector("svg")?.getAttribute("class")).toContain(
      "text-red-300",
    );
  });
  it("di Dark Mode: permukaan biru muda soft #c9d9f2, teks gelap #282c32, border #50638b, ikon kontras tinggi", () => {
    const { unmount } = render(
      <Toast pesan="Data berhasil disinkronkan." jenis="sukses" onTutup={() => {}} />,
    );

    const sukses = screen.getByTestId("toast");
    expect(sukses.className).toContain("dark:bg-[#c9d9f2]");
    expect(sukses.className).toContain("dark:text-[#282c32]");
    expect(sukses.className).toContain("dark:border-[#50638b]");
    expect(sukses.querySelector("svg")?.getAttribute("class")).toContain("dark:text-green-800");
    unmount();

    render(<Toast pesan="Gagal menyinkronkan data." jenis="gagal" onTutup={() => {}} />);
    const gagal = screen.getByTestId("toast");
    expect(gagal.className).toContain("dark:bg-[#c9d9f2]");
    expect(gagal.className).toContain("dark:text-[#282c32]");
    expect(gagal.className).toContain("dark:border-[#50638b]");
    expect(gagal.querySelector("svg")?.getAttribute("class")).toContain("dark:text-red-800");
  });
});
