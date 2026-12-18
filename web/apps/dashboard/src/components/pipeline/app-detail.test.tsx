import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { KerjaPayload } from "@/lib/contracts";
import type { ActivePipeline, ApplicationRecord, DashboardStatus, RunRecord } from "@/lib/contracts";
import type { ApiCabangResponse } from "@/lib/contracts";
import { UserContext } from "@/components/app-shell";
import { BahasaProvider } from "@/components/bahasa-provider";
import * as klien from "@/lib/kerja-client";
import * as klienCabang from "@/lib/cabang-client";

/** Panel cabang fetch sendiri; tes lain tidak boleh menyentuh jaringan. */
vi.mock("@/lib/cabang-client", () => ({ fetchCabang: vi.fn() }));

// Bentuknya sudah diuji di cabang-panel.test; di sini cukup sebagai data.
const laporanCabang = (ubah: Record<string, unknown> = {}) =>
  ({
  data: {
    app: "portal-klaim",
    job: "portal-klaim-cabang",
    ada_job: true,
    generated_at: "2026-12-15T20:19:30Z",
    cabang: [
      {
        nama: "uji/cabang-qa",
        build: 2,
        status: "passed",
        mulai: "2026-12-15T20:14:15Z",
        durasi_ms: 75_589,
        url: "http://j/job/portal-klaim-cabang/job/uji%252Fcabang-qa/2/",
      },
    ],
    ...ubah,
    },
    stale: false,
  }) as unknown as ApiCabangResponse;

vi.mocked(klienCabang.fetchCabang).mockResolvedValue(laporanCabang({ ada_job: false, cabang: [] }));
import { AppDetail } from "./app-detail";

const app: ApplicationRecord = {
  id: "portal-klaim",
  name: "Portal Klaim",
  status: "failed",
  last_build: "2026-11-03T10:00:00Z",
  commit_sha: "aaaaaaa1",
  security_issues: 1,
  author: "MAliffadlan <maliffadlan@users.noreply.github.com>",
  deployed: true,
};

type Pipeline = DashboardStatus["latest_pipeline"];

const pipelineMilikAppLain: Pipeline = {
  status: "passed",
  failure_reason: "",
  stages: ["checkout", "scan", "build"],
  security_summary: "Tidak ada temuan keamanan.",
  commit_sha: "bbbbbbb9",
  author: "Orang Lain",
  raw_log: ["Pipeline selesai tanpa error."],
};

const pipelineCocok: Pipeline = { ...pipelineMilikAppLain, commit_sha: "aaaaaaa1" };

const run = (ubah: Partial<RunRecord> = {}): RunRecord => ({
  app: "portal-klaim",
  number: 12,
  status: "passed",
  duration_ms: 42_000,
  started_at: "2026-11-03T10:00:00Z",
  commit_sha: "aaaaaaa1",
  author: "MAliffadlan",
  url: "https://jenkins.local:8080/job/portal-klaim/12/",
  ...ubah,
});

const aktif = (ubah: Partial<ActivePipeline> = {}): ActivePipeline => ({
  app: "portal-klaim",
  number: 0,
  status: "queued",
  branch: "main",
  commit_sha: "aaaaaaa1",
  author: "MAliffadlan",
  started_at: "2026-11-03T10:00:00Z",
  url: "https://jenkins.local:8080/job/portal-klaim/",
  ...ubah,
});

const gambar = (ubah: Partial<Parameters<typeof AppDetail>[0]> = {}) =>
  render(
    <AppDetail
      app={app}
      pipeline={pipelineMilikAppLain}
      runs={[]}
      aktif={[]}
      applications={[app]}
      {...ubah}
    />,
  );

test("menampilkan fakta per aplikasi dan tidak mengklaim pipeline global sebagai miliknya", () => {
  const appLulus = { ...app, status: "passed" as const };
  gambar({ app: appLulus, applications: [appLulus] });

  expect(screen.getByRole("heading", { name: "Detail Pipeline" })).toBeVisible();
  expect(screen.getByText("MAliffadlan <maliffadlan@users.noreply.github.com>")).toBeVisible();
  expect(screen.getByText("1 temuan keamanan")).toBeVisible();
  expect(screen.getByText("Terpasang")).toBeVisible();
  expect(screen.getByText(/Pipeline terakhir di workspace ini bukan milik Portal Klaim/)).toBeVisible();
  expect(screen.queryByRole("list", { name: "Tahapan pipeline" })).toBeNull();
  expect(screen.queryByText("Pipeline selesai tanpa error.")).toBeNull();
});

