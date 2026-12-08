import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { RepositoryHealth } from "@/lib/contracts";
import { RepositoryHealthCard } from "./repository-health-card";

const health = (extra: Partial<RepositoryHealth> = {}): RepositoryHealth => ({
  score_percent: 21,
  total_repos: 10,
  gold: 0,
  silver: 0,
  bronze: 10,
  ...extra,
});

describe("RepositoryHealthCard", () => {
  it("menampilkan judul, skor besar, dan rincian kelas dalam bahasa Indonesia", () => {
    render(<RepositoryHealthCard health={health()} />);

    expect(screen.getByText("Kesehatan Repo")).toBeVisible();
    expect(screen.getByText("21%")).toBeVisible();
    expect(screen.getByText("10 repo · 10 bronze")).toBeVisible();
  });

  it("menyebut seluruh kelas yang berisi, dipisah titik tengah", () => {
    render(<RepositoryHealthCard health={health({ total_repos: 5, gold: 1, silver: 2, bronze: 2 })} />);

    expect(screen.getByText("5 repo · 1 gold · 2 silver · 2 bronze")).toBeVisible();
  });

  it("menaruh ikon kesehatan repo satu baris dengan judul", () => {
    const { container } = render(<RepositoryHealthCard health={health()} />);

    const healthIcon = container.querySelector("svg.lucide-shield-check");
    expect(healthIcon).not.toBeNull();
    expect(healthIcon).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Kesehatan Repo").closest("div")?.contains(healthIcon!)).toBe(true);
  });

  it("menampilkan nol persen tanpa NaN saat belum ada repo", () => {
    render(
      <RepositoryHealthCard
        health={health({ score_percent: 0, total_repos: 0, bronze: 0 })}
      />,
    );

    expect(screen.getByText("0%")).toBeVisible();
    expect(screen.getByText("0 repo")).toBeVisible();
  });
});
