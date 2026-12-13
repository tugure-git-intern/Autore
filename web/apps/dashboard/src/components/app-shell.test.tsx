import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Shell membaca pathname App Router; rute ini yang dipakai tes.
const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));

import type { ActivePayload, ApiStatusResponse, RunsPayload } from "@/lib/contracts";
import type { SessionUser } from "@/lib/current-user";
import { AppShell, useSinkronHalaman } from "./app-shell";
import { useKirimToast } from "./toast";

const USER: SessionUser = { login: "tugure-git-intern", name: "Alif", image: "https://x/a.png" };

const STATUS: ApiStatusResponse = {
  data: {
    system_status: "idle",
    infra: { jenkins: "active", nexus: "active" },
    stats: { total_apps: 1, running_containers: 1 },
    repository_health: { score_percent: 10, total_repos: 10, gold: 1, silver: 0, bronze: 9 },
    applications: [],
    latest_pipeline: {
      status: "idle",
      failure_reason: "",
      stages: [],
      security_summary: "",
      commit_sha: "",
      author: "",
      raw_log: [],
    },
  },
  stale: false,
};

const RUNS: RunsPayload = {
  generated_at: "2026-11-05T03:40:00Z",
  window_days: 7,
  runs: [],
  daily: [],
  totals: { passed: 0, failed: 0, running: 0, dilewati: 0 },
};

const ACTIVE: ActivePayload = {
  generated_at: "2026-11-05T03:40:00Z",
  active: [],
  counts: { running: 0, queued: 0 },
};

const response = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

/** Balasan per endpoint; `runs` bisa ditimpa untuk menguji kegagalan sebagian. */
const balas = (over: { runs?: () => Promise<Response> } = {}) =>
  vi.fn(async (url: string) => {
    if (url === "/api/status") return response(STATUS);
    if (url === "/api/runs") return over.runs ? over.runs() : response({ data: RUNS, stale: false });
    if (url === "/api/notifikasi")
      return response({
        generated_at: "2026-12-13T11:00:00Z",
        items: [],
        ringkas: { hari_ini: 0, gagal: 0, versi_naik: 0 },
      });
    if (url === "/api/active") return response({ data: ACTIVE, stale: false });
    if (url === "/api/version") return response({ data: { cli: "v9.9.9" }, stale: false });
    throw new Error(`permintaan tidak terduga: ${url}`);
  });

const jalur = (fetchMock: ReturnType<typeof vi.fn>) =>
  new Set(fetchMock.mock.calls.map((c) => c[0] as string));

afterEach(() => {
  nav.pathname = "/";
  vi.unstubAllGlobals();
});

/** Halaman contoh yang mendaftarkan penarik datanya sendiri. */
function HalamanUji({ tarik }: { tarik: () => Promise<boolean> }) {
  useSinkronHalaman(tarik);
  return <div>halaman uji</div>;
}

