/**
 * Aplikasi HTTP contoh dari `autore init --kode contoh`.
 *
 * Tiga zona, ditandai langsung di berkas ini:
 *
 *   ZONA 1  kerangka server   jangan dihapus
 *   ZONA 2  pintu health      jangan dihapus
 *   ZONA 3  isimu             boleh diganti atau dihapus
 */
"use strict";

// ─────────────────────────────────────────────────────────────
// ZONA 1 — KERANGKA SERVER                          (JANGAN DIHAPUS)
// import http, kirim, handler, makeServer, dan blok require.main.
// Tanpa ini container menyala, tidak menemukan apa pun untuk dijalankan,
// lalu mati.
// ─────────────────────────────────────────────────────────────
const http = require("node:http");

/** Isi jawaban mengikuti kontrak dummy app Python: `/` teks, `/health` JSON. */
function kirim(res, status, contentType, body) {
  res.writeHead(status, {
    "content-type": contentType,
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function handler(req, res) {
  // ─────────────────────────────────────────────────────
  // ZONA 2 — PINTU HEALTH                     (JANGAN DIHAPUS)
  // Gate deploy mengetuk path ini dan menunggu JSON {"status":"ok"}.
  // ─────────────────────────────────────────────────────
  if (req.url === "/health") {
    return kirim(res, 200, "application/json", JSON.stringify({ status: "ok" }));
  }
  // ─────────────────────────────────────────────────────
  // ZONA 3 — ISIMU                      (BOLEH DIGANTI / DIHAPUS)
  // Rute contoh di bawah silakan diganti dengan punyamu.
  // ─────────────────────────────────────────────────────
  if (req.url === "/") {
    return kirim(res, 200, "text/plain; charset=utf-8", GREETING);
  }
  return kirim(res, 404, "text/plain; charset=utf-8", "Not Found");
}

// ─────────────────────────────────────────────────────────────
// ZONA 3 (lanjutan) — ISIMU                   (BOLEH DIGANTI / DIHAPUS)
// Sapaan di bawah cuma contoh. Hapus seluruh zona ini pun tidak apa-apa.
// ─────────────────────────────────────────────────────────────
const GREETING = "Hello from Autore sandbox";

// ─────────────────────────────────────────────────────────────
// ZONA 1 (lanjutan) — KERANGKA SERVER               (JANGAN DIHAPUS)
// ─────────────────────────────────────────────────────────────
function makeServer(port) {
  return http.createServer(handler).listen(port);
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? 8000);
  makeServer(port);
  console.log(`Listening on 0.0.0.0:${port}`);
}

module.exports = { GREETING, handler, makeServer };
