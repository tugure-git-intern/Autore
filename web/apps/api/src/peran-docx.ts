import { waktuWib, type DokumenPeran } from "@autore/contracts";

import { buatDocx, type BlokDocx } from "./docx";

const YA = "ya";
const TIDAK = "tidak";
const KOSONG = "—";

/**
 * Dokumen Word dari dokumen peran. Sumber isinya sama dengan halaman `/peran`
 * (satu `DokumenPeran`), jadi Word dan cetak browser tidak bisa berbeda isi.
 */
export function buatDocxPeran(dokumen: DokumenPeran): Uint8Array<ArrayBuffer> {
  const blok: BlokDocx[] = [
    {
      jenis: "paragraf",
      teks: `Dicetak oleh ${dokumen.dicetak_oleh} pada ${waktuWib(dokumen.cetak_pada)} WIB. Sumber: allowlist yang sedang berlaku dan catatan audit ${dokumen.jendela_hari} hari terakhir (${dokumen.baris_dibaca} baris dibaca).`,
    },
    {
      jenis: "subjudul",
      teks: `Akun & peran — ${dokumen.ringkasan.total} akun (${dokumen.ringkasan.admin} admin, ${dokumen.ringkasan.qa} qa, ${dokumen.ringkasan.dev} dev)`,
    },
    {
      jenis: "tabel",
      header: ["Akun", "Peran", "Dapat approve", "Dapat promote", "Kuasa ganda"],
      baris: dokumen.akun.map((akun) => [
        akun.login,
        akun.peran,
        akun.dapat_approve ? YA : TIDAK,
        akun.dapat_promote ? YA : TIDAK,
        akun.kuasa_ganda ? YA : TIDAK,
      ]),
    },
    { jenis: "subjudul", teks: `Rekap keputusan (${dokumen.jendela_hari} hari)` },
    {
      jenis: "tabel",
      header: ["Aksi", "Jumlah"],
      baris: dokumen.rekap_keputusan.map((item) => [item.aksi, String(item.jumlah)]),
    },
    { jenis: "subjudul", teks: `Jejak keputusan (${dokumen.keputusan.length})` },
    dokumen.keputusan.length === 0
      ? { jenis: "paragraf", teks: "Belum ada keputusan tercatat di jendela ini." }
      : {
          jenis: "tabel",
          header: ["Waktu (WIB)", "Pelaku", "Aksi", "Target", "Lingkungan", "Exit"],
          baris: dokumen.keputusan.map((item) => [
            waktuWib(item.ts),
            item.pelaku,
            item.aksi,
            item.target || KOSONG,
            item.lingkungan || KOSONG,
            item.exit === null ? KOSONG : String(item.exit),
          ]),
        },
    { jenis: "subjudul", teks: `Perubahan akun & peran (${dokumen.perubahan_akun.length})` },
    dokumen.perubahan_akun.length === 0
      ? { jenis: "paragraf", teks: "Belum ada perubahan pengguna & role di jendela ini." }
      : {
          jenis: "tabel",
          header: ["Waktu (WIB)", "Pelaku", "Perubahan", "Exit"],
          baris: dokumen.perubahan_akun.map((item) => [
            waktuWib(item.ts),
            item.pelaku,
            item.target || KOSONG,
            item.exit === null ? KOSONG : String(item.exit),
          ]),
        },
  ];

  if (dokumen.catatan.length > 0) {
    blok.push({ jenis: "subjudul", teks: "Catatan" });
    for (const teks of dokumen.catatan) blok.push({ jenis: "paragraf", teks: `• ${teks}` });
  }

  return buatDocx({ judul: "Dokumen Pemisahan Peran — Autore", blok });
}
