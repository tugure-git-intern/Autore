import type { NextAuthConfig } from "next-auth";
import GitHub from "next-auth/providers/github";
import { allowlistSekarang } from "./lib/allowlist-live";
import { exposeLogin, signInAllowed, stampLogin } from "./lib/auth-callbacks";

/**
 * Konfigurasi Auth.js sisi server. Allowlist dibaca dari berkas tiap login,
 * supaya user baru aktif tanpa build ulang dashboard.
 */
export const authConfig = {
  providers: [GitHub],
  pages: { signIn: "/login", error: "/403" },
  callbacks: {
    signIn: ({ profile }) => signInAllowed({ profile }, allowlistSekarang()),
    jwt: ({ token, profile }) => stampLogin({ token, profile, daftar: allowlistSekarang() }),
    session: ({ session, token }) => exposeLogin({ session, token }),
    // Proteksi sebenarnya ada di middleware: di sini `true` supaya halaman
    // /login dan /403 tetap bisa dirender untuk user tanpa sesi.
    authorized: () => true,
  },
} satisfies NextAuthConfig;
