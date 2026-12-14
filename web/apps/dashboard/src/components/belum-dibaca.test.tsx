import type { NotifikasiItem, NotifikasiPayload } from "@autore/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/notifikasi-client";
import { useBelumDibaca } from "./belum-dibaca";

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

function Uji() {
  const belum = useBelumDibaca(60_000);
  return <span data-testid="angka">{belum}</span>;
}

describe("useBelumDibaca", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("menghitung kejadian lebih baru dari kunjungan terakhir", async () => {
    klien.simpanTerakhirDibaca("2026-12-13T10:10:00Z");
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(feed));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("1"));
  });

  it("tanpa kunjungan sebelumnya semua kejadian dihitung baru", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(feed));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("1"));
  });

  it("sudah dibaca semua = nol", async () => {
    klien.simpanTerakhirDibaca("2026-12-13T10:18:00Z");
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(feed));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("0"));
  });

  it("endpoint gagal tidak memaksa angka jadi nol", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockRejectedValue(new Error("mati"));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("0"));
  });
});
