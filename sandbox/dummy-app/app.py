"""Aplikasi HTTP contoh dari `autore init --kode contoh`.

Dua zona di berkas ini: ZONA 1 kerangka yang dipakai Autore (jangan dihapus) dan
ZONA 2 isi contoh yang bebas kamu ganti atau hapus.
"""

# ─────────────────────────────────────────────────────────────
# ZONA 1 — KERANGKA SERVER                          (JANGAN DIHAPUS)
# Autore memakai tiga hal di bawah: `make_server`, jawaban `/health`, dan blok
# `__main__`. Gate deploy mengetuk `/health` dan menunggu JSON {"status":"ok"}.
# ─────────────────────────────────────────────────────────────
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

# ─────────────────────────────────────────────────────────────
# ZONA 2 — ISI CONTOH                        (BOLEH DIGANTI / DIHAPUS)
# Sapaan dan rute `/` cuma contoh. Ganti dengan isi aplikasimu sendiri, atau
# hapus seluruh zona ini; yang penting ZONA 1 tetap utuh.
# ─────────────────────────────────────────────────────────────
GREETING = "Hello from Autore sandbox"


def sapaan() -> str:
    """GREETING plus APP_VERSION, supaya staging vs production bisa dibedakan
    saat demo promote/rollback tanpa membuka docker inspect."""
    versi = os.environ.get("APP_VERSION", "").strip()
    return f"{GREETING} ({versi})" if versi else GREETING


# ─────────────────────────────────────────────────────────────
# ZONA 1 (lanjutan) — KERANGKA SERVER               (JANGAN DIHAPUS)
# ─────────────────────────────────────────────────────────────
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        # ZONA 1 — jangan dihapus: pintu yang diperiksa gate deploy.
        if self.path == "/health":
            self._send(200, "application/json", json.dumps({"status": "ok"}))
        # ZONA 2 — boleh diganti: rute contoh.
        elif self.path == "/":
            self._send(200, "text/plain; charset=utf-8", sapaan())
        else:
            self._send(404, "text/plain; charset=utf-8", "Not Found")

    def _send(self, status, content_type, body):
        data = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def make_server(host: str, port: int) -> HTTPServer:
    """ZONA 1 — jangan dihapus: dipakai tes kontrak dan Autore saat memeriksa app."""
    return HTTPServer((host, port), Handler)


if __name__ == "__main__":
    server = make_server("0.0.0.0", 8000)
    print("Listening on 0.0.0.0:8000", flush=True)
    server.serve_forever()
