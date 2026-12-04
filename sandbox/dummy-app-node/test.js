// ─────────────────────────────────────────────────────────────
// BOLEH DIGANTI / DIHAPUS — isinya tes contoh, bukan bagian aplikasi.
// Ganti dengan tesmu sendiri, atau hapus kalau belum butuh.
// ─────────────────────────────────────────────────────────────
"use strict";

const assert = require("node:assert");
const test = require("node:test");
const { makeServer } = require("./app.js");

// Tes contoh: menguji perilaku HTTP, bukan teks sapaan.
// Ganti sapaan di app.js sesukamu — tes ini tetap hijau.
test("endpoint / dan /health menjawab seperti dummy app Python", async (t) => {
  const server = makeServer(0);
  t.after(() => server.close());
  const dasar = `http://127.0.0.1:${server.address().port}`;

  const sehat = await fetch(`${dasar}/health`);
  assert.equal(sehat.status, 200);
  assert.deepEqual(await sehat.json(), { status: "ok" });

  const akar = await fetch(dasar);
  assert.equal(akar.status, 200);
  assert.ok((await akar.text()).trim().length > 0, "halaman utama tidak boleh kosong");

  const hilang = await fetch(`${dasar}/tidak-ada`);
  assert.equal(hilang.status, 404);
});
