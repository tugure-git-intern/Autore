import { encode } from "@auth/core/jwt";
// CJS: top-level await tidak didukung, jadi semuanya dibungkus main().
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

async function main() {
  const env = Object.fromEntries(
    readFileSync(".env", "utf8")
      .split("\n")
      .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
      }),
  );

  const secret = env.NEXTAUTH_SECRET;
  const namaCookie = "authjs.session-token";

  const token = await encode({
    token: {
      login: "maliffadlan",
      name: "maliffadlan",
      email: "maliffadlan@users.noreply.github.com",
      sub: "maliffadlan",
    },
    secret,
    salt: namaCookie,
  });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1400 } });
  await ctx.addCookies([
    { name: namaCookie, value: token, domain: "127.0.0.1", path: "/", httpOnly: true },
  ]);
  const page = await ctx.newPage();
  const galat: string[] = [];
  page.on("console", (m) => m.type() === "error" && galat.push(m.text()));

  await page.goto("http://127.0.0.1:9120/kerja", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);

  console.log("url akhir:", page.url());
  console.log("judul blok PR ada:", await page.getByText("Pull request terbuka").count());
  console.log("jumlah details:", await page.locator("details").count());
  console.log("json api:", await page.evaluate(async () => {
    const r = await fetch("/api/kerja");
    const j = await r.json();
    return { status: j?.data?.pull_request_status, pr: j?.data?.pull_requests?.length };
  }).catch((e) => String(e)));
  if (galat.length) console.log("galat konsol:", galat.slice(0, 3));

  // Tangkap hanya kartu PR supaya gambarnya kecil dan fokus
  const kartu = page.locator("section").first();
  await kartu.screenshot({ path: "/tmp/kerja-pr.png" });

  // Buka detail PR biar isinya kelihatan
  const detail = page.locator("details").first();
  if (await detail.count()) {
    await detail.locator("summary").click();
    await page.waitForTimeout(400);
    await kartu.screenshot({ path: "/tmp/kerja-pr-buka.png" });
  }
  await page.screenshot({ path: "/tmp/kerja-penuh.png", fullPage: true });
  await browser.close();
  console.log("selesai");

}

main();
