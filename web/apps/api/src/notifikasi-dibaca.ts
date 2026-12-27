import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { denganKunci, tulisAtomik } from "./tulis-berkas";
import { jalurWorkspace } from "./workspace";

/**
 * Kapan tiap akun terakhir membuka halaman Notifikasi.
 *
 * Disimpan di sisi API, bukan di peramban, supaya statusnya ikut AKUN: dibaca di
 * laptop, di perangkat lain pun sudah terbaca. Isinya cuma waktu — feed
 * notifikasi itu turunan dari ledger/Jenkins/audit, jadi berkas ini tidak pernah
 * jadi sumber kebenaran apa pun dan aman dihapus kapan saja.
 */
export type PenandaDibaca = Record<string, string>;

const NAMA_BERKAS = "notifikasi-dibaca.json";

export function jalurPenandaDibaca(workspace: string = jalurWorkspace()): string {
  return join(workspace, NAMA_BERKAS);
}

/**
 * Berkas penanda tidak pernah jadi alasan feed gagal tampil: belum ada atau
 * rusak berarti "belum pernah dibaca". Entri yang tidak berbentuk benar
 * dilewati satu per satu, bukan membuang berkasnya.
 */
export async function bacaPenandaDibaca(
  jalur: string = jalurPenandaDibaca(),
): Promise<PenandaDibaca> {
  let mentah: unknown;
  try {
    mentah = JSON.parse(await readFile(jalur, "utf8")) as unknown;
  } catch {
    return {};
  }
  if (typeof mentah !== "object" || mentah === null || Array.isArray(mentah)) return {};
  const hasil: PenandaDibaca = {};
  for (const [login, pada] of Object.entries(mentah as Record<string, unknown>)) {
    if (login.trim() !== "" && typeof pada === "string" && pada !== "") hasil[login] = pada;
  }
  return hasil;
}

/**
 * Mencatat waktu buka satu akun. Waktu tidak boleh mundur: peramban yang jamnya
 * telat tidak boleh membuka kembali notifikasi yang sudah dibaca akun itu.
 *
 * Menulis seluruh peta lalu menukarnya (rename) supaya pembaca tidak pernah
 * melihat berkas setengah jadi; penulisan untuk berkas ini diantrekan, jadi dua
 * perangkat yang membuka bersamaan tidak saling menghapus cap waktu.
 */
export async function tandaiDibaca(
  login: string,
  pada: string,
  jalur: string = jalurPenandaDibaca(),
): Promise<{ terakhir_dibaca: string }> {
  if (login.trim() === "") return { terakhir_dibaca: "" };
  return denganKunci(jalur, async () => {
    const penanda = await bacaPenandaDibaca(jalur);
    const lama = penanda[login] ?? "";
    if (pada <= lama) return { terakhir_dibaca: lama };
    penanda[login] = pada;
    await mkdir(dirname(jalur), { recursive: true });
    await tulisAtomik(jalur, `${JSON.stringify(penanda, null, 2)}\n`);
    return { terakhir_dibaca: pada };
  });
}
