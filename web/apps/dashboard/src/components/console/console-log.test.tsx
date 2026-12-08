import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ConsoleLog } from "./console-log";

describe("ConsoleLog", () => {
  it("menampilkan baris terakhir paling atas", () => {
    render(
      <ConsoleLog
        baris={[
          { teks: "baris-lama", tingkat: "info" },
          { teks: "baris-baru", tingkat: "sukses" },
        ]}
        kosong="Belum ada keluaran"
      />,
    );

    const isi = screen.getByTestId("konsol-keluaran").textContent ?? "";
    expect(isi.indexOf("baris-baru")).toBeGreaterThanOrEqual(0);
    expect(isi.indexOf("baris-baru")).toBeLessThan(isi.indexOf("baris-lama"));
  });

  it("menampilkan pesan kosong tanpa membalik apa pun", () => {
    render(<ConsoleLog baris={[]} kosong="Belum ada keluaran" />);

    expect(screen.getByTestId("konsol-keluaran").textContent).toBe("Belum ada keluaran");
  });
});
