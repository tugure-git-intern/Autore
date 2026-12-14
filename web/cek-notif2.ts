import { encode } from "@auth/core/jwt";
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const SKRIP = `
(() => {
  const teks = (el) => el ? (el.textContent || "").trim().replace(/\\s+/g, " ") : "";
  const lencana = document.querySelector('[data-testid="lencana-notifikasi"]');
  const sidebar = document.querySelector("#sidebar-utama");
  const menuNotif = [...(sidebar ? sidebar.querySelectorAll("a") : [])]
    .find((a) => (a.getAttribute("href") || "") === "/notifikasi");
  return {
    adaLoncengTopbar: document.querySelectorAll('[data-testid="lonceng-badge"]').length,
    adaLencanaSidebar: !!lencana,
    angkaLencana: teks(lencana),
    labelLencana: lencana ? lencana.getAttribute("aria-label") : "",
    menuNotifTeks: teks(menuNotif),
    menuNotifHref: menuNotif ? menuNotif.getAttribute("href") : "",
  };
})()
`;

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
  const namaCookie = "authjs.session-token";
  const token = await encode({
    token: { login: "maliffadlan", name: "maliffadlan", email: "m@users.noreply.github.com", sub: "m" },
    secret: env.NEXTAUTH_SECRET,
    salt: namaCookie,
  });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addCookies([{ name: namaCookie, value: token, domain: "127.0.0.1", path: "/" }]);
  const page = await ctx.newPage();

  await page.goto("http://127.0.0.1:9120/notifikasi", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  console.log("HALAMAN NOTIF:", JSON.stringify(await page.evaluate(SKRIP)));

  await page.goto("http://127.0.0.1:9120/kerja", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  console.log("HALAMAN LAIN:", JSON.stringify(await page.evaluate(SKRIP)));

  await page.locator("#sidebar-utama").screenshot({ path: "/tmp/k-sidebar.png" });
  await page.locator("header").first().screenshot({ path: "/tmp/k-topbar.png" });

  await browser.close();
}

main();
