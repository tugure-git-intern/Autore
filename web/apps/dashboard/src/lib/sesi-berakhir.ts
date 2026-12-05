/**
 * Route baca `/api/*` sekarang dijaga `requireSession` (Tahap 4). Sesi berakhir
 * di tengah pemakaian (cookie berumur 8 jam) membuat fetch berikutnya menjawab
 * 401. Kalau dibiarkan, UI hanya menampilkan "gagal memuat" sambil terus
 * polling, jadi user tidak tahu harus login ulang.
 *
 * Pindahkan ke halaman login sekali, lalu biarkan pemanggil tetap melempar
 * error: komponen yang sedang memuat tidak boleh menganggap data ini ada.
 */
export function sesiBerakhir(response: { status: number }): boolean {
  if (response.status !== 401) return false;
  if (typeof window !== "undefined") {
    window.location.assign("/login");
  }
  return true;
}
