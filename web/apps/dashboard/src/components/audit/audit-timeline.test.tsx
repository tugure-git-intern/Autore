import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuditTimeline } from "./audit-timeline";
import type { AuditEntry } from "@/lib/audit-client";

const ENTRIES: AuditEntry[] = [
  {
    ts: "2026-11-08T05:00:00.000Z",
    login: "Alif Fadlan",
    email: "maliffadlan@gmail.com",
    action: "deploy",
    target: "tes-web",
    exit: 0,
  },
  {
    ts: "2026-11-07T12:00:00.000Z",
    login: "Tugure Git",
    email: "bot@tugu.com",
    action: "scan",
    target: "java-tes",
    exit: 1,
  },
  {
    ts: "2026-11-06T08:00:00.000Z",
    login: "Budi Utomo",
    email: "budi@tugu.com",
    action: "quick-start",
    target: "audit-uji3",
    exit: 0,
  },
];

const PROMOSI: AuditEntry = {
  ts: "2026-12-09T16:11:53.397Z",
  login: "Andrian-Maulana",
  email: "andrian@tugu-re.com",
  action: "promote",
  target: "cek-cek",
  exit: 0,
  lingkungan: "production",
  versi: "1.0.1",
  penyetuju: "ryusicode",
};

describe("AuditTimeline", () => {
  it("baris promosi menyebut versi dan penyetuju", () => {
    render(<AuditTimeline entries={[PROMOSI]} />);

    expect(screen.getByText("Versi 1.0.1")).toBeTruthy();
    expect(screen.getByText("Disetujui oleh ryusicode")).toBeTruthy();
  });

  it("baris promosi lama tanpa versi/penyetuju tidak menampilkan kalimat kosong", () => {
    render(<AuditTimeline entries={[{ ...PROMOSI, versi: "", penyetuju: "" }]} />);

    expect(screen.queryByText(/^Versi /)).toBeNull();
    expect(screen.queryByText(/Disetujui oleh/)).toBeNull();
  });

  it("merender daftar timeline dengan avatar, inisial, narasi, dan badge status", () => {
    render(<AuditTimeline entries={ENTRIES} />);

    // Inisial avatar dua kata: "AF", "TG", "BU"
    expect(screen.getByText("AF")).toBeTruthy();
    expect(screen.getByText("TG")).toBeTruthy();
    expect(screen.getByText("BU")).toBeTruthy();

    // Narasi user & target
    expect(screen.getByText("Alif Fadlan")).toBeTruthy();
    expect(screen.getByText("tes-web")).toBeTruthy();
    expect(screen.getByText("java-tes")).toBeTruthy();
    expect(screen.getByText("audit-uji3")).toBeTruthy();

    // Status badges (2 di badge item + 1 di option dropdown filter = 3 total)
    const suksesBadges = screen.getAllByText("Sukses");
    expect(suksesBadges.length).toBe(3);
    expect(screen.getByText("Gagal (1)")).toBeTruthy();
  });

  it("menampilkan jam absolut Jakarta di samping waktu relatif", () => {
    render(<AuditTimeline entries={ENTRIES} />);
    // 2026-11-08T05:00:00Z = 12:00 WIB, 8 November.
    expect(screen.getByText(/8 Nov, 12:00/)).toBeVisible();
  });

  it("menyaring item berdasarkan pencarian teks (user / target)", () => {
    render(<AuditTimeline entries={ENTRIES} />);

    const searchInput = screen.getByPlaceholderText(/cari pengguna atau nama aplikasi/i);
    fireEvent.change(searchInput, { target: { value: "java-tes" } });

    expect(screen.getByText("java-tes")).toBeTruthy();
    expect(screen.queryByText("tes-web")).toBeNull();
    expect(screen.queryByText("audit-uji3")).toBeNull();
  });

  it("menyaring item berdasarkan filter dropdown aksi", () => {
    render(<AuditTimeline entries={ENTRIES} />);

    const aksiSelect = screen.getByLabelText(/saring aksi/i);
    fireEvent.change(aksiSelect, { target: { value: "scan" } });

    expect(screen.getByText("java-tes")).toBeTruthy();
    expect(screen.queryByText("tes-web")).toBeNull();
    expect(screen.queryByText("audit-uji3")).toBeNull();
  });

  it("menyaring item berdasarkan filter dropdown status", () => {
    render(<AuditTimeline entries={ENTRIES} />);

    const statusSelect = screen.getByLabelText(/saring status/i);
    fireEvent.change(statusSelect, { target: { value: "failed" } });

    expect(screen.getByText("java-tes")).toBeTruthy();
    expect(screen.queryByText("tes-web")).toBeNull();
    expect(screen.queryByText("audit-uji3")).toBeNull();
  });

  it("menampilkan empty state jika hasil pencarian kosong dan tombol setel ulang saringan bekerja", () => {
    render(<AuditTimeline entries={ENTRIES} />);

    const searchInput = screen.getByPlaceholderText(/cari pengguna atau nama aplikasi/i);
    fireEvent.change(searchInput, { target: { value: "tidak-ada-aplikasi" } });

    expect(screen.getByText(/tidak ada aktivitas yang cocok/i)).toBeTruthy();
    const resetBtn = screen.getByRole("button", { name: /setel ulang saringan/i });
    fireEvent.click(resetBtn);

    expect(screen.getByText("tes-web")).toBeTruthy();
  });
});

