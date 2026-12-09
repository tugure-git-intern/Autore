import { expect, test } from "@playwright/test";

/**
 * Tombol Customize beranda: sembunyikan satu blok, muat ulang (pilihan harus
 * bertahan karena dibaca dari localStorage), lalu kembalikan.
 *
 * Sesi e2e dipasang `use.storageState` di playwright.config.ts.
 */
test.describe("customize tampilan beranda", () => {
  test("menyembunyikan blok, bertahan sesudah muat ulang, lalu dikembalikan", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Tren 7 Hari")).toBeVisible();

    await page.getByRole("button", { name: "Atur tampilan" }).click();
    await page.getByRole("button", { name: "Sembunyikan Tren & Distribusi" }).click();
    await expect(page.getByText("Tren 7 Hari")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("autore:beranda-blok"))).toBe('["grafik"]');

    await page.reload();
    await expect(page.getByText("Riwayat Build")).toBeVisible();
    await expect(page.getByText("Tren 7 Hari")).toHaveCount(0);

    await page.getByRole("button", { name: "Atur tampilan" }).click();
    await page.getByRole("button", { name: "Tampilkan semua" }).click();
    await expect(page.getByText("Tren 7 Hari")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("autore:beranda-blok"))).toBeNull();

    await page.getByRole("button", { name: "Selesai" }).click();
    await expect(page.getByRole("button", { name: "Atur tampilan" })).toBeVisible();
  });
});
