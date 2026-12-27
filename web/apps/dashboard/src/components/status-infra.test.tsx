import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const status = vi.hoisted(() => ({
  state: null as null | { data: { infra: Record<string, string> }; stale: boolean },
}));

vi.mock("@/components/app-shell", () => ({
  useStatus: () => ({ state: status.state, loading: false, failed: false }),
}));

import { StatusInfra } from "./status-infra";

describe("StatusInfra", () => {
  afterEach(() => {
    cleanup();
    status.state = null;
  });

  it("menampilkan Jenkins, Nexus, SonarQube, dan Agent dengan label aktif/mati", () => {
    status.state = {
      data: {
        infra: { jenkins: "active", nexus: "inactive", sonarqube: "active", agent: "active" },
      },
      stale: false,
    };
    render(<StatusInfra />);

    expect(screen.getByText("Jenkins")).toBeVisible();
    expect(screen.getByText("Nexus")).toBeVisible();
    expect(screen.getByText("SonarQube")).toBeVisible();
    expect(screen.getByText("Jenkins Agent")).toBeVisible();
    expect(screen.getAllByText("Aktif")).toHaveLength(3);
    expect(screen.getByText("Mati")).toBeVisible();
  });

  it("agen Jenkins yang mati tampil merah walau controller hidup", () => {
    // Controller `numExecutors=0`: build hanya jalan di agen, jadi agen mati
    // harus terlihat, bukan tertutup oleh badge Jenkins yang hijau.
    status.state = {
      data: {
        infra: { jenkins: "active", nexus: "active", sonarqube: "active", agent: "inactive" },
      },
      stale: false,
    };
    render(<StatusInfra />);

    expect(screen.getAllByText("Aktif")).toHaveLength(3);
    expect(screen.getByText("Mati")).toBeVisible();
  });

  it("status unknown tidak ditampilkan sebagai mati", () => {
    status.state = {
      data: { infra: { jenkins: "unknown", nexus: "active" } },
      stale: false,
    };
    render(<StatusInfra />);

    // jenkins=unknown, nexus=active, sonarqube+agent tidak dikirim -> tiga "Tidak diketahui".
    expect(screen.getAllByText("Tidak diketahui")).toHaveLength(3);
    expect(screen.queryByText("Mati")).toBeNull();
  });

  it("sebelum data ada semua layanan tampil tidak diketahui", () => {
    render(<StatusInfra />);

    expect(screen.getAllByText("Tidak diketahui")).toHaveLength(4);
  });
});
