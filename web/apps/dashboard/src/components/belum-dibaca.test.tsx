import type { NotifikasiItem, NotifikasiPayload } from "@autore/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/notifikasi-client";
import { EVENT_DIBACA } from "@/lib/notifikasi-client";
import { useBelumDibaca } from "./belum-dibaca";

const payload = (items: NotifikasiItem[], terakhir_dibaca = ""): NotifikasiPayload => ({
  generated_at: "2026-12-13T11:00:00Z",
  items,
  ringkas: { hari_ini: items.length, gagal: 0, versi_naik: 0 },
  terakhir_dibaca,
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
    hasil: "gagal" as const,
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

  it("menghitung kejadian lebih baru dari cap waktu server", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(feed, "2026-12-13T10:10:00Z"));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("1"));
  });

  it("akun yang belum pernah membuka feed-nya dihitung penuh", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(feed));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("1"));
  });

  it("sudah dibaca semua = nol", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(feed, "2026-12-13T10:18:00Z"));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("0"));
  });

  it("kunci berubah memicu hitung ulang tanpa menunggu poll", async () => {
    const spy = vi
      .spyOn(klien, "fetchNotifikasi")
      .mockResolvedValueOnce(payload(feed, "2026-12-13T10:10:00Z"))
      .mockResolvedValue(payload(feed, "2026-12-13T10:18:00Z"));

    function Berpindah() {
      const [kunci, setKunci] = useState("/pipeline");
      const belum = useBelumDibaca(60_000, kunci);
      return (
        <>
          <span data-testid="angka">{belum}</span>
          <button data-testid="pindah" onClick={() => setKunci("/notifikasi")} />
        </>
      );
    }

    render(<Berpindah />);
    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("1"));

    fireEvent.click(screen.getByTestId("pindah"));

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("0"));
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("kabar sudah-dibaca dari halaman langsung menurunkan lencana", async () => {
    vi.spyOn(klien, "fetchNotifikasi")
      .mockResolvedValueOnce(payload(feed, "2026-12-13T10:10:00Z"))
      .mockResolvedValue(payload(feed, "2026-12-13T10:18:00Z"));

    render(<Uji />);
    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("1"));

    // Halaman Notifikasi mencatat kunjungannya ke API, lalu mengabarkan lewat
    // event: lencana harus ikut turun saat itu juga, bukan setelah poll.
    window.dispatchEvent(new Event(EVENT_DIBACA));

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("0"));
  });

  it("sukses rutin tidak menambah lencana", async () => {
    const sukses = [{ ...feed[0], id: "run:sukses", hasil: "sukses" as const, judul: "Build #76 lulus" }];
    vi.spyOn(klien, "fetchNotifikasi").mockResolvedValue(payload(sukses));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("0"));
  });

  it("endpoint gagal tidak memaksa angka jadi nol", async () => {
    vi.spyOn(klien, "fetchNotifikasi").mockRejectedValue(new Error("mati"));

    render(<Uji />);

    await waitFor(() => expect(screen.getByTestId("angka").textContent).toBe("0"));
  });
});
