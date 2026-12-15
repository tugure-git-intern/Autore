import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BahasaProvider } from "@/components/bahasa-provider";
import { CabangPanel } from "./cabang-panel";

const laporan = (ubah: Record<string, unknown> = {}) => ({
  app: "cek-cek",
  job: "cek-cek-cabang",
  ada_job: true,
  generated_at: "2026-12-15T20:19:30Z",
  cabang: [
    {
      nama: "uji/cabang-qa",
      build: 2,
      status: "passed",
      mulai: "2026-12-15T20:14:15Z",
      durasi_ms: 75_589,
      url: "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
    },
  ],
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
  expect(screen.getByRole("link", { name: /Build #2 di Jenkins/ })).toHaveAttribute(
    "href",
    "http://j/job/cek-cek-cabang/job/uji%252Fcabang-qa/2/",
  );
});

test("cabang yang sudah dipindai tapi belum dibangun diberi label sendiri", async () => {
  pasang(
    laporan({
      cabang: [{ ...laporan().cabang[0], build: 0, status: "belum_dibangun", durasi_ms: 0 }],
    }),
  );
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
