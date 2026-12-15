import { render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { BahasaProvider } from "@/components/bahasa-provider";
import type { KerjaPayload, RunRecord } from "@/lib/contracts";
import * as klien from "@/lib/kerja-client";
import { RincianCommit } from "./rincian-commit";

const run: RunRecord = {
  app: "cek-cek",
  number: 117,
  status: "passed",
  duration_ms: 42_000,
  started_at: "2026-12-15T04:00:00Z",
  commit_sha: "9d18c72aaaa",
  author: "tugure-git-intern <tugure.gitintern@tugu-re.com>",
  commit_subject: "feat(kerja): tampilkan jumlah baris per berkas",
  url: "https://jenkins.local:8080/job/cek-cek/117/",
};

function payload(perubahan: KerjaPayload["developers"][number]["pekerjaan"][number]["perubahan"]): KerjaPayload {
  return {
    generated_at: "2026-12-15T05:00:00Z",
    pull_requests: [],
    pull_request_status: "ok",
    rentang: { dari: "2026-12-15T04:00:00Z", sampai: "2026-12-15T04:00:00Z" },
    developers: [
      {
        penulis: "tugure-git-intern <tugure.gitintern@tugu-re.com>",
        jumlah_build: 1,
        jumlah_aplikasi: 1,
        jumlah_gagal: 0,
        versi: [{ app: "cek-cek", versi: "1.0.1" }],
        pekerjaan: [
          {
            kunci: "cek-cek:9d18c72aaaa",
            sha: "9d18c72aaaa",
            app: "cek-cek",
            judul: run.commit_subject ?? "",
            versi: "1.0.1",
            ts: "2026-12-15T04:00:00Z",
            nomor: 117,
            tautan: run.url ?? "",
            status: "passed",
            jumlah_build: 1,
            jumlah_gagal: 0,
            perubahan,
          },
        ],
      },
    ],
    tanpa_penulis: 0,
    total_build: 1,
  };
}

const gambar = (isi: KerjaPayload) => {
  vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: isi });
  return render(
    <BahasaProvider awal="id">
      <RincianCommit run={run} />
    </BahasaProvider>,
  );
};

test("menampilkan berkas yang berubah dengan angka baris dan totalnya", async () => {
  gambar(
    payload([
      { status: "diubah", berkas: "VERSION", tambah: 1, hapus: 1 },
      { status: "ditambah", berkas: "server.py", tambah: 12, hapus: 0 },
    ]),
  );

  await waitFor(() => expect(screen.getByText("VERSION")).toBeTruthy());
  expect(screen.getByText("server.py")).toBeTruthy();
  expect(screen.getByText("feat(kerja): tampilkan jumlah baris per berkas")).toBeTruthy();
  expect(screen.getByText("tugure-git-intern <tugure.gitintern@tugu-re.com>")).toBeTruthy();
  expect(screen.getByText("2 berkas berubah")).toBeTruthy();
  expect(screen.getAllByText("+12")).toHaveLength(1); // berkasnya saja
  expect(screen.getAllByText("−1")).toHaveLength(2); // berkas + baris total
  expect(screen.getByText("Total baris:")).toBeTruthy();
});

test("berkas biner tidak ditulis +0 −0", async () => {
  gambar(
    payload([
      { status: "diubah", berkas: "gambar.png", tambah: null, hapus: null },
      { status: "diubah", berkas: "app.py", tambah: 3, hapus: 2 },
    ]),
  );

  await waitFor(() => expect(screen.getByText("gambar.png")).toBeTruthy());
  // Berkasnya sendiri + baris total: berdua menulis +3 −2, berkas biner tidak.
  expect(screen.getAllByText("+3")).toHaveLength(2);
  expect(screen.getAllByText("−2")).toHaveLength(2);
  expect(screen.queryByText("−0")).toBeNull();
  expect(screen.queryByText("+0")).toBeNull();
});

test("commit yang salinan repo tak terbaca tetap menjelaskan keadaannya", async () => {
  gambar(payload([]));

  await waitFor(() =>
    expect(screen.getByText("Rincian perubahan belum tersedia untuk commit ini.")).toBeTruthy(),
  );
});

test("akun tanpa wewenang dibedakan dari server yang gagal", async () => {
  vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "terlarang" });
  render(
    <BahasaProvider awal="id">
      <RincianCommit run={run} />
    </BahasaProvider>,
  );

  await waitFor(() =>
    expect(screen.getByText("Akun ini tidak berwenang membaca rincian perubahan.")).toBeTruthy(),
  );
});
