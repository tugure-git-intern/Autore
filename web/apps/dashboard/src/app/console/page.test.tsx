import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

/**
 * Halaman ini hanya butuh tiga hal dari shell; menyuntik shell asli berarti
 * ikut menarik /api/status, /api/runs, dan /api/active yang tidak diuji di sini.
 */
const hantu = vi.hoisted(() => ({
  role: "admin" as string | null,
  apps: ["cek-cek", "tes-web"] as string[],
}));

vi.mock("@/components/app-shell", () => ({
  useCurrentUser: () => ({ role: hantu.role }),
  useStatus: () => ({
    state: { data: { applications: hantu.apps.map((id) => ({ id })) } },
  }),
  useSinkronHalaman: () => {},
}));

import ConsolePage from "./page";

const balas = (badan: unknown, init: { ok?: boolean; status?: number } = {}) =>
  ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => badan,
  }) as Response;

const muatan = (over: Record<string, unknown> = {}) => ({
  sumber: "sistem",
  baris: [{ teks: "baris-sistem", tingkat: "info" }],
  mulaiBerikutnya: 0,
  lanjut: true,
  ...over,
});

/** Server palsu: menjawab sesuai sumber, jadi urutan panggilan tidak rapuh. */
const serverPalsu = () =>
  vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes("build%3Acek-cek")) {
      const mulai = Number(new URL(u, "http://lokal").searchParams.get("mulai"));
      return balas(
        muatan({
          sumber: "build:cek-cek",
          baris: [{ teks: `build-mulai-${mulai}`, tingkat: "info" }],
          mulaiBerikutnya: mulai + 10,
        }),
      );
    }
    return balas(muatan());
  });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  hantu.role = "admin";
  hantu.apps = ["cek-cek", "tes-web"];
});

describe("halaman Console Log", () => {
  test("akun di luar whitelist tidak memuat log sama sekali", async () => {
    hantu.role = null;
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);

    expect(await screen.findByText(/whitelist/i)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  test("admin melihat baris sistem dari sumber awal", async () => {
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);

    expect(await screen.findByText("baris-sistem")).toBeTruthy();
    expect(String(fetch.mock.calls[0][0])).toBe("/api/console?sumber=sistem&mulai=0&baris=200");
  });

  test("dev dapat build aplikasi pertama, bukan sumber sistem", async () => {
    hantu.role = "dev";
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);

    expect(await screen.findByText("build-mulai-0")).toBeTruthy();
    expect(String(fetch.mock.calls[0][0])).toContain("sumber=build%3Acek-cek");
  });

  test("qa diperlakukan sama seperti dev", async () => {
    hantu.role = "qa";
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);

    expect(await screen.findByText("build-mulai-0")).toBeTruthy();
    expect(String(fetch.mock.calls[0][0])).not.toContain("sistem");
  });

  test("dev tidak melihat opsi sistem dan layanan", async () => {
    hantu.role = "dev";
    vi.stubGlobal("fetch", serverPalsu());

    render(<ConsolePage />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getAllByRole("option").map((o) => o.getAttribute("value"))).toEqual([
      "build:cek-cek",
      "build:tes-web",
      "app:cek-cek",
      "app:tes-web",
    ]);
  });

  test("belum ada aplikasi: dev diberi tahu, tanpa memanggil server", async () => {
    hantu.role = "dev";
    hantu.apps = [];
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);

    expect(await screen.findByText(/belum ada aplikasi/i)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  test("sumber build menambah baris memakai offset yang dikirim server", async () => {
    vi.useFakeTimers();
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "build:cek-cek" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("build-mulai-0")).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    // Baris lama tetap ada: build menambah, bukan mengganti.
    expect(screen.getByText("build-mulai-10")).toBeTruthy();
    expect(screen.getByText("build-mulai-0")).toBeTruthy();
    const dipanggil = fetch.mock.calls.map((k) => String(k[0]));
    expect(dipanggil[dipanggil.length - 1]).toContain("mulai=10");
  });

  test("gagal sekali menghentikan ikutan, tidak menembak terus", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockRejectedValue(new Error("boom"));
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText(/Gagal memuat konsol/i)).toBeTruthy();
    expect(screen.getByText("boom")).toBeTruthy();
    // Kotak log tidak dirender sama sekali: "Belum ada keluaran." di bawah alert
    // merah akan terbaca seolah log-nya memang kosong, padahal gagal dimuat.
    expect(screen.queryByText("Belum ada keluaran.")).toBeNull();
    expect(screen.queryByTestId("konsol-keluaran")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("gagal setelah ada baris lama tetap menampilkan baris itu", async () => {
    vi.useFakeTimers();
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("baris-sistem")).toBeTruthy();

    // Putaran berikutnya gagal: log yang sudah terbaca adalah data nyata dan
    // tidak boleh ikut hilang hanya karena server sedang bermasalah.
    fetch.mockRejectedValue(new Error("putus"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(screen.getByText(/Gagal memuat konsol/i)).toBeTruthy();
    expect(screen.getByText("baris-sistem")).toBeTruthy();
  });
});
