import { encode } from "@auth/core/jwt";
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const SKRIP = `
(() => {
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) }; };
  const teks = (el) => el ? (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 70) : "";
  return {
    tinggiHalaman: Math.round(document.documentElement.scrollHeight),
    seksi: [...document.querySelectorAll("section, article")].map((el) => ({
      judul: teks(el.querySelector("h2") || el.querySelector("header")),
      kotak: rect(el),
      tabel: el.querySelectorAll("table").length,
      pr: el.querySelectorAll("details").length,
    })),
    judul: [...document.querySelectorAll("h1, h2")].map((el) => ({
      tag: el.tagName.toLowerCase(), teks: teks(el),
      px: getComputedStyle(el).fontSize, berat: getComputedStyle(el).fontWeight,
      marginBawah: getComputedStyle(el).marginBottom,
    })),
    jumlahTabel: document.querySelectorAll("table").length,
    jumlahDetails: document.querySelectorAll("details").length,
    detailsTerbuka: [...document.querySelectorAll("details")].filter((d) => d.open).length,
    padKartu: getComputedStyle(document.querySelector("section")).padding,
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
    token: {
      login: "maliffadlan",
      name: "maliffadlan",
      email: "maliffadlan@users.noreply.github.com",
      sub: "maliffadlan",
    },
    secret: env.NEXTAUTH_SECRET,
    salt: namaCookie,
  });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1200 } });
  await ctx.addCookies([
    { name: namaCookie, value: token, domain: "127.0.0.1", path: "/", httpOnly: true },
  ]);
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:9120/kerja", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);

  console.log(JSON.stringify(await page.evaluate(SKRIP), null, 1));

  const kartu = page.locator("section").first();
  await kartu.screenshot({ path: "/tmp/k-pr-tutup.png" });
  await page.locator("details").first().locator("summary").click();
  await page.waitForTimeout(300);
  await kartu.screenshot({ path: "/tmp/k-pr.png" });

  await browser.close();
}

main();
