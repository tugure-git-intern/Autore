/**
 * Aplikasi HTTP contoh dari `autore init --kode contoh`.
 *
 * Dua zona di berkas ini: ZONA 1 kerangka yang dipakai Autore (jangan dihapus) dan
 * ZONA 2 isi contoh yang bebas kamu ganti atau hapus.
 */
"use strict";

// ─────────────────────────────────────────────────────────────
// ZONA 1 — KERANGKA SERVER                          (JANGAN DIHAPUS)
// Autore memakai `makeServer`, jawaban `/health`, dan blok `require.main`.
// Gate deploy mengetuk `/health` dan menunggu JSON {"status":"ok"}.
// ─────────────────────────────────────────────────────────────
const http = require("node:http");

// ─────────────────────────────────────────────────────────────
// ZONA 2 — ISI CONTOH                        (BOLEH DIGANTI / DIHAPUS)
// Sapaan dan rute `/` cuma contoh. Ganti dengan isi aplikasimu sendiri, atau
// hapus seluruh zona ini; yang penting ZONA 1 tetap utuh.
// ─────────────────────────────────────────────────────────────
const GREETING = "Hello from Autore sandbox";

// ─────────────────────────────────────────────────────────────
// ZONA 1 (lanjutan) — KERANGKA SERVER               (JANGAN DIHAPUS)
// ─────────────────────────────────────────────────────────────
/** Isi jawaban mengikuti kontrak dummy app Python: `/` teks, `/health` JSON. */
function kirim(res, status, contentType, body) {
  res.writeHead(status, {
    "content-type": contentType,
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function handler(req, res) {
  // ZONA 1 — jangan dihapus: pintu yang diperiksa gate deploy.
  if (req.url === "/health") {
    return kirim(res, 200, "application/json", JSON.stringify({ status: "ok" }));
  }
  // ZONA 2 — boleh diganti: rute contoh.
  if (req.url === "/") {
    return kirim(res, 200, "text/plain; charset=utf-8", GREETING);
  }
  return kirim(res, 404, "text/plain; charset=utf-8", "Not Found");
}

function makeServer(port) {
  // ZONA 1 — jangan dihapus: dipakai tes kontrak dan Autore saat memeriksa app.
  return http.createServer(handler).listen(port);
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? 8000);
  makeServer(port);
  console.log(`Listening on 0.0.0.0:${port}`);
}

module.exports = { GREETING, handler, makeServer };
