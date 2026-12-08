import { validateConsolePayload, type ConsolePayload } from "@autore/contracts";

/**
 * Daftar unit tetap yang boleh dibaca halaman. Cermin `UNIT_SAH` di
 * `cli/src/console.rs`: menambah unit di sana harus ikut ditambah di sini,
 * karena CLI-lah yang memutuskan unit mana yang sah.
 */
export const UNIT_KONSOL = [
  "autore-web-api",
  "autore-web-dashboard",
  "autore-jenkins",
  "autore-nexus",
  "autore-sonarqube",
] as const;

/**
 * Autore tidak menyimpan stream: CLI menarik ekor/offset lalu keluar, jadi
 * kesan "langsung" datang dari halaman yang menanyakannya berkala.
 */
export const JEDA_KONSOL_MS = 2_000;
/**
 * Jumlah baris tiap permintaan. Sumber proses mengirim ekor terbaru (halaman
 * mengganti isinya), sumber build mengirim tambahan sejak offset (halaman
 * menambahnya), jadi angka ini menentukan seberapa jauh ke belakang awal.
 */
export const BARIS_KONSOL = 200;

/** Status HTTP dibawa utuh: 403 beda artinya dari 500, dan pesannya dari server. */
export class GalatKonsol extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GalatKonsol";
  }
}

export async function fetchConsole(
  sumber: string,
  mulai: number,
  signal?: AbortSignal,
): Promise<ConsolePayload> {
  const url = `/api/console?sumber=${encodeURIComponent(sumber)}&mulai=${mulai}&baris=${BARIS_KONSOL}`;
  const res = await fetch(url, {
    method: "GET",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });

  if (!res.ok) {
    throw new GalatKonsol(await pesanGalat(res), res.status);
  }
  return validateConsolePayload(await res.json());
}

/** Server menjawab `{error}`; kalau tidak terbaca, statusnya jangan ditelan diam-diam. */
async function pesanGalat(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { error?: unknown };
    if (typeof json?.error === "string" && json.error.trim()) return json.error;
  } catch {
    // Body bukan JSON: pakai pesan cadangan di bawah.
  }
  return `Gagal memuat konsol: HTTP ${res.status}`;
}

/** Sama seperti `sumber.startsWith("build:")` di halaman; satu tempat saja. */
export const menambah = (sumber: string): boolean => sumber.startsWith("build:");
