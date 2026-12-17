/**
 * Sebab gagal dari server, dibaca di satu tempat. API menulis `{error}`; kalau
 * badannya bukan JSON (mis. halaman 403 dari Next.js), yang tersisa cuma kode
 * status. `cadangan` dipakai klien yang sudah punya kalimat sendiri
 * ("Gagal memuat konsol: …") supaya pemakainya tidak kehilangan konteks.
 */
export async function pesanGalat(res: Response, cadangan?: string): Promise<string> {
  try {
    const badan = (await res.json()) as { error?: unknown };
    if (typeof badan?.error === "string" && badan.error.trim() !== "") return badan.error;
  } catch {
    // Badan bukan JSON: turun ke cadangan.
  }
  return cadangan ?? `HTTP ${res.status}`;
}
