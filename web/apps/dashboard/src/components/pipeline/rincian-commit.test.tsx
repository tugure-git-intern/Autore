import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { BahasaProvider } from "@/components/bahasa-provider";
import type { KerjaPayload, RunRecord } from "@/lib/contracts";
import * as klien from "@/lib/kerja-client";
import { IsiRincian, RincianCommit, ringkasDariPekerjaan } from "./rincian-commit";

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

/** Isi perubahan baru diminta saat berkas diklik; tes yang bukan tentangnya
 * cukup dapat jawaban "belum ada di salinan repo". */
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(klien, "fetchIsiPerubahan").mockResolvedValue({ jenis: "kosong" });
});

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

const berkasBanyak = (jumlah: number) =>
  Array.from({ length: jumlah }, (_, i) => ({
    status: "diubah" as const,
    berkas: `berkas-${String(i + 1).padStart(2, "0")}.txt`,
    tambah: 1,
    hapus: 0,
  }));

test("daftar berkas panjang dipangkas sepuluh baris, sisanya di balik tombol", async () => {
  gambar(payload(berkasBanyak(25)));

  await waitFor(() => expect(screen.getByText("berkas-10.txt")).toBeTruthy());
  expect(screen.queryByText("berkas-11.txt")).toBeNull();
  expect(screen.getByText("25 berkas berubah")).toBeTruthy();
  expect(screen.getByText("Total baris:")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Tampilkan 15 berkas lainnya" }));

  expect(screen.getByText("berkas-25.txt")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /berkas lainnya/ })).toBeNull();
});

test("daftar sepuluh berkas atau kurang tampil utuh tanpa tombol", async () => {
  gambar(payload(berkasBanyak(10)));

  await waitFor(() => expect(screen.getByText("berkas-10.txt")).toBeTruthy());
  expect(screen.getByText("Total baris:")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /berkas lainnya/ })).toBeNull();
});

test("commit yang salinan repo tak terbaca tetap menjelaskan keadaannya", async () => {
  gambar(payload([]));

  await waitFor(() =>
    expect(screen.getByText("Rincian perubahan belum tersedia untuk commit ini.")).toBeTruthy(),
  );
});

const ISI_VERSION = [
  "diff --git a/VERSION b/VERSION",
  "--- a/VERSION",
  "+++ b/VERSION",
  "@@ -1 +1 @@",
  "-1.0.0",
  "+1.0.1",
].join("\n");

const ISI_SERVER = [
  "diff --git a/server.py b/server.py",
  "--- a/server.py",
  "+++ b/server.py",
  "@@ -0,0 +1 @@",
  "+print(1)",
].join("\n");

test("isi perubahan tidak diminta sebelum berkas diklik", async () => {
  const spy = vi.spyOn(klien, "fetchIsiPerubahan").mockResolvedValue({ jenis: "kosong" });
  gambar(payload([{ status: "diubah", berkas: "VERSION", tambah: 1, hapus: 1 }]));

  await waitFor(() => expect(screen.getByText("VERSION")).toBeTruthy());
  expect(screen.getByText("Pilih berkas untuk melihat perubahannya.")).toBeTruthy();
  expect(spy).not.toHaveBeenCalled();
  expect(screen.queryByText("Isi perubahan")).toBeNull();
  expect(document.querySelector("pre")).toBeNull();
});

