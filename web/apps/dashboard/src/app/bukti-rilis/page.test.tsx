import { susunBuktiRilis, type BuktiRilis, type Release, type ReleaseEvent } from "@autore/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as klien from "@/lib/bukti-rilis-client";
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

describe("BuktiRilisPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    kueri = new URLSearchParams();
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
});