describe("AuditTimeline — baris dari halaman Pengaturan", () => {
  it("aksi settings-users tidak tampil sebagai slug mentah", () => {
    render(
      <AuditTimeline
        entries={[
          {
            ts: "2026-11-22T03:45:00.000Z",
            login: "Tugure Git",
            email: "bot@tugu.com",
            action: "settings-users",
            target: "users:5",
            exit: 0,
          },
        ]}
      />,
    );

    // Label dan narasi Indonesia, bukan `settings-users` / "menjalankan settings-users".
    expect(screen.getByText("Pengaturan")).toBeTruthy();
    expect(screen.getByText(/mengubah daftar pengguna dashboard/)).toBeTruthy();
    expect(screen.queryByText(/menjalankan settings-users/)).toBeNull();
  });
});

describe("AuditTimeline — QA audit log", () => {
  it("log benar-benar kosong: menyapa 'Belum ada aktivitas', bukan pesan filter", () => {
    render(<AuditTimeline entries={[]} />);

    expect(screen.getByText("Belum ada aktivitas")).toBeTruthy();
    expect(screen.queryByText(/tidak ada aktivitas yang cocok/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /setel ulang saringan/i })).toBeNull();
  });

  it("baris tanpa login, email, target, dan exit tidak pernah mencetak undefined", () => {
    const rusak = [
      { ts: "2026-11-08T10:00:00.000Z", action: "deploy" },
    ] as unknown as AuditEntry[];

    render(<AuditTimeline entries={rusak} />);

    expect(document.body.textContent).not.toMatch(/undefined|null/i);
    expect(screen.getByText("Tanpa status")).toBeTruthy();
    expect(screen.queryByText(/Gagal \(/)).toBeNull();
    expect(screen.getByText("tanpa-sesi")).toBeTruthy();
  });

  it("pencarian tetap jalan walau login dan target hilang dari baris", () => {
    const rusak = [
      { ts: "2026-11-08T10:00:00.000Z", action: "deploy" },
    ] as unknown as AuditEntry[];

    render(<AuditTimeline entries={rusak} />);

    fireEvent.change(screen.getByPlaceholderText(/cari pengguna atau nama aplikasi/i), {
      target: { value: "tidak-ada" },
    });

    expect(screen.getByText(/tidak ada aktivitas yang cocok/i)).toBeTruthy();
  });
});

