import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReleaseKeputusan } from "./release-keputusan";

const ID = "tes-testing:" + "a".repeat(40) + ":1";

describe("ReleaseKeputusan", () => {
  const reload = vi.fn();

  beforeEach(() => {
    // Sukses approve memuat ulang kartu; itu perilaku komponen yang sudah ada,
    // jadi yang diuji di sini adalah permintaan yang dikirim, bukan navigasinya.
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    reload.mockClear();
  });

  it("meminta catatan sebelum menyetujui lalu mengirim catatan itu", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReleaseKeputusan releaseId={ID} role="qa" status="menunggu_persetujuan" />);

    fireEvent.click(screen.getByRole("button", { name: /^setujui$/i }));

    const catatan = screen.getByLabelText(/catatan persetujuan/i);
    expect(catatan).toBeVisible();
    // Tanpa catatan, tombol kirim mati: catatan wajib, bukan opsional.
    expect(screen.getByRole("button", { name: /kirim persetujuan/i })).toBeDisabled();

    fireEvent.change(catatan, { target: { value: "Sudah dicek: diff aman." } });
    fireEvent.click(screen.getByRole("button", { name: /kirim persetujuan/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, opsi] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/releases/${encodeURIComponent(ID)}/approve`);
    expect(JSON.parse(String(opsi.body))).toEqual({ catatan: "Sudah dicek: diff aman." });
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("menampilkan galat API apa adanya, termasuk permintaan buka bukti dulu", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "kartu rilis ini belum kamu buka" }), {
            status: 409,
          }),
      ),
    );

    render(<ReleaseKeputusan releaseId={ID} role="qa" status="menunggu_persetujuan" />);
    fireEvent.click(screen.getByRole("button", { name: /^setujui$/i }));
    fireEvent.change(screen.getByLabelText(/catatan persetujuan/i), {
      target: { value: "sudah dicek" },
    });
    fireEvent.click(screen.getByRole("button", { name: /kirim persetujuan/i }));

    await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
    expect(screen.getByRole("alert").textContent).toContain("belum kamu buka");
    expect(reload).not.toHaveBeenCalled();
  });

  it("tidak meminta catatan pada promosi production", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ job: "tes-testing-promote" }), { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<ReleaseKeputusan releaseId={ID} role="admin" status="disetujui" />);
    fireEvent.click(screen.getByRole("button", { name: /promosikan/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, opsi] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/releases/${encodeURIComponent(ID)}/promote`);
    expect(JSON.parse(String(opsi.body))).toEqual({});
    expect(screen.queryByLabelText(/catatan persetujuan/i)).toBeNull();
  });

  it("tombol setujui memang tak ada untuk dev", () => {
    vi.stubGlobal("fetch", vi.fn());
    const { container } = render(
      <ReleaseKeputusan releaseId={ID} role="dev" status="menunggu_persetujuan" />,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe("Rollback Staging", () => {
  const reload = vi.fn();

  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    reload.mockClear();
  });

  it("qa bisa rollback staging untuk rilis yang aktif di staging", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ job: "tes-testing-rollback" }), { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ReleaseKeputusan
        releaseId={ID}
        role="qa"
        status="menunggu_persetujuan"
        stagingAktif
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^rollback staging$/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, opsi] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/releases/${encodeURIComponent(ID)}/rollback`);
    expect(JSON.parse(String(opsi.body))).toEqual({ environment: "staging" });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("tes-testing-rollback"));
    expect(reload).not.toHaveBeenCalled();
  });

  it("label rollback staging menyebut build tujuan bila diketahui", () => {
    vi.stubGlobal("fetch", vi.fn());

    render(
      <ReleaseKeputusan
        releaseId={ID}
        role="qa"
        status="menunggu_persetujuan"
        stagingAktif
        rollbackStagingKe="335"
      />,
    );

    expect(
      screen.getByRole("button", { name: /^kembalikan staging ke #335$/i }),
    ).toBeVisible();
  });

  it("tombol staging tidak muncul kalau rilis bukan deployment aktif di staging", () => {
    vi.stubGlobal("fetch", vi.fn());

    render(
      <ReleaseKeputusan releaseId={ID} role="qa" status="menunggu_persetujuan" />,
    );

    expect(screen.queryByRole("button", { name: /rollback staging/i })).toBeNull();
  });

  it("dev tidak ditawari rollback staging", () => {
    vi.stubGlobal("fetch", vi.fn());

    const { container } = render(
      <ReleaseKeputusan releaseId={ID} role="dev" status="menunggu_persetujuan" stagingAktif />,
    );

    expect(container.firstChild).toBeNull();
  });

  it("rilis berstatus gagal tidak ditawari rollback staging", () => {
    vi.stubGlobal("fetch", vi.fn());

    const { container } = render(
      <ReleaseKeputusan releaseId={ID} role="qa" status="gagal" stagingAktif />,
    );

    expect(container.firstChild).toBeNull();
  });
});
