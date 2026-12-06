/**
 * Route baca `/api/*` sekarang dijaga `requireSession` (Tahap 4). Sesi berakhir
 * di tengah pemakaian (cookie berumur 8 jam) membuat fetch berikutnya menjawab
 * 401. Kalau dibiarkan, UI hanya menampilkan "gagal memuat" sambil terus
 * polling, jadi user tidak tahu harus login ulang.
 *
 * Pindahkan ke halaman login sekali, lalu biarkan pemanggil tetap melempar
 * error: komponen yang sedang memuat tidak boleh menganggap data ini ada.
 *
 * Dua penjaga wajib ada di sini, bukan hanya di pemanggil:
 * - Halaman publik (`/login`, `/403`) tidak boleh dialihkan. Dulu `/login`
 *   memuat ulang dirinya sendiri tanpa henti karena fetch di sana menjawab 401
 *   lalu `assign("/login")` dijalankan lagi, dan begitu seterusnya.
 * - Pengalihan hanya sekali per muat halaman. Beberapa fetch 401 yang selesai
 *   hampir bersamaan tidak boleh memicu beberapa `assign`.
 */
const TANPA_SESI = new Set(["/login", "/403"]);

let sudahDialihkan = false;

/** Hanya untuk tes: kembalikan penjaga ke keadaan awal. */
export function _resetPenjagaSesi() {
  sudahDialihkan = false;
}

export function sesiBerakhir(response: { status: number }): boolean {
  if (response.status !== 401) return false;
  if (typeof window !== "undefined" && !sudahDialihkan) {
    const jalur = window.location?.pathname;
    if (!jalur || !TANPA_SESI.has(jalur)) {
      sudahDialihkan = true;
      window.location.assign("/login");
    }
  }
  return true;
}
