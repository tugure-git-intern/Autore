import { susunBuktiRilis, type BuktiRilis, type Release, type ReleaseEvent } from "@autore/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/bukti-rilis-client";
import * as runsKlien from "@/lib/runs-client";
import BuktiRilisPage from "./page";

const DIGEST = `sha256:${"a".repeat(64)}`;
const COMMIT = "c1d19ff0381a3961e31bc10c8620438c93b5db76";
const ID_RILIS = `cek-cek:${COMMIT}:76`;

let kueri = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useSearchParams: () => kueri,
}));

const release: Release = {
  id: ID_RILIS,
  application_id: "cek-cek",
  commit_sha: COMMIT,
  image_digest: DIGEST,
  status: "aktif",
  approved_by: "ryusicode",
  alasan: null,
  catatan: null,
  dibuat_oleh: "maliffadlan",
  dibuat_pada: "2026-12-13T10:10:00Z",
  commit_subject: "chore: naikkan versi",
  branch: "main",
  repo_url: "https://github.com/tugure-git-intern/cek-cek",
  versi: "1.0.0",
  menunggu_sejak: "2026-12-13T10:20:00Z",
};

const promosi: ReleaseEvent = {
  id: "cek-cek-76-deploy-production",
  ts: "2026-12-13T11:05:00Z",
  kind: "deploy_result",
  app: "cek-cek",
  environment: "production",
  request_id: "req-1",
  commit: COMMIT,
  build_number: 76,
  versi: "1.0.1",
  digest: DIGEST,
  deployment_id: "dep-production",
  outcome: "success",
  health: "ok",
  health_url: "http://192.168.0.89:8154/healthz",
  actor: "tugure-git-intern",
  active_before: null,
  active_after: { deployment_id: "dep-production", digest: DIGEST },
};

const bukti: BuktiRilis = susunBuktiRilis({
  release,
  events: [promosi],
  audit: [],
  dicetak_oleh: "tugure-git-intern",
  cetak_pada: "2026-12-13T12:00:00.000Z",
});

const stagingEvent: ReleaseEvent = {
  ...promosi,
  id: "cek-cek-76-deploy-staging",
  ts: "2026-12-13T10:18:41Z",
  environment: "staging",
  health_url: "http://192.168.0.89:8153/healthz",
};

const approveEvent: ReleaseEvent = {
  id: "cek-cek-76-approved",
  ts: "2026-12-13T10:25:00Z",
  kind: "approved",
  app: "cek-cek",
  environment: "staging",
  request_id: "req-1",
  commit: COMMIT,
  build_number: 76,
  actor: "ryusicode",
};

const buktiBerperjalanan: BuktiRilis = susunBuktiRilis({
  release,
  events: [stagingEvent, approveEvent, promosi],
  semua_events: [stagingEvent, approveEvent, promosi],
  audit: [],
  dicetak_oleh: "tugure-git-intern",
  cetak_pada: "2026-12-13T12:00:00.000Z",
});

const runsPalsu = {
  data: {
    generated_at: "2026-12-13T12:00:00.000Z",
    window_days: 7,
    runs: [
      {
        app: "cek-cek",
        number: 76,
        status: "passed" as const,
        duration_ms: 1000,
        started_at: "2026-12-13T10:10:00.000Z",
        commit_sha: COMMIT,
        author: "Andrian-Maulana <andrian@tugu-re.com>",
        url: "http://192.168.0.89:8080/job/cek-cek/76",
      },
    ],
    daily: [],
    totals: { passed: 1, failed: 0, running: 0, dilewati: 0 },
  },
  stale: false,
};

