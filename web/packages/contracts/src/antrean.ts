import { hasKeys, isCount, isString } from "./guards";

/**
 * Satu baris Antrean QA: rilis yang menunggu persetujuan. Halaman antrean
 * read-only — keputusan (setujui/tolak) tetap di halaman aplikasi, tempat bukti
 * staging dan log build-nya bisa dibuka. `dibuka_*` hanya petunjuk siapa yang
 * sudah menengok milik pemanggil sendiri (penanda dikunci per akun, jadi
 * menengok tidak memotong antrean orang lain), bukan tanda "sudah diperiksa":
 * menyetujui tetap boleh tanpa membukanya, dan yang mengunci tetap dua orang
 * berbeda.
 */
export type ItemAntrean = {
  /** Id rilis: `<app>:<commit>:<build>`. Kunci penanda "sudah dibuka". */
  id: string;
  app: string;
  versi: string | null;
  build: number | null;
  commit_sha: string;
  commit_subject: string | null;
  /** Pengaju rilis (penulis perubahan di pipeline). */
  dibuat_oleh: string;
  dibuat_pada: string;
  /** Saat rilis mulai menunggu persetujuan; dasar urutan antrean. */
  menunggu_sejak: string;
  /**
   * Login yang membuka antrean ini — hanya penanda milik pemanggil yang dikirim
   * server; null = kamu sendiri belum membukanya.
   */
  dibuka_oleh: string | null;
  dibuka_pada: string | null;
};

export type AntreanPayload = {
  /** Waktu payload disusun. */
  dibuat_pada: string;
  /** Terlama menunggu di atas. */
  items: ItemAntrean[];
};

const kosongAtauNull = (value: unknown): value is string | null =>
  value === null || (isString(value) && value !== "");

const terisi = (value: unknown): boolean => isString(value) && value !== "";

export function isItemAntrean(value: unknown): value is ItemAntrean {
  if (
    !hasKeys(value, [
      "id",
      "app",
      "versi",
      "build",
      "commit_sha",
      "commit_subject",
      "dibuat_oleh",
      "dibuat_pada",
      "menunggu_sejak",
      "dibuka_oleh",
      "dibuka_pada",
    ])
  ) {
    return false;
  }
  // Penanda harus sepasang: nama tanpa waktu (atau sebaliknya) tidak bisa
  // ditampilkan dan menandakan penulisan yang terpotong.
  const tandaLengkap =
    (value.dibuka_oleh === null && value.dibuka_pada === null) ||
    (terisi(value.dibuka_oleh) && terisi(value.dibuka_pada));
  return (
    terisi(value.id) &&
    terisi(value.app) &&
    kosongAtauNull(value.versi) &&
    kosongAtauNull(value.commit_subject) &&
    (value.build === null || isCount(value.build)) &&
    /^[0-9a-f]{40}$/.test(isString(value.commit_sha) ? value.commit_sha : "") &&
    terisi(value.dibuat_oleh) &&
    terisi(value.dibuat_pada) &&
    terisi(value.menunggu_sejak) &&
    tandaLengkap
  );
}

export function isAntreanPayload(value: unknown): value is AntreanPayload {
  return (
    hasKeys(value, ["dibuat_pada", "items"]) &&
    terisi(value.dibuat_pada) &&
    Array.isArray(value.items) &&
    value.items.every(isItemAntrean)
  );
}

export function validateAntreanPayload(raw: unknown): AntreanPayload {
  if (!isAntreanPayload(raw)) throw new Error("invalid Autore antrean payload");
  return raw;
}
