import { render, screen, within } from "@testing-library/react";
import { vi } from "vitest";
import { Folder } from "lucide-react";

// The sidebar reads the App Router pathname; pin it to "/" for the unit run.
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

import { StatusProvider } from "./app-shell";
import { BahasaProvider } from "./bahasa-provider";
import { EmptyApplications } from "./empty-applications";
import { Sidebar } from "./sidebar";
import { StatCard, type StatTone } from "./stat-card";
import { StatusBadge } from "./status-badge";

/** Sidebar membaca useStatus(); tarikan /api/status dibiarkan menggantung. */
const renderSidebar = () => {
  vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
  return render(
    <StatusProvider>
      <Sidebar terbuka />
    </StatusProvider>,
  );
};

describe("StatusBadge", () => {
  it("renders neutral text for unknown security state", () => {
    render(<StatusBadge status="unknown" />);
    expect(screen.getByText("Belum ada hasil scan")).toHaveClass("bg-gray-100", "text-gray-700");
  });

  it("maps passed and running to pastel badges", () => {
    render(<StatusBadge status="passed" />);
    expect(screen.getByText("Lulus")).toHaveClass("bg-green-100", "text-green-700");
  });

  it("flags failures with an alert role", () => {
    render(<StatusBadge status="failed" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Gagal");
  });

  it("reads a never-built app as waiting for first code in pipeline context", () => {
    // `unknown` di halaman Security = "belum ada hasil scan"; di konteks pipeline
    // artinya aplikasi belum pernah dibangun.
    render(<StatusBadge status="unknown" belumAdaKode />);
    expect(screen.getByText("Menunggu kode pertama")).toHaveClass("bg-gray-100", "text-gray-700");
    expect(screen.queryByText("Belum ada hasil scan")).toBeNull();
  });

  it("shows a skipped build as neutral, not as failure", () => {
    // Build NOT_BUILT (repo masih scaffold) tidak boleh tampil merah "Gagal".
    render(<StatusBadge status="dilewati" />);
    const badge = screen.getByText("Dilewati");
    expect(badge).toHaveClass("bg-gray-100", "text-gray-700");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ikut bahasa aktif dan tetap membawa warna yang sama", () => {
    render(
      <BahasaProvider awal="en">
        <StatusBadge status="passed" />
        <StatusBadge status="failed" />
      </BahasaProvider>,
    );

    expect(screen.getByText("Passed")).toHaveClass("bg-green-100", "text-green-700");
    expect(screen.getByText("Failed")).toHaveClass("bg-red-100", "text-red-700");
  });
});

describe("StatCard", () => {
  it("uses a thin border and no elevation", () => {
    render(<StatCard label="Total Terdaftar" value="12" icon={Folder} tone="blue" />);
    const card = screen.getByText("Total Terdaftar").closest("section");
    expect(card).toHaveClass("border", "border-gray-200");
    expect(card?.className).not.toMatch(/shadow/);
    expect(screen.getByText("12")).toBeInTheDocument();
  });

  it("keeps the value on a single line so the four cards stay even", () => {
    render(<StatCard label="Infrastruktur CI/CD" value="Jenkins & Nexus" icon={Folder} tone="violet" />);
    expect(screen.getByText("Jenkins & Nexus")).toHaveClass("whitespace-nowrap");
  });

  it("puts the icon tile on the label row and the value below it", () => {
    const { container } = render(
      <StatCard label="Infrastruktur CI/CD" value="Jenkins & Nexus" icon={Folder} tone="violet" />,
    );
    const card = container.querySelector("section") as HTMLElement;
    const label = screen.getByText("Infrastruktur CI/CD");
    const value = screen.getByText("Jenkins & Nexus");
    const tile = card.querySelector("[aria-hidden='true']") as HTMLElement;

    expect(tile.parentElement).toBe(label.parentElement);
    expect(value.parentElement).toBe(card);
    expect(tile.compareDocumentPosition(value) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("gives each icon its own colour but no background plate", () => {
    const warna: Record<StatTone, string> = {
      blue: "text-blue-600",
      green: "text-green-600",
      violet: "text-violet-600",
      amber: "text-amber-600",
    };

    for (const [tone, teks] of Object.entries(warna) as [StatTone, string][]) {
      const { container, unmount } = render(<StatCard label="Label" value="Nilai" icon={Folder} tone={tone} />);
      const ikon = container.querySelector("[aria-hidden='true']") as HTMLElement;
      expect(ikon).toHaveClass(teks);
      // Tanpa bidang latar: tidak ada kelas latar, terang maupun gelap.
      expect(ikon.className).not.toMatch(/(^|\s)bg-/);
      expect(ikon.className).not.toMatch(/\bdark:bg-/);
      unmount();
    }
  });
});

describe("Sidebar", () => {
  it("labels the PRD routes and highlights the active one in PRD green", () => {
    renderSidebar();
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual([
      "/",
      "/applications",
      "/pipeline",
      "/kerja",
      "/notifikasi",
      "/security",
      "/audit",
    ]);

    // Menu aktif memakai sorotan #DBEDFC (pola Google Cloud Console) dengan teks
    // hijau PRD yang tetap terbaca di latar chrome #F0F5FE.
    const active = screen.getByRole("link", { name: "Dashboard" });
    expect(active).toHaveClass("bg-[#DBEDFC]", "text-[#2E406B]");
    expect(active).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Daftar Aplikasi" })).not.toHaveClass("bg-[#DBEDFC]");
    expect(screen.getByRole("link", { name: "Pipeline & Log" })).not.toHaveClass("bg-[#DBEDFC]");

    expect(screen.queryByText(/buat aplikasi|tambah aplikasi|aplikasi baru/i)).toBeNull();
  });

  it("sizes the brand block to the 64px topbar without orphaned border line", () => {
    renderSidebar();
    expect(screen.getByTestId("sidebar-brand")).toHaveClass("h-16");
    expect(screen.getByTestId("sidebar-brand").className).not.toContain("border");
  });

  it("menjaga ikon nav rata pada satu garis dengan sorotan kapsul membulat", () => {
    renderSidebar();
    const aside = screen.getByRole("complementary");
    const links = within(aside).getAllByRole("link");

    for (const link of links) {
      expect(link).toHaveClass("items-center", "gap-3");
      expect(link.className).not.toMatch(/-m[lrxt]/);
      // Semua baris memakai geometri yang sama: kapsul 8px + px-3. Sorotan
      // hanya mengganti warna, jadi tepi kiri ikon tidak bergeser antar baris
      // (dulu strip aksen 4px memaksa padding berbeda untuk baris aktif).
      expect(link).toHaveClass("rounded-lg", "px-3");
      expect(link.className).not.toContain("border-l-4");
    }
  });
});

describe("EmptyApplications", () => {
  it("states the registry is empty without inventing data", () => {
    render(<EmptyApplications />);
    expect(screen.getByText("Belum ada aplikasi yang didaftarkan.")).toBeVisible();
  });

  it("menerjemahkan kalimat kosong di mode Inggris", () => {
    render(
      <BahasaProvider awal="en">
        <EmptyApplications />
      </BahasaProvider>,
    );
    expect(screen.getByText("No applications registered yet.")).toBeVisible();
  });

  it("adds no second border box inside the already-bordered panel", () => {
    const { container } = render(<EmptyApplications />);
    expect(container.querySelector(".border")).toBeNull();
  });

  it("hugs 160px, keeps a neutral tile and only the heading copy", () => {
    const { container } = render(<EmptyApplications />);
    const root = container.firstElementChild as HTMLElement;

    expect(root).toHaveClass("min-h-[160px]", "text-muted");
    expect(root.className).not.toMatch(/py-(1[6-9]|2[0-9])/);
    expect(root.textContent).toBe("Belum ada aplikasi yang didaftarkan.");

    const tile = root.querySelector("[aria-hidden='true']") as HTMLElement;
    expect(tile).toHaveClass("bg-gray-100");
    expect(tile.className).not.toMatch(/bg-(blue|green|violet|amber)-/);
  });
});