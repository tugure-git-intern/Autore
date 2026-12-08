import { isConsolePayload, type ConsoleResult } from "@autore/contracts";
import type { SpawnAction, SpawnResult } from "./actions";
import { catatAudit, type PencatatAudit } from "./audit";
import type { Identitas } from "./session";

/**
 * Sumber yang boleh diminta halaman. Bentuknya sama dengan yang diterima CLI:
 * nama app/unit harus `[A-Za-z0-9._-]`, jadi tidak ada jalan menuju perintah
 * bebas — API menolak sebelum proses apa pun dijalankan.
 */
const SUMBER = /^(?:(?:build|app|layanan):[A-Za-z0-9._-]{1,64}|sistem)$/;
const MAX_OUTPUT = 200_000;
const TIMEOUT = 25_000;
/** Cukup untuk membaca ekor log tanpa menarik seluruh build. */
export const BARIS_BAWAAN = 200;
export const BARIS_MAKS = 2_000;

/** Objek, bukan fungsi: halaman memanggil ambil, tes bisa menggantinya utuh. */
export type ConsoleLoader = {
  ambil: (
    sumber: string,
    mulai: number,
    baris: number,
    identitas?: Identitas,
  ) => Promise<ConsoleResult>;
};

const gagal = (
  status: 400 | 404 | 422 | 503 | 504,
  error: string,
): ConsoleResult => ({ ok: false, status, error });

/**
 * Konsol baca-saja: cangkang tipis di atas `autore console --json`. Keputusan
 * "sumber apa yang boleh dibaca" milik CLI; API hanya menjaga bentuknya dan
 * meneruskan. Tidak ada tombol aksi di sini, jadi tidak ada penjagaan `busy`.
 */
export function hatchConsole(deps: {
  workspace: string;
  spawn: SpawnAction;
  bin?: string;
  audit?: PencatatAudit;
}) {
  const bin = deps.bin ?? (process.env.AUTORE_BIN || "autore");
  const audit = deps.audit ?? catatAudit;

  async function ambil(
    sumber: string,
    mulai: number,
    baris: number,
    identitas?: Identitas,
  ): Promise<ConsoleResult> {
    if (!deps.workspace) {
      return gagal(503, "AUTORE_WORKSPACE belum diset di unit API");
    }
    const nama = (sumber ?? "").trim();
    if (!SUMBER.test(nama)) {
      return gagal(400, `sumber tidak sah: ${JSON.stringify(nama)}`);
    }
    const jumlah = Number.isSafeInteger(baris) && baris > 0 ? Math.min(baris, BARIS_MAKS) : BARIS_BAWAAN;
    const dari = Number.isSafeInteger(mulai) && mulai > 0 ? mulai : 0;
    const args = ["console", nama, "--json", "--lines", String(jumlah)];
    if (dari > 0) {
      args.push("--mulai", String(dari));
    }

    let res: SpawnResult;
    try {
      res = await deps.spawn(bin, args, {
        shell: false,
        timeout: TIMEOUT,
        cwd: deps.workspace,
        // Workspace dikirim eksplisit: unit API bisa jalan dengan cwd lain.
        env: { ...process.env, AUTORE_WORKSPACE: deps.workspace },
      });
    } catch (error) {
      const kode = (error as { code?: unknown }).code;
      return kode === "ETIMEDOUT"
        ? gagal(504, `autore console melewati batas waktu ${TIMEOUT / 1000} detik`)
        : gagal(503, `gagal menjalankan perintah autore: ${String(kode ?? error)}`);
    }

    // CLI hanya menulis stdout pada jalur sukses; pesannya diteruskan apa adanya
    // supaya admin melihat alasan sebenarnya (app tidak terdaftar, Jenkins mati).
    if (res.exitCode !== 0) {
      const pesan = (res.stderr.trim() || res.stdout.trim() || `exit ${res.exitCode}`).slice(
        0,
        MAX_OUTPUT,
      );
      // Exit 2 = clap menolak argumennya sendiri (`console.rs` tidak pernah
      // mengembalikan 2): biner terpasang lebih tua daripada rute ini, bukan
      // sumber yang tidak ada. Membedakannya membuat pesan 404 tidak menyesatkan.
      return res.exitCode === 2
        ? gagal(503, `biner autore tidak mengenal perintah console: ${pesan}`)
        : gagal(404, pesan);
    }

    let data: unknown;
    try {
      data = JSON.parse(res.stdout);
    } catch {
      return gagal(422, "keluaran autore console bukan JSON");
    }
    if (!isConsolePayload(data)) {
      return gagal(422, "keluaran autore console tidak sesuai kontrak /api/console");
    }

    // Satu baris audit per pembukaan konsol. Poll lanjutan (`mulai` > 0) tidak
    // dicatat: kalau tidak, satu halaman terbuka akan membanjiri jejak audit.
    if (dari === 0 && identitas) {
      await audit({
        login: identitas.login,
        email: identitas.email,
        action: "console",
        target: nama,
        exit: 0,
      });
    }
    return { ok: true, status: 200, data };
  }

  return { ambil };
}

export type Console = ReturnType<typeof hatchConsole>;
