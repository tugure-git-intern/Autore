import { crc32 as crc32Node, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { buatDocx, type BlokDocx } from "./docx";

/**
 * Pembaca ZIP minimal untuk tes: hanya header lokal (tanpa kompresi nama),
 * dipakai supaya isi .docx bisa diperiksa tanpa pustaka pihak ketiga.
 */
function bacaZip(berkas: Uint8Array): Map<string, { isi: string; crc: number }> {
  const buf = Buffer.from(berkas);
  const hasil = new Map<string, { isi: string; crc: number }>();
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const checksum = buf.readUInt32LE(pos + 14);
    const padat = buf.readUInt32LE(pos + 18);
    const namaLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const nama = buf.toString("utf8", pos + 30, pos + 30 + namaLen);
    const mulai = pos + 30 + namaLen + extraLen;
    const isi = inflateRawSync(buf.subarray(mulai, mulai + padat)).toString("utf8");
    hasil.set(nama, { isi, crc: checksum });
    pos = mulai + padat;
  }
  return hasil;
}

const blok: BlokDocx[] = [
  { jenis: "paragraf", teks: "Teks pembuka" },
  { jenis: "tabel", header: ["Akun", "Peran"], baris: [["alif", "admin"], ["ryu", "qa"]] },
];

describe("buatDocx", () => {
  it("menulis arsip ZIP berisi tiga bagian docx", () => {
    const berkas = bacaZip(buatDocx({ judul: "Judul", blok }));

    expect([...berkas.keys()]).toEqual(["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
    expect(berkas.get("word/document.xml")?.isi).toContain("<w:document");
  });

  it("menulis CRC yang cocok dengan implementasi zlib Node", () => {
    const berkas = bacaZip(buatDocx({ judul: "Judul", blok }));

    for (const { isi, crc } of berkas.values()) {
      expect(crc).toBe(crc32Node(Buffer.from(isi, "utf8")));
    }
  });

  it("mengaburkan entitas XML supaya dokumen tidak rusak", () => {
    const isi = bacaZip(
      buatDocx({ judul: "Judul", blok: [{ jenis: "paragraf", teks: 'a & b <c> "d"' }] }),
    ).get("word/document.xml")?.isi;

    expect(isi).toContain("a &amp; b &lt;c&gt; &quot;d&quot;");
  });

  it("menulis tabel sebagai satu baris kepala plus baris isinya", () => {
    const isi = bacaZip(buatDocx({ judul: "Judul", blok })).get("word/document.xml")?.isi ?? "";

    expect(isi.match(/<w:tr>/g)).toHaveLength(3);
    expect(isi).toContain("<w:tblBorders>");
  });

  it("menghasilkan byte yang sama untuk isi yang sama", () => {
    const pertama = Buffer.from(buatDocx({ judul: "Judul", blok }));
    const kedua = Buffer.from(buatDocx({ judul: "Judul", blok }));

    expect(pertama.equals(kedua)).toBe(true);
  });
});
