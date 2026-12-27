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

  it("menampilkan Jenkins, Nexus, dan SonarQube dengan label aktif/mati", () => {
    status.state = {
      data: { infra: { jenkins: "active", nexus: "inactive", sonarqube: "active" } },
      stale: false,
    };
    render(<StatusInfra />);

    expect(screen.getByText("Jenkins")).toBeVisible();
    expect(screen.getByText("Nexus")).toBeVisible();
    expect(screen.getByText("SonarQube")).toBeVisible();
    expect(screen.getAllByText("Aktif")).toHaveLength(2);
    expect(screen.getByText("Mati")).toBeVisible();
  });

  it("status unknown tidak ditampilkan sebagai mati", () => {
    status.state = {
      data: { infra: { jenkins: "unknown", nexus: "active" } },
      stale: false,
    };
    render(<StatusInfra />);

    // jenkins=unknown, nexus=active, sonarqube tidak dikirim -> dua "Tidak diketahui".
    expect(screen.getAllByText("Tidak diketahui")).toHaveLength(2);
    expect(screen.queryByText("Mati")).toBeNull();
  });

  it("sebelum data ada semua layanan tampil tidak diketahui", () => {
    render(<StatusInfra />);

    expect(screen.getAllByText("Tidak diketahui")).toHaveLength(3);
  });
});