describe("AppShell — Sync menyegarkan halaman aktif", () => {
  it("memanggil penarik halaman yang sedang terbuka saat Sync ditekan", async () => {
    const fetchMock = balas();
    vi.stubGlobal("fetch", fetchMock);
    const tarik = vi.fn(async () => true);

    render(
      <AppShell user={USER}>
        <HalamanUji tarik={tarik} />
      </AppShell>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    expect(tarik).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sinkronkan" }));

    await waitFor(() => expect(tarik).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Data berhasil disinkronkan.")).toBeVisible();
  });

  it("penarik halaman yang gagal membuat toast gagal, tapi data global tetap ditarik", async () => {
    const fetchMock = balas();
    vi.stubGlobal("fetch", fetchMock);
    const tarik = vi.fn(async () => {
      throw new Error("halaman mati");
    });

    render(
      <AppShell user={USER}>
        <HalamanUji tarik={tarik} />
      </AppShell>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));

    fireEvent.click(screen.getByRole("button", { name: "Sinkronkan" }));

    expect(await screen.findByText("Gagal menyinkronkan data.")).toBeVisible();
    expect(tarik).toHaveBeenCalledTimes(1);
    for (const url of ["/api/status", "/api/runs", "/api/active"]) {
      expect(fetchMock.mock.calls.filter((c) => c[0] === url)).toHaveLength(2);
    }
  });

  it("penarik halaman dilepas saat halaman ditinggal", async () => {
    const fetchMock = balas();
    vi.stubGlobal("fetch", fetchMock);
    const tarik = vi.fn(async () => true);

    const { unmount } = render(
      <AppShell user={USER}>
        <HalamanUji tarik={tarik} />
      </AppShell>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    unmount();

    // Shell ikut lepas; yang penting tidak ada panggilan setelah unmount.
    expect(tarik).not.toHaveBeenCalled();
  });
});

describe("AppShell — tombol Sync", () => {
  it("menarik status, runs dan active sekaligus lalu menampilkan toast sukses", async () => {
    const fetchMock = balas();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppShell user={USER}>
        <div />
      </AppShell>,
    );

    // Tiga sumber sudah ditarik saat mount — bukan cuma /api/status.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    expect(jalur(fetchMock)).toEqual(
      new Set(["/api/status", "/api/runs", "/api/active", "/api/version", "/api/notifikasi"]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Sinkronkan" }));
    expect(screen.getByRole("button", { name: "Sinkronkan" })).toBeDisabled();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(8));
    for (const url of ["/api/status", "/api/runs", "/api/active"]) {
      expect(fetchMock.mock.calls.filter((c) => c[0] === url)).toHaveLength(2);
    }

    expect(await screen.findByText("Data berhasil disinkronkan.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Sinkronkan" })).toBeEnabled();
  });

  it("toast gagal kalau satu endpoint menolak, dan tombol kembali aktif", async () => {
    const fetchMock = balas({
      runs: async () => {
        throw new Error("runs mati");
      },
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppShell user={USER}>
        <div />
      </AppShell>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));

    fireEvent.click(screen.getByRole("button", { name: "Sinkronkan" }));

    expect(await screen.findByText("Gagal menyinkronkan data.")).toBeVisible();
    expect(screen.queryByText("Data berhasil disinkronkan.")).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sinkronkan" })).toBeEnabled());
  });

  it("klik beruntun saat sync berjalan tidak menambah permintaan", async () => {
    // Fase 1 (mount) dibalas seketika supaya tidak ada permintaan menggantung;
    // fase 2 ditahan agar Sync benar-benar terlihat sedang berjalan.
    let tahan = false;
    const lepas: (() => void)[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      const body =
        url === "/api/status"
          ? STATUS
          : url === "/api/runs"
            ? { data: RUNS, stale: false }
            : { data: ACTIVE, stale: false };
      if (tahan) await new Promise<void>((r) => lepas.push(r));
      return response(body);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppShell user={USER}>
        <div />
      </AppShell>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));

    tahan = true;
    const tombol = screen.getByRole("button", { name: "Sinkronkan" });
    fireEvent.click(tombol);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(8));
    fireEvent.click(tombol);
    fireEvent.click(tombol);

    expect(fetchMock).toHaveBeenCalledTimes(8);

    await act(async () => {
      lepas.forEach((r) => r());
    });
  });
});

describe("AppShell — notifikasi global", () => {
  it("pesan dari komponen anak muncul sebagai toast yang melayang, bukan di dalam tabel", async () => {
    vi.stubGlobal("fetch", balas());

    function PemakaiToast() {
      const kirim = useKirimToast();
      return (
        <table>
          <tbody>
            <tr>
              <td>
                <button type="button" onClick={() => kirim("Scan keamanan selesai tanpa temuan.", "sukses")}>
                  Scan Keamanan
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      );
    }

    render(
      <AppShell user={USER}>
        <PemakaiToast />
      </AppShell>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Scan Keamanan" }));

    const toast = await screen.findByTestId("toast");
    expect(toast).toHaveTextContent("Scan keamanan selesai tanpa temuan.");
    // Toast hidup di luar kerangka halaman, jadi tidak ada bagian tabel yang rusak.
    expect(screen.getByRole("button", { name: "Scan Keamanan" }).closest("td")?.textContent).toBe(
      "Scan Keamanan",
    );
  });

  it("kegagalan aksi memakai toast merah (role alert)", async () => {
    vi.stubGlobal("fetch", balas());

    function PemakaiToast() {
      const kirim = useKirimToast();
      return (
        <button type="button" onClick={() => kirim("Gagal menyinkronkan data.", "gagal")}>
          Kirim
        </button>
      );
    }

    render(
      <AppShell user={USER}>
        <PemakaiToast />
      </AppShell>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));

    const toast = await screen.findByRole("alert");
    expect(toast).toHaveTextContent("Gagal menyinkronkan data.");
    expect(toast.className).toContain("motion-safe:animate-");
  });
});

