import { encode } from "@auth/core/jwt";
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const SKRIP = `
(() => {
  const teks = (el) => el ? (el.textContent || "").trim().replace(/\\s+/g, " ") : "";
  const k = (el) => { const r = el.getBoundingClientRect();
    return { y: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width) }; };

  const seksi = document.querySelector("section");
  const baris = [];
  const walk = (el, d) => {
    if (d > 4) return;
    baris.push({
      d, tag: el.tagName.toLowerCase(),
      teks: teks(el).slice(0, 45),
      ...k(el),
      font: getComputedStyle(el).fontSize,
    });
    for (const anak of el.children) walk(anak, d + 1);
  };
  walk(seksi, 0);

  return {
    totalTinggi: Math.round(document.body.scrollHeight),
    viewport: window.innerHeight,
    seksi,
    seksiKotak: k(seksi),
    baris,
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
    token: { login: "maliffadlan", name: "maliffadlan", email: "m@users.noreply.github.com", sub: "maliffadlan" },
    secret: env.NEXTAUTH_SECRET,
    salt: namaCookie,
  });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: namaCookie, value: token, domain: "127.0.0.1", path: "/" }]);
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:9120/kerja", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);

  const hasil = await page.evaluate(SKRIP);
  console.log("total tinggi:", hasil.totalTinggi, "viewport:", hasil.viewport);
  console.log("kotak seksi PR:", JSON.stringify(hasil.seksiKotak));
  console.log("---");
  for (const b of hasil.baris) {
    console.log(`${"  ".repeat(b.d)}${b.tag} y=${b.y} h=${b.h} ${b.font} | ${b.teks}`);
  }
  await browser.close();
}

main();
