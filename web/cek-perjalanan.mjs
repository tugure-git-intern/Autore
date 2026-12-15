import { encode } from "next-auth/jwt";

const rahasia = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
if (!rahasia) throw new Error("AUTH_SECRET kosong");
const token = await encode({
  token: { name: "ryusicode", email: "ryusicode@tugu-re.com", sub: "ryusicode", login: "ryusicode", role: "dev" },
  secret: rahasia,
  salt: "authjs.session-token",
});
const id = process.argv[2];
const app = process.argv[3] ?? "cek-cek";
const url = `http://127.0.0.1:9121/api/releases/${encodeURIComponent(id)}/bukti?app=${app}`;
const res = await fetch(url, { headers: { cookie: `authjs.session-token=${token}` } });
const teks = await res.text();
console.log("status:", res.status);
let data;
try {
  data = JSON.parse(teks);
} catch {
  console.log(teks.slice(0, 300));
  process.exit(1);
}
const bukti = data.data ?? data;
const p = bukti.perjalanan ?? null;
console.log("rilis:", bukti.release_id, "| stale:", data.stale);
console.log("versi:", JSON.stringify(p?.versi), "commit:", (p?.commit ?? "").slice(0, 7));
console.log("langkah_total:", p?.langkah_total, "ditampilkan:", p?.langkah?.length);
for (const l of p?.langkah ?? []) {
  console.log(` ${l.ts} ${l.lingkungan.padEnd(10)} ${l.kind.padEnd(13)} ${l.outcome.padEnd(18)} build=${l.build_number} pelaku=${JSON.stringify(l.pelaku)}`);
}