describe("AppShell — kerangka mobile", () => {
  it("memasang bar navigasi bawah dan menyisakan ruang bawah supaya konten tidak tertutup", async () => {
    const fetchMock = balas();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppShell user={USER}>
        <div />
      </AppShell>,
    );

    expect(screen.getByRole("navigation", { name: "Navigasi bawah" })).toBeInTheDocument();
    // pb-24 = tinggi bar (64px) + jeda; tanpanya baris terakhir tabel tertutup bar.
    // Padding ada di pembungkus isi, bukan di <main>: latar putih main selebar kolom.
    const isi = screen.getByRole("main").firstElementChild as HTMLElement;
    expect(isi.className).toContain("pb-24");
    expect(isi.className).toContain("sm:pt-4");
    expect(isi.className).toContain("lg:pt-6");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
  });

  it("halaman tanpa kerangka (login) tidak menampilkan bar bawah", async () => {
    nav.pathname = "/login";
    const fetchMock = balas();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppShell user={USER}>
        <div />
      </AppShell>,
    );

    expect(screen.queryByRole("navigation", { name: "Navigasi bawah" })).toBeNull();
    // Nol permintaan: provider status tidak dipasang di halaman auth. Kalau
    // dipasang, fetch-nya menjawab 401 tanpa sesi, penjaga sesi mengalihkan ke
    // /login, dan /login memuat ulang dirinya sendiri tanpa henti.
    await new Promise((selesai) => setTimeout(selesai, 50));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("topbar tidak lagi menampung navigasi: satu baris 64px saja", async () => {
    const fetchMock = balas();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AppShell user={USER}>
        <div />
      </AppShell>,
    );

    // Satu-satunya navigasi di luar sidebar adalah bar bawah — topbar bersih.
    expect(within(screen.getByRole("banner")).queryByRole("navigation")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Navigasi bawah" })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
  });
});

describe("AppShell — Smart Adaptive Polling", () => {
  it("melakukan polling otomatis setiap 15 detik saat idle tanpa memicu tombol Sync", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetchMock = balas();
      vi.stubGlobal("fetch", fetchMock);

      render(
        <AppShell user={USER}>
          <div />
        </AppShell>,
      );

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));

      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(fetchMock.mock.calls.filter((c) => c[0] === "/api/status")).toHaveLength(1);

      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await waitFor(() => expect(fetchMock.mock.calls.filter((c) => c[0] === "/api/status")).toHaveLength(2));

      // Polling background tidak mengunci atau menampilkan spinner pada tombol Sync
      expect(screen.getByRole("button", { name: "Sinkronkan" })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("beralih ke polling 5 detik saat pipeline sedang running", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const runningStatus: ApiStatusResponse = {
        ...STATUS,
        data: {
          ...STATUS.data,
          latest_pipeline: {
            ...STATUS.data.latest_pipeline,
            status: "running",
          },
        },
      };
      const fetchMock = vi.fn(async (url: string) => {
        if (url === "/api/status") return response(runningStatus);
        if (url === "/api/runs") return response({ data: RUNS, stale: false });
        if (url === "/api/active") return response({ data: ACTIVE, stale: false });
        if (url === "/api/version") return response({ data: { cli: "v9.9.9" }, stale: false });
        throw new Error(`unexpected ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      render(
        <AppShell user={USER}>
          <div />
        </AppShell>,
      );

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
      await waitFor(() => expect(screen.getByRole("button", { name: "Sinkronkan" })).toBeEnabled());

      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await waitFor(() => expect(fetchMock.mock.calls.filter((c) => c[0] === "/api/status")).toHaveLength(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it("menghentikan polling saat tab hidden dan langsung memuat ulang saat kembali visible", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetchMock = balas();
      vi.stubGlobal("fetch", fetchMock);

      render(
        <AppShell user={USER}>
          <div />
        </AppShell>,
      );

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });

      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      expect(fetchMock.mock.calls.filter((c) => c[0] === "/api/status")).toHaveLength(1);

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      await waitFor(() => expect(fetchMock.mock.calls.filter((c) => c[0] === "/api/status")).toHaveLength(2));
    } finally {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      vi.useRealTimers();
    }
  });
});
