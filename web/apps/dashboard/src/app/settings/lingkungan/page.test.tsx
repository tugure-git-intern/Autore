import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastSink } from "@/components/toast";
import * as client from "@/lib/lingkungan-client";
import { GalatPengaturan } from "@/lib/settings-client";
import LingkunganPage from "./page";

/**
 * Halaman Pengaturan → Lingkungan: kerangka + perilaku yang terlihat admin —
 * nilai terisi tampil, mengosongkan port berarti "belum dikonfigurasi", target
 * tanpa port ditolak sebelum dikirim, dan 409 dari server tampil apa adanya.
 * Aturan tulisnya sendiri diuji di `apps/api/src/settings-lingkungan.test.ts`.
 */

const penarik = vi.hoisted(() => ({ fn: null as null | (() => Promise<boolean>) }));
vi.mock("@/components/app-shell", () => ({
  useSinkronHalaman: (fn: () => Promise<boolean>) => {
    penarik.fn = fn;
  },
}));

const PETA = {
  revisi: "abc123",
  apps: [
    { nama: "cek", terdaftar: true, staging: { target: "vps-staging", deploy_port: 8300 }, production: { target: "127.0.0.1:8301", deploy_port: 8301 } },
    { nama: "cek-cek", terdaftar: true, staging: { target: "vps-staging", deploy_port: 8319 }, production: null },
    { nama: "app-baru", terdaftar: true, staging: null, production: null },
  ],
};

const renderHalaman = (kirim = vi.fn()) => {
  render(
    <ToastSink.Provider value={kirim}>
      <LingkunganPage />
    </ToastSink.Provider>,
  );
  return kirim;
};

describe("LingkunganPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    penarik.fn = null;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it("menampilkan target dan port tiap app, dan app tanpa entri dibiarkan kosong", async () => {
    vi.spyOn(client, "fetchLingkungan").mockResolvedValue(PETA);
    renderHalaman();

    await waitFor(() => expect(screen.getByText("cek")).toBeTruthy());
    expect(screen.getByLabelText("Port staging untuk cek")).toHaveProperty("value", "8300");
    expect(screen.getByLabelText("Target production untuk cek")).toHaveProperty("value", "127.0.0.1:8301");
    expect(screen.getByLabelText("Port production untuk cek-cek")).toHaveProperty("value", "");
    expect(screen.getByLabelText("Port staging untuk app-baru")).toHaveProperty("value", "");
  });

  it("Simpan mengirim hanya entri yang terisi, dan port kosong berarti null", async () => {
    vi.spyOn(client, "fetchLingkungan").mockResolvedValue(PETA);
    const simpan = vi
      .spyOn(client, "simpanLingkungan")
      .mockResolvedValueOnce({ backup: "/x/environments.json.bak-1" });
    renderHalaman();

    await waitFor(() => expect(screen.getByLabelText("Port staging untuk cek-cek")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Port staging untuk cek-cek"), { target: { value: "8321" } });
    fireEvent.change(screen.getByLabelText("Target production untuk app-baru"), {
      target: { value: "127.0.0.1:8401" },
    });
    fireEvent.change(screen.getByLabelText("Port production untuk app-baru"), { target: { value: "8401" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() =>
      expect(simpan).toHaveBeenCalledWith({
        revisi: "abc123",
        apps: [
          {
            nama: "cek",
            staging: { target: "vps-staging", deploy_port: 8300 },
            production: { target: "127.0.0.1:8301", deploy_port: 8301 },
          },
          { nama: "cek-cek", staging: { target: "vps-staging", deploy_port: 8321 }, production: null },
          { nama: "app-baru", staging: null, production: { target: "127.0.0.1:8401", deploy_port: 8401 } },
        ],
      }),
    );
  });

  it("menolak port tanpa target sebelum mengirim apa pun", async () => {
    vi.spyOn(client, "fetchLingkungan").mockResolvedValue(PETA);
    const simpan = vi.spyOn(client, "simpanLingkungan");
    const kirim = renderHalaman();

    await waitFor(() => expect(screen.getByLabelText("Port staging untuk app-baru")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Port staging untuk app-baru"), { target: { value: "8400" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() =>
      expect(kirim).toHaveBeenCalledWith(
        "Isi target dan port staging untuk app-baru — atau kosongkan keduanya.",
        "gagal",
      ),
    );
    expect(simpan).not.toHaveBeenCalled();
  });

  it("Simpan mati selama tidak ada suntingan", async () => {
    vi.spyOn(client, "fetchLingkungan").mockResolvedValue(PETA);
    renderHalaman();

    await waitFor(() => expect(screen.getByText("cek")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Simpan" })).toHaveProperty("disabled", true);

    fireEvent.change(screen.getByLabelText("Port staging untuk cek"), { target: { value: "8305" } });
    expect(screen.getByRole("button", { name: "Simpan" })).toHaveProperty("disabled", false);
  });

  it("409 dari server ditampilkan apa adanya lalu peta dimuat ulang", async () => {
    const fetch = vi.spyOn(client, "fetchLingkungan").mockResolvedValue(PETA);
    vi.spyOn(client, "simpanLingkungan").mockRejectedValueOnce(
      new GalatPengaturan("Berkas berubah sejak dibuka; muat ulang lalu ulangi.", 409),
    );
    const kirim = renderHalaman();

    await waitFor(() => expect(screen.getByLabelText("Port staging untuk cek")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Port staging untuk cek"), { target: { value: "8305" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() =>
      expect(kirim).toHaveBeenCalledWith("Berkas berubah sejak dibuka; muat ulang lalu ulangi.", "gagal"),
    );
    // Muat awal + muat ulang sesudah gagal.
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("400 dari server tidak menghapus suntingan yang belum tersimpan", async () => {
    const fetch = vi.spyOn(client, "fetchLingkungan").mockResolvedValue(PETA);
    vi.spyOn(client, "simpanLingkungan").mockRejectedValueOnce(
      new GalatPengaturan("Port 8301 dipakai lebih dari satu app.", 400),
    );
    const kirim = renderHalaman();

    await waitFor(() => expect(screen.getByLabelText("Port staging untuk cek")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Port staging untuk cek"), { target: { value: "8305" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() =>
      expect(kirim).toHaveBeenCalledWith("Port 8301 dipakai lebih dari satu app.", "gagal"),
    );
    // Isian salah: admin harus bisa membetulkan, jadi peta tidak dimuat ulang.
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Port staging untuk cek")).toHaveProperty("value", "8305");
  });

  it("403 dirender sebagai kartu akses ditolak, bukan tabel kosong", async () => {
    vi.spyOn(client, "fetchLingkungan").mockRejectedValueOnce(
      new GalatPengaturan("Halaman ini hanya untuk admin.", 403),
    );
    renderHalaman();

    await waitFor(() => expect(screen.getByText(/Akses ditolak/)).toBeTruthy());
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("Sync topbar tidak menghapus suntingan yang belum disimpan", async () => {
    const fetch = vi.spyOn(client, "fetchLingkungan").mockResolvedValue(PETA);
    renderHalaman();

    await waitFor(() => expect(screen.getByLabelText("Port staging untuk cek")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Port staging untuk cek"), { target: { value: "8305" } });

    expect(await penarik.fn?.()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Port staging untuk cek")).toHaveProperty("value", "8305");
  });
});
