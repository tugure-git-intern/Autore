import { deflateRawSync } from "node:zlib";

/**
 * Penulis .docx minimal: satu arsip ZIP berisi XML WordprocessingML. Ditulis
 * sendiri karena mesin ini tidak punya pandoc, LibreOffice, maupun pustaka docx
 * — dan satu dokumen tabel tidak sepadan dengan satu dependensi baru. Gaya
 * sengaja polos: judul, paragraf, dan tabel bergaris.
 */

export type BlokDocx =
  | { jenis: "judul"; teks: string }
  | { jenis: "subjudul"; teks: string }
  | { jenis: "paragraf"; teks: string }
  | { jenis: "tabel"; header: string[]; baris: string[][] };

const ENTITAS: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** Teks aman untuk XML 1.0: entitas dikaburkan, karakter kontrol dibuang. */
function kabur(nilai: string): string {
  return nilai
    .replace(/[&<>"']/g, (karakter) => ENTITAS[karakter] ?? karakter)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ");
}

/** `ukuran` dalam setengah poin (Word memakai satuan itu: 24 = 12pt). */
function paragraf(teks: string, opsi: { tebal?: boolean; ukuran?: number } = {}): string {
  const rpr = [
    opsi.tebal ? "<w:b/>" : "",
    opsi.ukuran ? `<w:sz w:val="${opsi.ukuran}"/><w:szCs w:val="${opsi.ukuran}"/>` : "",
  ].join("");
  const ppr = opsi.ukuran ? '<w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr>' : "";
  return `<w:p>${ppr}<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ""}<w:t xml:space="preserve">${kabur(teks)}</w:t></w:r></w:p>`;
}

function sel(teks: string, tebal: boolean): string {
  return `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${paragraf(teks, { tebal, ukuran: 18 })}</w:tc>`;
}

const BATAS_TABEL =
  '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="808080"/><w:left w:val="single" w:sz="4" w:color="808080"/><w:bottom w:val="single" w:sz="4" w:color="808080"/><w:right w:val="single" w:sz="4" w:color="808080"/><w:insideH w:val="single" w:sz="4" w:color="808080"/><w:insideV w:val="single" w:sz="4" w:color="808080"/></w:tblBorders>';

function tabel(header: string[], baris: string[][]): string {
  const kepala = `<w:tr>${header.map((judul) => sel(judul, true)).join("")}</w:tr>`;
  const isi = baris
    .map((kolom) => `<w:tr>${kolom.map((nilai) => sel(nilai, false)).join("")}</w:tr>`)
    .join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${BATAS_TABEL}</w:tblPr>${kepala}${isi}</w:tbl>`;
}

function isiBlok(blok: BlokDocx): string {
  switch (blok.jenis) {
    case "judul":
      return paragraf(blok.teks, { tebal: true, ukuran: 36 });
    case "subjudul":
      return paragraf(blok.teks, { tebal: true, ukuran: 26 });
    case "paragraf":
      return paragraf(blok.teks);
    case "tabel":
      return tabel(blok.header, blok.baris);
  }
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

function dokumenXml(judul: string, blok: BlokDocx[]): string {
  const isi = blok.map(isiBlok).join("");
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>',
    paragraf(judul, { tebal: true, ukuran: 36 }),
    isi,
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="851" w:bottom="1134" w:left="851"/></w:sectPr>',
    "</w:body></w:document>",
  ].join("");
}

/** CRC-32 (polinomial 0xEDB88320) — wajib benar, pembaca ZIP memverifikasinya. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

type EntriZip = { nama: string; data: Buffer };

/**
 * ZIP tanpa kompresi direktori: header lokal, direktori pusat, lalu EOCD.
 * Waktu entri dipatok (1980-01-01) supaya berkas yang isinya sama byte-nya sama.
 */
function zip(entri: EntriZip[]): Buffer {
  const lokal: Buffer[] = [];
  const pusat: Buffer[] = [];
  let offset = 0;

  for (const { nama, data } of entri) {
    const namaBuf = Buffer.from(nama, "utf8");
    const padat = deflateRawSync(data);
    const checksum = crc32(data);

    const kepala = Buffer.alloc(30);
    kepala.writeUInt32LE(0x04034b50, 0);
    kepala.writeUInt16LE(20, 4);
    kepala.writeUInt16LE(8, 8);
    kepala.writeUInt16LE(33, 12);
    kepala.writeUInt32LE(checksum, 14);
    kepala.writeUInt32LE(padat.length, 18);
    kepala.writeUInt32LE(data.length, 22);
    kepala.writeUInt16LE(namaBuf.length, 26);

    const catatan = Buffer.alloc(46);
    catatan.writeUInt32LE(0x02014b50, 0);
    catatan.writeUInt16LE(20, 4);
    catatan.writeUInt16LE(20, 6);
    catatan.writeUInt16LE(8, 10);
    catatan.writeUInt16LE(33, 14);
    catatan.writeUInt32LE(checksum, 16);
    catatan.writeUInt32LE(padat.length, 20);
    catatan.writeUInt32LE(data.length, 24);
    catatan.writeUInt16LE(namaBuf.length, 28);
    catatan.writeUInt32LE(offset, 42);

    lokal.push(kepala, namaBuf, padat);
    pusat.push(catatan, namaBuf);
    offset += kepala.length + namaBuf.length + padat.length;
  }

  const isiPusat = Buffer.concat(pusat);
  const akhir = Buffer.alloc(22);
  akhir.writeUInt32LE(0x06054b50, 0);
  akhir.writeUInt16LE(entri.length, 8);
  akhir.writeUInt16LE(entri.length, 10);
  akhir.writeUInt32LE(isiPusat.length, 12);
  akhir.writeUInt32LE(offset, 16);

  return Buffer.concat([...lokal, isiPusat, akhir]);
}

/**
 * Dokumen Word dari blok-blok. Hasilnya `Uint8Array` supaya bisa langsung
 * dijadikan body respons Hono (`c.body` menerima `Uint8Array<ArrayBuffer>`).
 */
export function buatDocx(dokumen: { judul: string; blok: BlokDocx[] }): Uint8Array<ArrayBuffer> {
  const berkas = zip([
    { nama: "[Content_Types].xml", data: Buffer.from(CONTENT_TYPES, "utf8") },
    { nama: "_rels/.rels", data: Buffer.from(RELS, "utf8") },
    {
      nama: "word/document.xml",
      data: Buffer.from(dokumenXml(dokumen.judul, dokumen.blok), "utf8"),
    },
  ]);

  const keluar = new Uint8Array(new ArrayBuffer(berkas.length));
  keluar.set(berkas);
  return keluar;
}