test("klik berkas memuat diff berkas itu saja, lalu bisa pindah atau tutup", async () => {
  const spy = vi.spyOn(klien, "fetchIsiPerubahan").mockImplementation(async (_app, _sha, _signal, path) => ({
    jenis: "ada",
    isi: { sha: "9d18c72aaaa", teks: path === "VERSION" ? ISI_VERSION : ISI_SERVER, dipotong: false },
  }));
  gambar(
    payload([
      { status: "diubah", berkas: "VERSION", tambah: 1, hapus: 1 },
      { status: "ditambah", berkas: "server.py", tambah: 5, hapus: 0 },
    ]),
  );

  await waitFor(() => expect(screen.getByText("VERSION")).toBeTruthy());
  const tombolVersion = screen.getByRole("button", { name: /VERSION/ });
  expect(tombolVersion.getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(tombolVersion);
  expect(await screen.findByText("-1.0.0")).toBeTruthy();
  expect(screen.queryByText("+print(1)")).toBeNull();
  expect(tombolVersion.getAttribute("aria-expanded")).toBe("true");
  expect(spy).toHaveBeenCalledWith("cek-cek", "9d18c72aaaa", expect.any(AbortSignal), "VERSION");

  const tombolServer = screen.getByRole("button", { name: /server\.py/ });
  fireEvent.click(tombolServer);
  expect(await screen.findByText("+print(1)")).toBeTruthy();
  expect(screen.queryByText("-1.0.0")).toBeNull();
  expect(spy).toHaveBeenLastCalledWith("cek-cek", "9d18c72aaaa", expect.any(AbortSignal), "server.py");

  fireEvent.click(tombolServer);
  expect(screen.queryByText("+print(1)")).toBeNull();

  // Dibuka lagi: isi yang sama diambil dari cache laci, bukan dari server.
  fireEvent.click(tombolVersion);
  expect(screen.getByText("-1.0.0")).toBeTruthy();
  expect(spy.mock.calls.filter((panggil) => panggil[3] === "VERSION")).toHaveLength(1);
});

test("gagal memuat satu berkas tidak menjatuhkan daftar berkas", async () => {
  vi.spyOn(klien, "fetchIsiPerubahan").mockResolvedValue({ jenis: "gagal", pesan: null });
  gambar(payload([{ status: "diubah", berkas: "VERSION", tambah: 1, hapus: 1 }]));

  await waitFor(() => expect(screen.getByText("VERSION")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: /VERSION/ }));

  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("Rincian perubahan gagal dimuat.")).toBeTruthy();
  expect(screen.getByRole("button", { name: /VERSION/ })).toBeTruthy();
});

test("commit raksasa ditandai dipotong, bukan diam-diam terpangkas", async () => {
  vi.spyOn(klien, "fetchIsiPerubahan").mockResolvedValue({
    jenis: "ada",
    isi: { sha: "9d18c72aaaa", teks: "+satu\n+dua\n+tiga", dipotong: true },
  });
  gambar(payload([{ status: "diubah", berkas: "VERSION", tambah: 3, hapus: 0 }]));

  await waitFor(() => expect(screen.getByText("VERSION")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: /VERSION/ }));

  await waitFor(() =>
    expect(screen.getByText("Ditampilkan 3 baris pertama; perubahannya lebih besar dari batas tampilan.")).toBeTruthy(),
  );
});

test("berkas commit yang belum ada di salinan repo tidak dikarang isinya", async () => {
  gambar(payload([{ status: "diubah", berkas: "VERSION", tambah: 1, hapus: 0 }]));

  await waitFor(() => expect(screen.getByText("VERSION")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: /VERSION/ }));

  await waitFor(() =>
    expect(screen.getByText(/Commit ini belum ada di salinan repo/)).toBeTruthy(),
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

test("blok Rilis menyebut versi, pelaku, dan penyetuju", () => {
  const pekerjaan = payload([]).developers[0].pekerjaan[0];
  render(
    <BahasaProvider awal="id">
      <IsiRincian
        ringkas={ringkasDariPekerjaan(pekerjaan, "tugure-git-intern")}
        pekerjaan={pekerjaan}
        rilis={{ versi: "1.0.1", dijalankan: "andrian", disetujui: "ryusicode", ts: "2026-12-09T16:11:53Z" }}
      />
    </BahasaProvider>,
  );

  expect(screen.getByText("Rilis")).toBeTruthy();
  expect(screen.getByText(/1\.0\.1 → production/)).toBeTruthy();
  expect(screen.getByText(/dijalankan andrian/)).toBeTruthy();
  expect(screen.getByText(/disetujui ryusicode/)).toBeTruthy();
});

test("tanpa catatan promosi, blok Rilis tidak dikarang", () => {
  const pekerjaan = payload([]).developers[0].pekerjaan[0];
  render(
    <BahasaProvider awal="id">
      <IsiRincian ringkas={ringkasDariPekerjaan(pekerjaan, "tugure-git-intern")} pekerjaan={pekerjaan} rilis={null} />
    </BahasaProvider>,
  );

  expect(screen.queryByText("Rilis")).toBeNull();
  expect(screen.queryByText(/→ production/)).toBeNull();
});

test("rilis tanpa penyetuju tidak menulis 'disetujui' kosong", () => {
  const pekerjaan = payload([]).developers[0].pekerjaan[0];
  render(
    <BahasaProvider awal="id">
      <IsiRincian
        ringkas={ringkasDariPekerjaan(pekerjaan, "tugure-git-intern")}
        pekerjaan={pekerjaan}
        rilis={{ versi: "1.0.1", dijalankan: "andrian", disetujui: "", ts: "2026-12-09T16:11:53Z" }}
      />
    </BahasaProvider>,
  );

  expect(screen.getByText(/dijalankan andrian/)).toBeTruthy();
  expect(screen.queryByText(/disetujui/)).toBeNull();
});