describe("BuktiRilisPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    kueri = new URLSearchParams();
    // Default: Jenkins tidak mengenal build ini, jadi barisnya dibiarkan kosong.
    vi.spyOn(runsKlien, "fetchRuns").mockResolvedValue({ data: { ...runsPalsu.data, runs: [] }, stale: false });
  });

  it("merender dokumen rilis lengkap dengan pelaku promosi", async () => {
    kueri = new URLSearchParams({ app: "cek-cek", release: ID_RILIS });
    vi.spyOn(klien, "fetchBuktiRilis").mockResolvedValue({ jenis: "ada", bukti });

    render(<BuktiRilisPage />);

    expect(screen.getByRole("heading", { name: "Bukti Rilis" })).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /1\.0\.1/, level: 2 })).toBeTruthy(),
    );
    expect(screen.getByText(ID_RILIS)).toBeTruthy();
    expect(screen.getAllByText("tugure-git-intern").length).toBeGreaterThan(0);
    expect(screen.getByText(/Deploy production berhasil versi 1.0.1/)).toBeTruthy();
    expect(screen.getByText(/Dicetak oleh/)).toBeTruthy();
  });

  it("menampilkan perjalanan versi dari staging sampai production", async () => {
    kueri = new URLSearchParams({ app: "cek-cek", release: ID_RILIS });
    vi.spyOn(klien, "fetchBuktiRilis").mockResolvedValue({ jenis: "ada", bukti: buktiBerperjalanan });

    render(<BuktiRilisPage />);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Bukti Rilis" })).toBeTruthy());
    const seksi = screen.getByRole("heading", { name: /Perjalanan rilis/ }).closest("section")!;
    const lingkungan = within(seksi)
      .getAllByText(/^(staging|production)$/)
      .map((el) => el.textContent);
    expect(lingkungan).toEqual(["staging", "staging", "production"]);
    expect(within(seksi).getByText("ryusicode")).toBeTruthy();
  });

  it("tidak menggambar blok perjalanan saat dokumen tidak punya kunci versi", async () => {
    kueri = new URLSearchParams({ app: "cek-cek", release: ID_RILIS });
    vi.spyOn(klien, "fetchBuktiRilis").mockResolvedValue({
      jenis: "ada",
      bukti: { ...bukti, perjalanan: null },
    });

    render(<BuktiRilisPage />);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Bukti Rilis" })).toBeTruthy());
    expect(screen.queryByText(/Perjalanan rilis/)).toBeNull();
  });

  it("meminta rilis dipilih bila parameter tidak lengkap dan tidak memanggil API", () => {
    const panggil = vi.spyOn(klien, "fetchBuktiRilis");

    render(<BuktiRilisPage />);

    expect(screen.getByText(/Pilih rilis/)).toBeTruthy();
    expect(panggil).not.toHaveBeenCalled();
  });

  it("membedakan rilis yang tidak ada di ledger dari kegagalan server", async () => {
    kueri = new URLSearchParams({ app: "cek-cek", release: `${COMMIT}:99` });
    vi.spyOn(klien, "fetchBuktiRilis").mockResolvedValue({ jenis: "tidak-ada" });

    render(<BuktiRilisPage />);

    await waitFor(() => expect(screen.getByText(/tidak ditemukan/)).toBeTruthy());
  });

  it("menampilkan pesan galat apa adanya", async () => {
    kueri = new URLSearchParams({ app: "cek-cek", release: ID_RILIS });
    vi.spyOn(klien, "fetchBuktiRilis").mockResolvedValue({
      jenis: "gagal",
      pesan: "invalid Autore bukti rilis payload",
    });

    render(<BuktiRilisPage />);

    await waitFor(() =>
      expect(screen.getByText("invalid Autore bukti rilis payload")).toBeTruthy(),
    );
  });

  it("menulis status rilis dalam bahasa manusia", async () => {
    kueri = new URLSearchParams({ app: "cek-cek", release: ID_RILIS });
    vi.spyOn(klien, "fetchBuktiRilis").mockResolvedValue({
      jenis: "ada",
      bukti: { ...bukti, status: "menunggu_persetujuan" },
    });

    render(<BuktiRilisPage />);

    await waitFor(() => expect(screen.getByText("Menunggu Persetujuan")).toBeTruthy());
    expect(screen.queryByText("menunggu_persetujuan")).toBeNull();
  });

  it("menampilkan penulis commit dan tautan build + log Jenkins", async () => {
    kueri = new URLSearchParams({ app: "cek-cek", release: ID_RILIS });
    vi.spyOn(klien, "fetchBuktiRilis").mockResolvedValue({ jenis: "ada", bukti });
    vi.spyOn(runsKlien, "fetchRuns").mockResolvedValue(runsPalsu);

    render(<BuktiRilisPage />);

    await waitFor(() => expect(screen.getByText(/Andrian-Maulana/)).toBeTruthy());
    // Muncul dua kali: di blok build dokumen dan di baris langkah perjalanan.
    const log = screen.getAllByRole("link", { name: "Log build #76" });
    expect(log).toHaveLength(2);
    for (const tautan of log) {
      expect(tautan).toHaveAttribute("href", "http://192.168.0.89:8080/job/cek-cek/76/console");
    }
    for (const tautan of screen.getAllByRole("link", { name: /Build #76 di Jenkins/ })) {
      expect(tautan).toHaveAttribute("href", "http://192.168.0.89:8080/job/cek-cek/76");
    }
  });

  it("menjelaskan langkah sukses yang mengejar build gagal sebelumnya", async () => {
    const gagal: ReleaseEvent = {
      id: "cek-cek-94-build_failed",
      ts: "2026-12-14T04:21:36Z",
      kind: "build_failed",
      app: "cek-cek",
      environment: "staging",
      request_id: "pipeline",
      commit: COMMIT,
      build_number: 94,
      versi: "1.0.1",
      error: "8. Verify Checksums",
    };
    const sukses: ReleaseEvent = { ...promosi, build_number: 130, environment: "staging", ts: "2026-12-15T19:22:54Z" };
    const berulang = susunBuktiRilis({
      release,
      events: [sukses],
      semua_events: [gagal, sukses],
      audit: [],
      dicetak_oleh: "tugure-git-intern",
      cetak_pada: "2026-12-15T20:00:00.000Z",
    });

    kueri = new URLSearchParams({ app: "cek-cek", release: ID_RILIS });
    vi.spyOn(klien, "fetchBuktiRilis").mockResolvedValue({ jenis: "ada", bukti: berulang });

    render(<BuktiRilisPage />);

    await waitFor(() =>
      expect(screen.getByTestId("langkah-ulangan")).toHaveTextContent(
        "dicoba ulang setelah build #94 gagal di tahap 8. Verify Checksums",
      ),
    );
  });
});
