import { expect, test } from "@playwright/test";

/**
 * Bukti lawan sistem nyata: /kerja menarik riwayat build asli dari Jenkins lewat
 * ledger Autore. Yang diperiksa bukan angka pasti (build terus bertambah), tapi
 * bahwa halaman benar-benar menampilkan penulis commit nyata beserta kerjanya.
 */
test.use({ viewport: { width: 1400, height: 1100 } });

test("rekap kerja menampilkan penulis dan kerja tiap build", async ({ page }) => {
  await page.goto("/kerja");

  await expect(page.getByRole("heading", { name: "Rekap Kerja" })).toBeVisible();

  // Minimal satu penulis commit nyata muncul sebagai kartu.
  const kartu = page.locator("article");
  await expect(kartu.first()).toBeVisible({ timeout: 20_000 });
  expect(await kartu.count()).toBeGreaterThanOrEqual(1);

  // Ringkasan menyebut jumlah build dan developer.
  await expect(page.getByText(/build · \d+ developer/)).toBeVisible();

  // Minimal satu baris membawa build nyata yang bisa diklik.
  await expect(page.getByRole("link", { name: /#\d+/ }).first()).toBeVisible();

  await page.screenshot({ path: "/home/tugure/kerja-live.png", fullPage: false });
});
