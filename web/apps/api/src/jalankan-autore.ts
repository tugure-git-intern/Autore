import { spawn as spawnProses } from "node:child_process";

/**
 * Batas waktu memicu job lewat CLI (`autore release trigger-promote/rollback`).
 * Perintah itu cuma beberapa request HTTP ke Jenkins, jadi 2 menit sudah longgar.
 * Tanpa batas, proses yang menggantung menahan request DAN kunci aplikasi sampai
 * API di-restart.
 */
export const BATAS_WAKTU_SPAWN_MS = 120_000;

/** Kode exit sintetis saat proses dibunuh karena batas waktu (mengikuti `timeout(1)`). */
export const KODE_TIMEOUT = 124;

export async function jalankanAutore(
  bin: string,
  args: string[],
  batasMs: number = BATAS_WAKTU_SPAWN_MS,
): Promise<{ code: number; stderr: string }> {
  return await new Promise((resolve) => {
    const anak = spawnProses(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    let selesai = false;
    const beres = (hasil: { code: number; stderr: string }) => {
      if (selesai) return;
      selesai = true;
      clearTimeout(pengatur);
      resolve(hasil);
    };
    const pengatur = setTimeout(() => {
      anak.kill("SIGKILL");
      beres({ code: KODE_TIMEOUT, stderr: `batas waktu ${batasMs / 1000} detik terlampaui` });
    }, batasMs);
    anak.stderr?.on("data", (potongan: Buffer) => {
      if (stderr.length < 4000) stderr += potongan.toString();
    });
    anak.on("error", (error) => beres({ code: 127, stderr: error.message }));
    anak.on("close", (code) => beres({ code: code ?? 1, stderr: stderr.trim() }));
  });
}
