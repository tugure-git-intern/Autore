import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

/**
 * Halaman ini hanya butuh tiga hal dari shell; menyuntik shell asli berarti
 * ikut menarik /api/status, /api/runs, dan /api/active yang tidak diuji di sini.
 */
const hantu = vi.hoisted(() => ({ role: "admin" as string | null }));

vi.mock("@/components/app-shell", () => ({
  useCurrentUser: () => ({ role: hantu.role }),
  useStatus: () => ({ state: { data: { applications: [{ id: "cek-cek" }, { id: "tes-web" }] } } }),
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
});

describe("halaman Console Log", () => {
  test("non-admin tidak memuat log sama sekali", async () => {
    hantu.role = "qa";
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);

    expect(await screen.findByText(/hanya untuk admin/i)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  test("admin melihat baris sistem dari sumber awal", async () => {
    const fetch = serverPalsu();
    vi.stubGlobal("fetch", fetch);

    render(<ConsolePage />);

    expect(await screen.findByText("baris-sistem")).toBeTruthy();
    expect(String(fetch.mock.calls[0][0])).toBe("/api/console?sumber=sistem&mulai=0&baris=200");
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

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
