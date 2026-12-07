import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiStatusResponse } from "@/lib/contracts";

/** Versi satu sumber: `cli/Cargo.toml`, sama dengan yang disuntik `next.config.ts`. */
const VERSI_CLI = `v${
  readFileSync(resolve(__dirname, "../../../../../cli/Cargo.toml"), "utf8").match(
    /^version\s*=\s*"([^"]+)"/m,
  )![1]
}`;

const nav = vi.hoisted(() => ({ pathname: "/pipeline" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

import { StatusProvider, UserContext } from "./app-shell";
import { BahasaProvider } from "./bahasa-provider";
import { Sidebar, indikatorServer, versiAutore } from "./sidebar";

const STATUS: ApiStatusResponse = {
  data: {
    system_status: "passed",
    infra: { jenkins: "active", nexus: "active" },
    stats: { total_apps: 1, running_containers: 1 },
    repository_health: { score_percent: 100, total_repos: 1, gold: 1, silver: 0, bronze: 0 },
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

const SEGAR: ApiStatusResponse = { ...STATUS, stale: false };
const BASI: ApiStatusResponse = { ...STATUS, stale: true };

const balas = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

/**
 * `/api/status` dijawab sesuai skenario; `/api/runs` & `/api/active` dibiarkan
 * menggantung selamanya supaya tes footer murni menguji jalur status.
 */
const pasangFetch = (status: ApiStatusResponse | Error) => {
  const fn = vi.fn(async (url: string) => {
    if (url === "/api/status") {
      if (status instanceof Error) throw status;
      return balas(status);
    }
    return new Promise<Response>(() => {});
  });
  vi.stubGlobal("fetch", fn);
  return fn;
};

const renderSidebar = (status: ApiStatusResponse | Error = SEGAR) => {
  pasangFetch(status);
  return render(
    <StatusProvider>
      <Sidebar terbuka />
    </StatusProvider>,
  );
};

/** Footer status butuh satu microtask sebelum provider memasang hasil tarikan. */
const tungguStatus = async (teks: string) => {
  await waitFor(() => expect(screen.getByText(teks)).toBeTruthy());
};

describe("indikatorServer", () => {
  it("hijau saat status segar dan tidak ada kegagalan", () => {
    expect(indikatorServer({ state: SEGAR, failed: false, loading: false })).toEqual({
      tone: "green",
      label: "shell.serverOnline",
      pulse: true,
    });
  });

  it("kuning Data Lama saat snapshot basi walau API menjawab", () => {
    expect(indikatorServer({ state: BASI, failed: false, loading: false })).toEqual({
      tone: "amber",
      label: "shell.dataLama",
      pulse: false,
    });
  });

  it("merah saat tarikan API gagal", () => {
    expect(indikatorServer({ state: null, failed: true, loading: false })).toEqual({
      tone: "red",
      label: "shell.serverOffline",
      pulse: false,
    });
  });

  it("netral selama tarikan pertama belum selesai", () => {
    expect(indikatorServer({ state: null, failed: false, loading: true })).toEqual({
      tone: "neutral",
      label: "shell.memuatStatus",
      pulse: true,
    });
  });

  it("netral saat tarikan selesai tanpa data dan gagal", () => {
    expect(indikatorServer({ state: null, failed: false, loading: false })).toEqual({
      tone: "neutral",
      label: "shell.statusBelum",
      pulse: false,
    });
  });
});

describe("versiAutore", () => {
  const asli = process.env.NEXT_PUBLIC_APP_VERSION;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_APP_VERSION;
  });

  afterEach(() => {
    if (asli === undefined) delete process.env.NEXT_PUBLIC_APP_VERSION;
    else process.env.NEXT_PUBLIC_APP_VERSION = asli;
  });

  it("memakai NEXT_PUBLIC_APP_VERSION saat build menyuntiknya", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "v9.9.9";
    expect(versiAutore()).toBe("v9.9.9");
  });

  it("menampilkan versi dari API, bukan angka build", async () => {
    // `renderSidebar` memasang fetch-nya sendiri, jadi tes ini merender langsung
    // supaya `/api/version` dijawab oleh stub di bawah.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/version") return balas({ data: { cli: "v9.9.9" }, stale: false });
        if (url === "/api/status") return balas(SEGAR);
        return new Promise<Response>(() => {});
      }),
    );

    render(
      <StatusProvider>
        <Sidebar terbuka />
      </StatusProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("versi-cli")).toHaveAttribute("data-sumber", "api"),
    );
    expect(screen.getByTestId("versi-cli")).toHaveTextContent("v9.9.9");
    expect(screen.getByTestId("versi-cli")).not.toHaveTextContent("(build)");
  });

  it("menandai angka build saat API tidak menjawab", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/status") return balas(SEGAR);
        if (url === "/api/version") {
          return { ok: false, status: 503, json: async () => ({ error: "x" }) } as Response;
        }
        return new Promise<Response>(() => {});
      }),
    );

    render(
      <StatusProvider>
        <Sidebar terbuka />
      </StatusProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("versi-cli")).toHaveAttribute("data-sumber", "build"),
    );
    expect(screen.getByTestId("versi-cli")).toHaveTextContent("(build)");
  });

  it("tidak pernah mengaku versi rilis saat env kosong", () => {
    // Fallback harus penanda dev, bukan nomor versi: nomor yang di-hardcode
    // akan basi tiap rilis dan lolos tanpa ketahuan.
    expect(versiAutore()).toBe("v0.0.0-dev");
    expect(versiAutore()).not.toBe(VERSI_CLI);
  });
});

