import { randomUUID } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";

/**
 * Penulisan berkas state yang aman untuk penulis bersamaan dalam satu proses API.
 *
 * Dua hal yang dulu rusak saat dua permintaan menulis berkas yang sama:
 * - nama berkas sementara dipakai bersama (`Date.now()`/`process.pid`), jadi
 *   penulis kedua me-rename berkas yang sudah dipindahkan penulis pertama dan
 *   dapat ENOENT (HTTP 500) — di sini namanya unik per penulisan;
 * - read-modify-write tanpa antrean kehilangan perubahan penulis lain (satu
 *   login/entri hilang diam-diam) — di sini `denganKunci` mengantrekan kerja
 *   untuk jalur yang sama.
 */
const antrean = new Map<string, Promise<void>>();

export function denganKunci<T>(jalur: string, kerja: () => Promise<T>): Promise<T> {
  const sebelumnya = antrean.get(jalur) ?? Promise.resolve();
  const hasil = sebelumnya.then(kerja, kerja);
  const rantai = hasil.then(
    () => undefined,
    () => undefined,
  );
  antrean.set(jalur, rantai);
  void rantai.then(() => {
    if (antrean.get(jalur) === rantai) antrean.delete(jalur);
  });
  return hasil;
}

/** Tulis isi ke berkas sementara unik di folder yang sama, fsync, lalu rename. */
export async function tulisAtomik(jalur: string, isi: string, mode = 0o644): Promise<void> {
  const sementara = `${jalur}.tmp-${process.pid}-${randomUUID()}`;
  const berkas = await open(sementara, "w", mode);
  try {
    await berkas.writeFile(isi, "utf8");
    await berkas.sync();
  } finally {
    await berkas.close();
  }
  try {
    await rename(sementara, jalur);
  } catch (error) {
    await rm(sementara, { force: true });
    throw error;
  }
}
