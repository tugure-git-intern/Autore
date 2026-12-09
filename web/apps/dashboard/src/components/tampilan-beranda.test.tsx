import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

import { StatusProvider } from "@/components/app-shell";
import DashboardPage from "../app/page";

/**
 * Tombol Customize beranda: mode atur, sembunyikan blok, kembalikan dari
 * "Tambah blok", dan isi localStorage yang rusak/tak dikenal tidak boleh
 * membuat halaman kosong.
 */

const STATUS = {
  system_status: "idle",
  infra: { jenkins: "active", nexus: "active" },
  stats: { total_apps: 1, running_containers: 0 },
  repository_health: { score_percent: 100, total_repos: 1, gold: 1, silver: 0, bronze: 0 },
  applications: [
    {
      id: "tes-web",
      name: "tes-web",
      status: "unknown",
      last_build: "",
      commit_sha: "",
      security_issues: 0,
    },
  ],
  latest_pipeline: {
    status: "idle",
    failure_reason: "",
    stages: [],
    security_summary: "",
    commit_sha: "",
    author: "",
    raw_log: [],
  },
};

const RUNS = {
  generated_at: "2026-11-04T10:10:00Z",
  window_days: 7,
  runs: [
    {
      app: "tes-web",
      number: 9,
      status: "passed",
      duration_ms: 45_555,
      started_at: "2026-11-04T10:06:06Z",
      commit_sha: "2dfd6ef3b42a965dd03c392095a116faf1c8a8c2",
      author: "Autore CLI <autore@tugu-re.com>",
      url: "http://192.168.0.89:8080/job/tes-web/9",
    },
  ],
  daily: [
    { date: "2026-11-03", passed: 0, failed: 0 },
    { date: "2026-11-04", passed: 4, failed: 1 },
  ],
  totals: { passed: 4, failed: 1, running: 0, dilewati: 0 },
};

const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

function stubApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/status") return ok({ data: STATUS, stale: false });
      if (url === "/api/runs") return ok({ data: RUNS, stale: false });
      if (url === "/api/active") {
        return ok({
          data: { generated_at: "", active: [], counts: { running: 0, queued: 0 } },
          stale: false,
        });
      }
      throw new Error(`permintaan tidak terduga: ${url}`);
    }),
  );
}

const buka = async () => {
  render(
    <StatusProvider>
      <DashboardPage />
    </StatusProvider>,
  );
  await screen.findByText("Tren 7 Hari");
};

const atur = () => fireEvent.click(screen.getByRole("button", { name: "Atur tampilan" }));

describe("tampilan beranda", () => {
  beforeEach(() => {
    stubApi();
    window.localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("tombol Customize membuka mode atur dengan tombol sembunyikan tiap blok", async () => {
    await buka();
    expect(screen.queryByRole("button", { name: "Sembunyikan Pipeline Aktif" })).toBeNull();

    atur();

    expect(screen.getByRole("button", { name: "Selesai" })).toBeTruthy();
    for (const nama of [
      "Sembunyikan Kartu statistik",
      "Sembunyikan Pipeline Aktif",
      "Sembunyikan Tren & Distribusi",
      "Sembunyikan Riwayat Build",
      "Sembunyikan Aplikasi",
    ]) {
      expect(screen.getByRole("button", { name: nama })).toBeTruthy();
    }
  });

  it("blok yang disembunyikan hilang dari DOM dan disimpan di browser", async () => {
    await buka();
    atur();

    fireEvent.click(screen.getByRole("button", { name: "Sembunyikan Tren & Distribusi" }));

    expect(screen.queryByText("Tren 7 Hari")).toBeNull();
    expect(screen.queryByText("Distribusi")).toBeNull();
    expect(window.localStorage.getItem("autore:beranda-blok")).toBe('["grafik"]');
    // Blok lain tidak ikut hilang.
    expect(screen.getByText("Riwayat Build")).toBeTruthy();
  });

  it("blok yang disembunyikan bisa dikembalikan dari Tambah blok", async () => {
    await buka();
    atur();
    fireEvent.click(screen.getByRole("button", { name: "Sembunyikan Tren & Distribusi" }));

    fireEvent.click(screen.getByRole("button", { name: "Tampilkan Tren & Distribusi" }));

    expect(screen.getByText("Tren 7 Hari")).toBeTruthy();
    expect(window.localStorage.getItem("autore:beranda-blok")).toBeNull();
  });

  it("Tampilkan semua mengembalikan seluruh blok", async () => {
    window.localStorage.setItem("autore:beranda-blok", '["grafik","kegiatan","aplikasi"]');

    render(
      <StatusProvider>
        <DashboardPage />
      </StatusProvider>,
    );
    await waitFor(() => expect(screen.queryByText("Tren 7 Hari")).toBeNull());

    atur();
    expect(screen.getByText("Pipeline Aktif")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan semua" }));

    expect(screen.getByText("Tren 7 Hari")).toBeTruthy();
    expect(screen.getByText("Riwayat Build")).toBeTruthy();
    expect(screen.getByText("Aplikasi")).toBeTruthy();
    expect(window.localStorage.getItem("autore:beranda-blok")).toBeNull();
  });

  it("pilihan tersimpan langsung berlaku saat halaman dibuka, id tak dikenal diabaikan", async () => {
    window.localStorage.setItem("autore:beranda-blok", '["kegiatan","id-ngawur"]');

    render(
      <StatusProvider>
        <DashboardPage />
      </StatusProvider>,
    );

    await waitFor(() => expect(screen.queryByText("Riwayat Build")).toBeNull());
    expect(screen.getByText("Tren 7 Hari")).toBeTruthy();
    expect(screen.getByText("Pipeline Aktif")).toBeTruthy();
  });

  it("isi localStorage rusak tidak membuat halaman kosong", async () => {
    window.localStorage.setItem("autore:beranda-blok", "{bukan json");

    await buka();

    expect(screen.getByText("Tren 7 Hari")).toBeTruthy();
    expect(screen.getByText("Riwayat Build")).toBeTruthy();
    expect(screen.getByText("Pipeline Aktif")).toBeTruthy();
  });
});