describe("Sidebar", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("menu Pengaturan hanya muncul untuk admin role", () => {
    renderSidebar();
    expect(screen.queryByRole("link", { name: "Pengaturan" })).toBeNull();
    cleanup();

    pasangFetch(SEGAR);
    render(
      <UserContext.Provider value={{ login: "alif", name: "Alif", image: null, role: "admin" }}>
        <StatusProvider>
          <Sidebar terbuka />
        </StatusProvider>
      </UserContext.Provider>,
    );
    expect(screen.getByRole("link", { name: "Pengaturan" })).toHaveAttribute("href", "/settings");
    cleanup();
  });

  it("menaruh logo Tugu Reasuransi di samping nama Autore", () => {
    renderSidebar();

    const logo = screen.getByRole("img", { name: "Tugu Reasuransi" });
    expect(logo).toHaveAttribute("src", "/tugure-logo-asli.png");
    // Tinggi logo menyusut supaya baris merek memuat tagline di sisi kanan
    // tanpa melewati lebar kartu 250px (h-8 = 32px, diukur di browser).
    expect(logo.className).toContain("h-10");
    expect(logo.className).toContain("w-auto");
    // object-contain + shrink-0: ikon tidak boleh dipotong atau digencet flex.
    expect(logo.className).toContain("object-contain");
    expect(logo.className).toContain("shrink-0");
    expect(screen.getByTestId("sidebar-brand").className).toContain("items-center gap-3");
    // Garis abu-abu di bawah logo dihapus agar tidak terputus di tengah jalan
    // saat menu dan navbar terpisah oleh celah 12px.
    expect(screen.getByTestId("sidebar-brand").className).not.toContain("border");
    expect(screen.getByTestId("sidebar-brand").className).not.toContain("border-b");
    expect(screen.getByText("Autore")).toBeTruthy();
  });

  it("tetap menandai rute yang sedang dibuka", () => {
    renderSidebar();

    expect(screen.getByRole("link", { name: /pipeline/i })).toHaveAttribute("aria-current", "page");
  });

  it("merender menu Catatan Audit di bawah Keamanan", () => {
    renderSidebar();
    const auditLink = screen.getByRole("link", { name: /catatan audit/i });
    expect(auditLink).toHaveAttribute("href", "/audit");
  });

  it("menempel tepi viewport tanpa sekat maupun sudut membulat", () => {
    const { container } = renderSidebar();
    const aside = container.querySelector("aside") as HTMLElement;

    // Keluar dari alur flex dan menempel tepi kiri/atas/bawah viewport, jadi tidak
    // ada celah 12px antara jendela dan panel yang terbaca sebagai spasi.
    expect(aside.className).toContain("fixed");
    expect(aside.className).toContain("left-0");
    expect(aside.className).toContain("top-0");
    expect(aside.className).toContain("bottom-0");
    expect(aside.className).not.toContain("left-3");
    expect(aside.className).not.toContain("sticky");
    expect(aside.className).not.toContain("h-screen");
    // Menumpuk di atas topbar (z-10).
    expect(aside.className).toContain("z-20");
    // Panel menempel tepi, jadi tidak boleh ada sudut membulat sama sekali.
    expect(aside.className).not.toContain("rounded");
    expect(aside.className).not.toContain("rounded-br-");
    expect(aside.className).not.toContain("rounded-r-");
    expect(aside.className).not.toContain("rounded-l");
    // Nyatu penuh dengan chrome: bidang sama dengan latar utama #F0F5FE, tanpa
    // border dan tanpa bayangan, supaya tidak ada gradasi tepi yang terbaca
    // sebagai sekat antara sidebar dan area konten.
    expect(aside.className).toContain("bg-[#F0F5FE]");
    expect(aside.className).not.toContain("bg-white");
    expect(aside.className).not.toContain("border");
    expect(aside.className).not.toContain("shadow");
  });

  it("mewarnai menu non-aktif #2E406B dan membiarkan menu aktif memakai warna yang sama", () => {
    renderSidebar();

    const aktif = screen.getByRole("link", { name: /pipeline/i });
    // Teks item aktif memakai warna teks sidebar (#2E406B / #DDE0E5), bukan hijau:
    // sorotan penuh sudah jadi penanda, sama seperti menu Google Cloud Console.
    expect(aktif.className).toContain("text-[#2E406B]");
    expect(aktif.className).toContain("dark:text-[#DDE0E5]");
    // Sorotan berbentuk kapsul membulat yang berhenti dari tepi panel (gaya
    // portal Azure): rounded-lg 8px, bukan bidang mentok tepi.
    expect(aktif.className).toContain("rounded-lg");
    expect(aktif.className).not.toContain("rounded-full");
    // Strip aksen kiri tetap ada, digambar sebagai inset shadow 3px supaya
    // tidak memakan lebar isi (ikon tidak bergeser) dan ikut melengkung.
    expect(aktif.className).toContain("shadow-[inset_3px_0_0_0_#2E406B]");
    expect(aktif.className).toContain("dark:shadow-[inset_3px_0_0_0_#DDE0E5]");
    expect(aktif.className).not.toContain("border-l-4");
    // px-3 di nav + px-3 di baris = 24px, jadi ikon sejajar blok logo (px-6).
    expect(aktif.className).toContain("px-3");
    // Warna sorotan mengikuti Google Cloud Console: #DBEDFC (light) / #2A3F5E (dark).
    expect(aktif.className).toContain("bg-[#DBEDFC]");
    expect(aktif.className).toContain("dark:bg-[#2A3F5E]");
    expect(aktif.className).not.toContain("bg-green-100");

    const nonAktif = screen.getByRole("link", { name: /daftar aplikasi/i });
    expect(nonAktif.className).toContain("text-[#2E406B]");
    expect(nonAktif.className).not.toContain("text-muted");
  });

  it("mendukung palet dark mode #282c32 untuk latar sidebar dan #DDE0E5 untuk teks non-aktif", () => {
    const { container } = renderSidebar();
    const aside = container.querySelector("aside") as HTMLElement;
    expect(aside.className).toContain("bg-[#F0F5FE]");
    expect(aside.className).toContain("dark:bg-[#282c32]");

    // Teks non-aktif memakai #DDE0E5 (abu terang) agar terbaca di latar gelap
    // Console, bukan putih penuh, supaya sorotan #2A3F5E tetap terbaca sebagai
    // satu-satunya elemen terang.
    const nonAktif = screen.getByRole("link", { name: /daftar aplikasi/i });
    expect(nonAktif.className).toContain("dark:text-[#DDE0E5]");
    expect(nonAktif.className).toContain("dark:hover:bg-[#2A3F5E]");
  });

  it("menjaga bentuk footer status di pojok bawah", () => {
    renderSidebar();

    const footer = screen.getByTestId("sidebar-footer");
    expect(footer.className).toContain("flex items-center justify-between");
    expect(footer.className).toContain("px-4 py-3");
    expect(footer.className).not.toContain("border");
    expect(footer.className).not.toContain("border-t");

    const versionText = screen.getByText(versiAutore());
    expect(versionText.className).toContain("text-xs");
    expect(versionText.className).toContain("font-mono");
    expect(versionText.className).toMatch(/text-gray-[56]00/);
    expect(versionText.className).toContain("dark:text-gray-400");
  });

  it("menampilkan Server Online bertitik hijau saat status segar", async () => {
    renderSidebar(SEGAR);

    await tungguStatus("Server Online");
    const dot = screen.getByTestId("server-online-dot");
    expect(dot.className).toContain("h-2.5");
    expect(dot.className).toContain("w-2.5");
    expect(dot.className).toContain("rounded-full");
    expect(dot.className).toContain("bg-green-500");
    expect(dot.className).toContain("animate-pulse");

    const statusText = screen.getByText("Server Online");
    expect(statusText.className).toContain("text-sm");
    expect(statusText.className).toContain("font-medium");
    expect(statusText.className).toContain("text-gray-900");
    expect(statusText.className).toContain("dark:text-[#DDE0E5]");
    // Satu-satunya status koneksi di UI; layar pembaca butuh role live.
    expect(screen.getByRole("status").textContent).toContain("Server Online");
  });

  it("berubah jadi Server Offline bertitik merah saat tarikan API gagal", async () => {
    renderSidebar(new Error("status request failed: 502"));

    await tungguStatus("Server Offline");
    const dot = screen.getByTestId("server-online-dot");
    expect(dot.className).toContain("bg-red-500");
    expect(dot.className).not.toContain("bg-green-500");
    expect(dot.className).not.toContain("animate-pulse");
    expect(screen.queryByText("Server Online")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Server Offline");
  });

  it("berubah jadi Data Lama bertitik kuning saat snapshot API basi", async () => {
    renderSidebar(BASI);

    await tungguStatus("Data Lama");
    const dot = screen.getByTestId("server-online-dot");
    expect(dot.className).toContain("bg-amber-500");
    expect(dot.className).not.toContain("bg-red-500");
    expect(screen.queryByText("Server Offline")).toBeNull();
  });

});

it("footer status dan navigasi ikut bahasa Inggris", async () => {
  pasangFetch(SEGAR);
  render(
    <BahasaProvider awal="en">
      <StatusProvider>
        <Sidebar terbuka />
      </StatusProvider>
    </BahasaProvider>,
  );

  await tungguStatus("Server Online");
  expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeTruthy();
});