test("aplikasi yang build-nya dilewati tetap menampilkan commit dari riwayat Jenkins", () => {
  // Repo scaffold: belum ada record pipeline, tapi Jenkins sudah mencatat build #2
  // (NOT_BUILT). Kartu Commit tidak boleh kosong dan peringatan "bukan milik" tidak
  // boleh muncul karena tidak ada commit aplikasi untuk dibandingkan.
  const appBaru: ApplicationRecord = {
    ...app,
    status: "unknown",
    last_build: "",
    commit_sha: "",
    author: "",
    security_issues: 0,
    deployed: false,
  };
  gambar({
    app: appBaru,
    applications: [appBaru],
    pipeline: { ...pipelineMilikAppLain, status: "idle", commit_sha: "" },
    runs: [run({ number: 2, status: "dilewati", commit_sha: "0b246a6", author: "tugure-git-intern" })],
  });

  const kartuCommit = screen.getByText("Commit").closest("div");
  expect(kartuCommit).not.toBeNull();
  expect(within(kartuCommit as HTMLElement).getByText("0b246a6")).toBeVisible();
  expect(screen.getByText("Dilewati")).toBeVisible();
  const kartuStatus = screen.getByText("Status").closest("div");
  expect(kartuStatus).not.toBeNull();
  expect(within(kartuStatus as HTMLElement).getByText("Menunggu kode pertama")).toBeVisible();
  expect(screen.queryByText("Belum ada hasil scan")).toBeNull();
  expect(screen.queryByText(/bukan milik/)).toBeNull();
});

test("memakai pipeline workspace begitu commit-nya cocok dengan aplikasi", () => {
  const appLulus = { ...app, status: "passed" as const };
  gambar({ app: appLulus, applications: [appLulus], pipeline: pipelineCocok });

  expect(screen.getByRole("list", { name: "Tahapan pipeline" })).toBeVisible();
  expect(screen.getByRole("region", { name: "Detail Log" })).toBeVisible();
  expect(screen.queryByText(/bukan milik Portal Klaim/)).toBeNull();
});

