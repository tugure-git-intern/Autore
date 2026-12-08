import { hasKeys, isCount } from "./guards";

/** Tingkat baris dihitung CLI; halaman memakainya untuk warna, bukan menebak ulang. */
export type ConsoleTingkat = "info" | "sukses" | "peringatan" | "galat";

export type ConsoleBaris = { teks: string; tingkat: ConsoleTingkat };

/** Mirrors `autore console --json`. Rahasia sudah disamarkan dan ANSI dibuang CLI. */
export type ConsolePayload = {
  sumber: string;
  /** Nomor build Jenkins; hanya ada untuk sumber `build:<app>`. */
  build?: number;
  baris: ConsoleBaris[];
  /** Offset untuk permintaan berikutnya. 0 = sumber tanpa offset (ekor terbaru). */
  mulaiBerikutnya: number;
  /** `true` = masih ada tambahan, halaman melanjutkan polling. */
  lanjut: boolean;
};

export type ConsoleResult =
  | { ok: true; status: 200; data: ConsolePayload }
  | { ok: false; status: 400 | 404 | 422 | 503 | 504; error: string };

const TINGKAT: readonly string[] = ["info", "sukses", "peringatan", "galat"];

export function isConsoleBaris(value: unknown): value is ConsoleBaris {
  return (
    hasKeys(value, ["teks", "tingkat"]) &&
    typeof value.teks === "string" &&
    typeof value.tingkat === "string" &&
    TINGKAT.includes(value.tingkat)
  );
}

/** Fail-closed: `baris` tidak boleh memuat tingkat asing atau field di luar kontrak. */
export function isConsolePayload(value: unknown): value is ConsolePayload {
  if (!hasKeys(value, ["sumber", "baris", "mulaiBerikutnya", "lanjut"], ["build"])) return false;
  return (
    typeof value.sumber === "string" &&
    typeof value.lanjut === "boolean" &&
    isCount(value.mulaiBerikutnya) &&
    (value.build === undefined || isCount(value.build)) &&
    Array.isArray(value.baris) &&
    value.baris.every(isConsoleBaris)
  );
}

export function validateConsolePayload(raw: unknown): ConsolePayload {
  if (!isConsolePayload(raw)) throw new Error("invalid console payload");
  return raw;
}
