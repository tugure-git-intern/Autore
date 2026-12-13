import type { NotifikasiItem, NotifikasiPayload } from "@autore/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/notifikasi-client";
import { LoncengNotifikasi } from "./lonceng-notifikasi";

const payload = (items: NotifikasiItem[]): NotifikasiPayload => ({
  generated_at: "2026-12-13T11:00:00Z",
  items,
  ringkas: { hari_ini: items.length, gagal: 0, versi_naik: 0 },
});

const feed = [
  {
    id: "run:cek-cek:76",
    ts: "2026-12-13T10:18:00Z",
    jenis: "build" as const,
    app: "cek-cek",
    pelaku: "MAliffadlan",
    judul: "Build #76 lulus",
    detail: "",
    versi: "",
    versi_sebelum: "",
    hasil: "sukses" as const,
    tautan: "/pipeline",
  },
];

describe("LoncengNotifikasi", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("menautkan ke halaman notifikasi", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload([]));

    render(<LoncengNotifikasi />);

    const tautan = await screen.findByRole("link", { name: /notifikasi/i });
    expect(tautan.getAttribute("href")).toBe("/notifikasi");
  });

  it("menampilkan jumlah belum dibaca sejak kunjungan terakhir", async () => {
    klien.simpanTerakhirDibaca("2026-12-13T10:10:00Z");
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(feed));

    render(<LoncengNotifikasi />);

    await waitFor(() => expect(screen.getByTestId("lonceng-badge").textContent).toBe("1"));
    expect(screen.getByRole("link").getAttribute("aria-label")).toContain("1 belum dibaca");
  });

  it("tanpa kejadian baru badge tidak muncul", async () => {
    klien.simpanTerakhirDibaca("2026-12-13T10:18:00Z");
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(feed));

    render(<LoncengNotifikasi />);

    await waitFor(() => expect(screen.queryByTestId("lonceng-badge")).toBeNull());
  });
});
