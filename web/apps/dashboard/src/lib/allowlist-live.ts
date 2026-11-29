import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Role } from "@autore/contracts";
import { allowlistMap } from "./allowlist";

/**
 * Allowlist untuk login + middleware, dibaca dari BERKAS pada tiap panggilan.
 *
 * Sengaja tidak meng-`import` `allowed-users.json`: import JSON ditanam ke
 * bundle saat `next build`, jadi user yang baru ditambahkan lewat Pengaturan
 * tetap ditolak sampai dashboard di-build ulang. Middleware kini berjalan di
 * runtime Node (`config.runtime = "nodejs"`), jadi `fs` tersedia dan tambah/cabut
 * user berlaku pada request berikutnya.
 */
const NAMA = "allowed-users.json";

function cariBerkas(): string {
  const eksplisit = process.env.AUTORE_ALLOWLIST_FILE;
  if (eksplisit) return eksplisit;
  // `next start` dijalankan lewat npm workspace, jadi cwd bisa berada di
  // apps/dashboard; naik sampai berkasnya ketemu (root monorepo web/).
  let dir = process.cwd();
  for (let i = 0; i < 5; i += 1) {
    const calon = join(dir, NAMA);
    if (existsSync(calon)) return calon;
    dir = dirname(dir);
  }
  return resolve(process.cwd(), NAMA);
}

/** Berkas hilang/JSON rusak = peta kosong (fail closed), bukan semua boleh. */
export function allowlistSekarang(): Map<string, Role> {
  let isi: unknown;
  try {
    isi = JSON.parse(readFileSync(cariBerkas(), "utf8"));
  } catch {
    isi = null;
  }
  return allowlistMap(isi, process.env.AUTORE_ALLOWED_USERS);
}
