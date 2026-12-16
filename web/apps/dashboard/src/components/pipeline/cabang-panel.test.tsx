import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BahasaProvider } from "@/components/bahasa-provider";
import { CabangPanel } from "./cabang-panel";

const baris = (ubah: Record<string, unknown> = {}) => ({
  nama: "uji/cabang-qa",
  build: 2,
  status: "passed",
  mulai: "2026-12-15T20:14:15Z",
  durasi_ms: 75_589,
  url: "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
  ...ubah,
});

const laporan = (ubah: Record<string, unknown> = {}) => ({
  app: "cek-cek",
  job: "cek-cek-cabang",
  ada_job: true,
  generated_at: "2026-12-15T20:19:30Z",
  cabang: [baris()],
  ...ubah,
});

const pasang = (data: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data, stale: false }))));

const gambar = () =>
  render(
    <BahasaProvider awal="id">
      <CabangPanel app="cek-cek" />
    </BahasaProvider>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

test("menampilkan cabang ber-PR beserta build dan tautan Jenkins", async () => {
  pasang(laporan());
  gambar();

  expect(await screen.findByText("uji/cabang-qa")).toBeVisible();
  expect(screen.getByText("Lulus")).toBeVisible();
  expect(screen.getByText("#2")).toBeVisible();
  expect(screen.getByRole("link", { name: "Jenkins" })).toHaveAttribute(
    "href",
    "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
  );
});

test("PR yang menempel menampilkan judul, penulis, dan tautannya", async () => {
  pasang(
    laporan({
      cabang: [
        baris({
          pull_request: {
            nomor: 1,
            judul: "Uji build cabang Autore (QA)",
            penulis: "tugure-git-intern",
            url: "https://github.com/MAliffadlan/cek-cek/pull/1",
          },
        }),
      ],
    }),
  );
  gambar();

  expect(await screen.findByText("Uji build cabang Autore (QA)")).toBeVisible();
  expect(screen.getByText("oleh tugure-git-intern")).toBeVisible();
  expect(screen.getByRole("link", { name: "PR #1" })).toHaveAttribute(
    "href",
    "https://github.com/MAliffadlan/cek-cek/pull/1",
  );
});

test("cabang tanpa PR tetap tampil tanpa baris PR", async () => {
  pasang(laporan());
  gambar();

  await screen.findByText("uji/cabang-qa");
  expect(screen.queryByRole("link", { name: /^PR #/ })).toBeNull();
});

test("cabang yang sudah dipindai tapi belum dibangun diberi label sendiri", async () => {
  pasang(laporan({ cabang: [baris({ build: 0, status: "belum_dibangun", durasi_ms: 0 })] }));
  gambar();

  expect(await screen.findByText("Belum dibangun")).toBeVisible();
});

test("aplikasi tanpa job cabang tidak menampilkan kartu", async () => {
  pasang(laporan({ ada_job: false, cabang: [] }));
  gambar();

  await waitFor(() => expect(screen.queryByText("uji/cabang-qa")).toBeNull());
  expect(screen.queryByRole("heading", { name: "Cabang (PR)" })).toBeNull();
});

test("kegagalan membaca Jenkins terlihat, bukan disembunyikan", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
  gambar();

  expect(await screen.findByRole("alert")).toHaveTextContent("Gagal membaca build cabang");
});