test("aplikasi gagal tidak pernah menampilkan timeline hijau milik aplikasi lain", () => {
  const dummy = { ...app, id: "autore-dummy", name: "autore-dummy", status: "passed" as const };
  gambar({
    applications: [app, dummy],
    pipeline: pipelineCocok,
    runs: [run({ number: 13, status: "failed", url: "https://jenkins.local:8080/job/portal-klaim/13/" })],
  });

  const kartu = screen.getByTestId("detail-gagal");
  expect(within(kartu).getByText("Pipeline gagal, cek log Jenkins.")).toBeVisible();
  expect(screen.queryByRole("list", { name: "Tahapan pipeline" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Detail Log" })).toBeNull();
  expect(screen.queryByText("Pipeline selesai tanpa error.")).toBeNull();
  expect(within(kartu).getByRole("link", { name: /Buka log build #13/ })).toHaveAttribute(
    "href",
    "https://jenkins.local:8080/job/portal-klaim/13/",
  );
});

test("riwayat build hanya memuat aplikasi terpilih, dengan link Jenkins per build", () => {
  gambar({
    runs: [
      run({ number: 12 }),
      run({ app: "app-lain", number: 7, url: "https://jenkins.local:8080/job/app-lain/7/" }),
      run({ number: 11, started_at: "2026-11-02T10:00:00Z" }),
    ],
  });

  const riwayat = screen.getByRole("list", { name: "Riwayat build aplikasi ini" });
  const baris = within(riwayat).getAllByTestId("detail-run-row");
  expect(baris).toHaveLength(2);
  expect(baris[0]).toHaveTextContent("#12");
  expect(baris[0]).toHaveTextContent("42.0s");
  expect(within(riwayat).getByRole("link", { name: /#12/ })).toHaveAttribute(
    "href",
    "https://jenkins.local:8080/job/portal-klaim/12/",
  );
  expect(within(riwayat).queryByText(/app-lain/)).toBeNull();
});

test("mengabsen jujur saat aplikasi belum pernah dibangun", () => {
  gambar();

  expect(screen.getByText("Belum ada build untuk aplikasi ini")).toBeVisible();
  expect(screen.queryByRole("link", { name: /Jenkins/ })).toBeNull();
});

test("menampilkan status berjalan/menunggu hanya untuk aplikasi ini", () => {
  gambar({ aktif: [aktif({ status: "queued" }), aktif({ app: "app-lain", status: "running" })] });

  const strip = screen.getByTestId("detail-aktif");
  expect(within(strip).getByText("Menunggu")).toBeVisible();
  expect(within(strip).getByText("Sedang menunggu di antrean Jenkins")).toBeVisible();
  expect(within(strip).queryByText("Berjalan")).toBeNull();
});

test("meneruskan aksi kembali ke daftar untuk layar sempit", () => {
  const onDaftar = vi.fn();
  gambar({ onDaftar });

  fireEvent.click(screen.getByRole("button", { name: /Daftar aplikasi/ }));

  expect(onDaftar).toHaveBeenCalled();
});

test("kartu gagal menyebut port yang bentrok, bukan cuma menyuruh buka log", () => {
  const pipelinePortBentrok: Pipeline = {
    ...pipelineCocok,
    status: "failed",
    failure_reason: "Build di Jenkins gagal (FAILURE). Buka detail teknis untuk melihat sebabnya.",
    raw_log: [
      "Menjalankan container kandidat pada port sementara 127.0.0.1:18088...",
      "Bind for 127.0.0.1:8088 failed: port is already allocated",
    ],
  };
  // Aplikasi & pipeline dua-duanya gagal: itu pasangan yang cocok, jadi detail
  // pipeline-nya benar-benar dirender.
  gambar({ app, applications: [app], pipeline: pipelinePortBentrok });

  expect(
    screen.getByText(
      "Port 8088 sudah dipakai aplikasi lain. Ganti deployPort di Jenkinsfile ke port bebas, lalu deploy ulang.",
    ),
  ).toBeVisible();
});

test("detail aplikasi ikut bahasa Inggris", () => {
  render(
    <BahasaProvider awal="en">
      <AppDetail app={app} pipeline={pipelineCocok} runs={[]} aktif={[]} applications={[app]} />
    </BahasaProvider>,
  );

  expect(screen.getByRole("heading", { name: "Pipeline Detail" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Run Again" })).toBeVisible();
  expect(screen.getByText("Last build")).toBeVisible();
  expect(screen.getByText("No builds for this application yet")).toBeVisible();
  expect(screen.getByText("1 security findings")).toBeVisible();
  expect(screen.getByText("Deployed")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Build History" })).toBeVisible();
});

test("penjelasan pipeline milik aplikasi lain memakai bahasa Inggris", () => {
  render(
    <BahasaProvider awal="en">
      <AppDetail
        app={{ ...app, status: "passed", commit_sha: "aaaaaaa1" }}
        pipeline={pipelineMilikAppLain}
        runs={[]}
        aktif={[]}
        applications={[{ ...app, status: "passed", commit_sha: "aaaaaaa1" }]}
      />
    </BahasaProvider>,
  );

  expect(
    screen.getByText(/The workspace's latest pipeline does not belong to Portal Klaim/),
  ).toBeVisible();
  expect(screen.getByText(/belongs to another application|not mixed up with Portal Klaim's own build/)).toBeVisible();
});

test("Fakta Versi menampilkan versi build, dan riwayat memuat subjek commit", () => {
  gambar({
    app: { ...app, versi: "1.0.1" },
    runs: [run({ commit_subject: "chore: naikkan versi aplikasi ke 1.0.1" })],
  });

  expect(screen.getByText("Versi")).toBeVisible();
  expect(screen.getByText("1.0.1")).toBeVisible();
  // "Kerja apa" satu build: subjek commitnya, bukan hanya sha.
  expect(screen.getByText("chore: naikkan versi aplikasi ke 1.0.1")).toBeVisible();
});

test("build tanpa catatan rilis tidak mengarang versi maupun subjek", () => {
  gambar({ app: { ...app, versi: "" }, runs: [run()] });

  // Strip, bukan "tanpa versi" — halaman ini tidak tahu versinya, bukan tahu kosong.
  expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  expect(screen.queryByText(/chore:/)).toBeNull();
});

const KERJA: KerjaPayload = {
  generated_at: "2026-11-03T11:00:00Z",
  pull_requests: [],
  pull_request_status: "ok",
  rentang: { dari: "2026-11-03T10:00:00Z", sampai: "2026-11-03T10:00:00Z" },
  developers: [
    {
      penulis: "MAliffadlan <maliffadlan@users.noreply.github.com>",
      jumlah_build: 1,
      jumlah_aplikasi: 1,
      jumlah_gagal: 0,
      versi: [{ app: "portal-klaim", versi: "1.2.3" }],
      pekerjaan: [
        {
          kunci: "portal-klaim:aaaaaaa1",
          sha: "aaaaaaa1",
          app: "portal-klaim",
          judul: "fix: perbaiki klaim",
          versi: "1.2.3",
          ts: "2026-11-03T10:00:00Z",
          nomor: 12,
          tautan: "https://jenkins.local:8080/job/portal-klaim/12/",
          status: "passed",
          jumlah_build: 1,
          jumlah_gagal: 0,
          perubahan: [{ status: "diubah", berkas: "app.py", tambah: 3, hapus: 1 }],
        },
      ],
    },
  ],
  tanpa_penulis: 0,
  total_build: 1,
};

test("klik baris riwayat membuka laci rincian perubahan, dan bisa ditutup", async () => {
  vi.spyOn(klien, "fetchKerja").mockResolvedValue({ jenis: "ada", kerja: KERJA });
  gambar({ runs: [run({ commit_subject: "fix: perbaiki klaim" })] });

  fireEvent.click(screen.getByTestId("detail-run-row"));

  const laci = await screen.findByRole("dialog", { name: "Rincian perubahan" });
  expect(within(laci).getByText("fix: perbaiki klaim")).toBeVisible();
  await waitFor(() => expect(within(laci).getByText("app.py")).toBeVisible());

  fireEvent.click(within(laci).getByRole("button", { name: "Tutup" }));
  // Laci tertutup tetap ada di DOM (supaya animasinya jalan) tapi disembunyikan
  // dari pembaca layar, jadi queryByRole tidak lagi menemukannya.
  expect(screen.queryByRole("dialog", { name: "Rincian perubahan" })).toBeNull();
});

test("menampilkan build cabang (PR) beserta tautan Jenkins", async () => {
  vi.mocked(klienCabang.fetchCabang).mockResolvedValue(laporanCabang());
  gambar();

  expect(await screen.findByRole("heading", { name: "Cabang (PR)" })).toBeVisible();
  expect(screen.getByText("uji/cabang-qa")).toBeVisible();
  expect(screen.getByRole("link", { name: "Jenkins" })).toHaveAttribute(
    "href",
    "http://j/job/portal-klaim-cabang/job/uji%252Fcabang-qa/2/",
  );
});

test("role qa tidak melihat tombol Jalankan Ulang (pemicu build baru)", () => {
  render(
    <UserContext.Provider value={{ login: "ryusicode", name: "QA", image: null, role: "qa" }}>
      <AppDetail
        app={app}
        pipeline={pipelineMilikAppLain}
        runs={[]}
        aktif={[]}
        applications={[app]}
      />
    </UserContext.Provider>,
  );

  expect(screen.queryByRole("button", { name: "Jalankan Ulang" })).toBeNull();
});

test("role dev tetap melihat tombol Jalankan Ulang", () => {
  render(
    <UserContext.Provider value={{ login: "maliffadlan", name: "Dev", image: null, role: "dev" }}>
      <AppDetail
        app={app}
        pipeline={pipelineMilikAppLain}
        runs={[]}
        aktif={[]}
        applications={[app]}
      />
    </UserContext.Provider>,
  );

  expect(screen.getByRole("button", { name: "Jalankan Ulang" })).toBeVisible();
});
