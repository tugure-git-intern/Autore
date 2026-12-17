import { describe, expect, it } from "vitest";
import { pesanGalat } from "./pesan-galat";

describe("pesanGalat", () => {
  it("mengutamakan kalimat dari server", async () => {
    const res = new Response(JSON.stringify({ error: "Terlalu banyak permintaan." }), {
      status: 429,
    });

    expect(await pesanGalat(res)).toBe("Terlalu banyak permintaan.");
  });

  it("tanpa kalimat server yang tersisa cuma kode HTTP", async () => {
    expect(await pesanGalat(new Response("", { status: 502 }))).toBe("HTTP 502");
    expect(await pesanGalat(new Response(JSON.stringify({ error: "   " }), { status: 502 }))).toBe(
      "HTTP 502",
    );
  });

  it("cadangan pemanggil dipakai kalau badan bukan JSON", async () => {
    const res = new Response("<html>bukan json</html>", { status: 500 });

    expect(await pesanGalat(res, "Gagal memuat konsol: HTTP 500")).toBe(
      "Gagal memuat konsol: HTTP 500",
    );
  });
});
