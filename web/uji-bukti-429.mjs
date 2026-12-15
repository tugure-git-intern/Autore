// Bukti bug: 12 permintaan berturut ke endpoint READ /api/releases/:id/bukti.
import { encode } from "next-auth/jwt";
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    }),
);

const cookie = await encode({
  token: { sub: "1", login: "ryusicode", role: "dev" },
  secret: env.AUTH_SECRET || env.NEXTAUTH_SECRET,
  salt: "authjs.session-token",
  maxAge: 600,
});

const jalur = "/api/releases/cek-cek:829d4e01fbd60268c45edccdb77a5ba5e40cb0f2:50/bukti?app=cek-cek";
const status = [];
for (let i = 0; i < 12; i += 1) {
  const r = await fetch(`http://127.0.0.1:9121${jalur}`, { headers: { cookie: `authjs.session-token=${cookie}` } });
  status.push(r.status);
}
console.log("status 12 permintaan bukti:", status.join(" "));
console.log("429 muncul di permintaan ke-", status.indexOf(429) + 1 || "-");
