import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "./auth.config";
import { authSecret } from "./lib/auth-secret";
import { allowlistSekarang } from "./lib/allowlist-live";
import { isAllowed } from "./lib/allowlist";
import { roleDariAllowlist } from "./lib/roles";

const TANPA_SESI = new Set(["/login", "/403"]);

const { auth } = NextAuth({ ...authConfig, secret: authSecret(), trustHost: true });

/**
 * Dua pesan berbeda disengaja: tanpa sesi -> /login (bisa diperbaiki sendiri),
 * login sah tapi di luar whitelist -> /403 (harus minta admin). `/api/*`
 * sengaja tidak disaring di sini — boundary API dipegang Hono yang menjawab
 * 401 JSON, bukan redirect HTML yang membingungkan `fetch()`.
 */
export default auth((req) => {
  const { pathname } = req.nextUrl;
  if (TANPA_SESI.has(pathname) || pathname.startsWith("/api/auth")) return NextResponse.next();

  const login = (req.auth?.user as { login?: string } | undefined)?.login ?? "";
  if (!login) {
    const tujuan = new URL("/login", req.nextUrl.origin);
    if (pathname !== "/") tujuan.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(tujuan);
  }

  // Dibaca tiap request: user yang baru ditambahkan admin langsung berlaku.
  const daftar = allowlistSekarang();
  if (!isAllowed(login, daftar)) {
    return NextResponse.redirect(new URL("/403", req.nextUrl.origin));
  }

  // Halaman Pengaturan = pintu masuk wewenang, jadi admin saja. API tetap
  // menegakkannya; gerbang ini mencegah non-admin melihat kerangkanya.
  if (pathname.startsWith("/settings") && roleDariAllowlist(login, daftar) !== "admin") {
    return NextResponse.redirect(new URL("/403", req.nextUrl.origin));
  }

  return NextResponse.next();
});

export const config = {
  // Node runtime diperlukan agar middleware bisa membaca allowlist terbaru
  // dari disk setelah admin menambahkan/mencabut pengguna.
  runtime: "nodejs",
  // Berkas statis dari public/ harus lolos tanpa sesi: middleware ini mengalihkan
  // apa pun yang tidak dikecualikan ke /login, jadi logo sidebar dijawab 307 dan
  // tampil rusak di halaman login.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpe?g|svg|webp|ico)$).*)"],
};
