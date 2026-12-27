/**
 * Tujuan setelah login diambil dari `?callbackUrl=` yang dipasang middleware
 * saat mengalihkan halaman yang butuh sesi (lihat `middleware.ts`).
 *
 * Hanya path relatif yang diterima. Nilai yang bisa dibaca peramban sebagai
 * alamat lain (`https://…`, `//evil.com`, `/\evil.com`) ditolak dan diganti
 * beranda — tanpa ini parameter itu jadi open-redirect: korban login sungguhan
 * di Autore lalu dilempar ke situs tiruan yang memanen kredensial.
 */
export function tujuanSetelahLogin(callbackUrl: string | null | undefined): string {
  if (typeof callbackUrl !== "string" || !callbackUrl.startsWith("/")) return "/";
  // "//" dan "/\" sama-sama scheme-relative bagi peramban: domain lain.
  if (callbackUrl.startsWith("//") || callbackUrl.startsWith("/\\")) return "/";
  return callbackUrl;
}