describe("AuditTimeline — garis timeline", () => {
  it("satu garis kontinu dari kartu pertama sampai kartu terakhir", () => {
    const { container } = render(<AuditTimeline entries={ENTRIES} />);

    const rail = container.querySelector("[data-testid='audit-rail']") as HTMLElement;
    expect(rail).toBeTruthy();
    // Panjang penuh: dulu berhenti 24px sebelum kartu (top-6/bottom-6).
    expect(rail.className).toContain("top-0");
    expect(rail.className).toContain("bottom-0");
    expect(rail.className).not.toContain("top-6");
    // Garis ada di pembungkus feed, bukan di dalam kartu: saudara dari <ol>.
    expect(rail.parentElement?.querySelector("ol")).toBeTruthy();
    expect(rail.closest("li")).toBeNull();
    // Rail di BELAKANG kartu (z-0) dan ol di atasnya (z-10): latar kartu menutup
    // rail, jadi border horizontal kartu tidak dipotong rail (tidak ada
    // perpotongan "+"). Rail tetap terlihat di celah antar kartu.
    // Rail z-10: di atas ol (z-auto) supaya terlihat di celah, di bawah kartu z-20.
    expect(rail.className).toContain("z-10");
    const ol = rail.parentElement?.querySelector("ol") as HTMLElement;
    expect(ol.className).not.toContain("z-10");
    expect(ol.className).not.toContain("z-20");
    const li = ol.querySelector("li") as HTMLElement;
    expect(li.className).toContain("z-20");
  });

  it("avatar menimpa garis: latar solid dan lapisan lebih tinggi", () => {
    const { container } = render(<AuditTimeline entries={ENTRIES} />);

    const avatar = container.querySelector("[data-testid='audit-avatar']") as HTMLElement;
    expect(avatar).toBeTruthy();
    // Slot avatar lebih tinggi dari garis (z-10), jadi lingkarannya menutup garis.
    expect(avatar.className).toContain("z-20");

    const lingkaran = avatar.querySelector(".rounded-full") as HTMLElement;
    expect(lingkaran).toBeTruthy();
    expect(lingkaran.className).toContain("rounded-full");
    // Latar solid, bukan transparan: garis terlihat masuk ke dalam avatar lalu berhenti.
    expect(lingkaran.className).toMatch(/bg-(white|emerald-50)/);
  });
  it("avatar di Dark Mode menutup garis: latar solid (bukan transparan) dan ring kanvas", () => {
    const { container } = render(<AuditTimeline entries={ENTRIES} />);

    const lingkaran = container.querySelector("[data-testid='audit-avatar'] .rounded-full") as HTMLElement;
    expect(lingkaran).toBeTruthy();

    // Rail dark memakai #50638b; avatar dulu memakai dark:bg-emerald-950/60
    // (transparan 60%) sehingga garis tembus ke tengah lingkaran. Sekarang latar
    // wajib solid supaya garis berhenti di tepi avatar.
    expect(lingkaran.className).not.toMatch(/\/60|\/70|\/80|\/50/);
    expect(lingkaran.className).toContain("dark:bg-emerald-950");

    // Ring warna kanvas di kedua mode: ada jarak visual antara lingkaran dan rail,
    // jadi garis tidak menempel langsung di tepi avatar.
    expect(lingkaran.className).toContain("ring-2");
    expect(lingkaran.className).toContain("ring-[#fafafa]");
    expect(lingkaran.className).toContain("dark:ring-[#353b43]");
  });
});

describe("AuditTimeline aksi rilis", () => {
  const RILIS: AuditEntry[] = [
    {
      ts: "2026-12-07T03:42:49.000Z",
      login: "Tugure Git",
      email: "bot@tugu.com",
      action: "promote",
      target: "cek-cek",
      exit: 0,
      lingkungan: "production",
    },
    {
      ts: "2026-12-07T03:39:41.000Z",
      login: "Sari",
      email: "sari@tugu.com",
      action: "approve",
      target: "cek-cek",
      exit: 0,
      lingkungan: "staging",
    },
  ];

  it("promote dan approve tampil sebagai narasi, bukan slug mentah", () => {
    render(<AuditTimeline entries={RILIS} />);

    expect(screen.getByText("mempromosikan rilis ke production pada")).toBeTruthy();
    expect(screen.getByText("menyetujui rilis staging pada")).toBeTruthy();
    expect(screen.queryByText(/menjalankan promote pada/)).toBeNull();
  });

  it("lingkungan tampil sebagai badge supaya staging dan production tidak tertukar", () => {
    render(<AuditTimeline entries={RILIS} />);

    expect(screen.getAllByText("production")).toHaveLength(1);
    expect(screen.getAllByText("staging")).toHaveLength(1);
  });
});
