// Tema diputuskan sebelum React hidup, lewat skrip inline di <head>. Nilai
// "dark" = gelap, "light" = terang, dan sisanya — "system" maupun cookie
// kosong/asing — mengikuti preferensi sistem. Tanpa cabang "system" ini,
// pengguna mode gelap melihat halaman terang sekejap lalu berkedip gelap,
// karena next-themes baru menyusul setelah hidrasi.
export function kelasGelap(t: string | null, mediaGelap: boolean): boolean {
  if (t === "dark") return true;
  if (t === "light") return false;
  return mediaGelap;
}

// Skrip disusun dari `kelasGelap` supaya keputusannya satu sumber: kalau
// aturannya berubah, skrip inline ikut berubah dan tidak bisa menyimpang.
export function headTemaScript(): string {
  return `(function () {
  try {
    var kelasGelap = ${kelasGelap.toString()};
    var m = document.cookie.match(/autore-theme=([^;]+)/);
    var t = m ? decodeURIComponent(m[1]) : localStorage.getItem("autore-theme");
    var d = kelasGelap(t, window.matchMedia("(prefers-color-scheme: dark)").matches);
    var cl = document.documentElement.classList;
    if (d) {
      if (!cl.contains("dark")) cl.add("dark");
    } else {
      if (cl.contains("dark")) cl.remove("dark");
    }
    if (t) document.cookie = "autore-theme=" + encodeURIComponent(t) + "; path=/; max-age=31536000; SameSite=Lax";
  } catch (e) {}
})();`;
}
