import { encode } from "@auth/core/jwt";
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const SKRIP = `
(() => {
  return [...document.querySelectorAll("details")].map((d) => ({
    open: d.open,
    adaAtributOpen: d.hasAttribute("open"),
    display: getComputedStyle(d).display,
    tinggi: Math.round(d.getBoundingClientRect().height),
    anak: [...d.children].map((c) => ({
      tag: c.tagName.toLowerCase(),
      display: getComputedStyle(c).display,
      h: Math.round(c.getBoundingClientRect().height),
    })),
  }));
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
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: namaCookie, value: token, domain: "127.0.0.1", path: "/" }]);
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:9120/kerja", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  console.log(JSON.stringify(await page.evaluate(SKRIP), null, 1));
  await browser.close();
}

main();
