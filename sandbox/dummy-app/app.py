"""Aplikasi HTTP contoh dari `autore init --kode contoh`.

Tiga zona, ditandai langsung di berkas ini:

  ZONA 1  kerangka server   jangan dihapus
  ZONA 2  pintu health      jangan dihapus
  ZONA 3  isimu             boleh diganti atau dihapus
"""

# ─────────────────────────────────────────────────────────────
# ZONA 1 — KERANGKA SERVER                          (JANGAN DIHAPUS)
# import, kelas Handler, _send, make_server, dan blok __main__.
# Tanpa ini container menyala, tidak menemukan apa pun untuk dijalankan,
# lalu mati.
# ─────────────────────────────────────────────────────────────
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        # ─────────────────────────────────────────────────────
        # ZONA 2 — PINTU HEALTH                     (JANGAN DIHAPUS)
        # Gate deploy mengetuk path ini dan menunggu JSON {"status":"ok"}.
        # ─────────────────────────────────────────────────────
        if self.path == "/health":
            self._send(200, "application/json", json.dumps({"status": "ok"}))
        # ─────────────────────────────────────────────────────
        # ZONA 3 — ISIMU                      (BOLEH DIGANTI / DIHAPUS)
        # Rute contoh di bawah silakan diganti dengan punyamu.
        # ─────────────────────────────────────────────────────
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


# ─────────────────────────────────────────────────────────────
# ZONA 3 (lanjutan) — ISIMU                   (BOLEH DIGANTI / DIHAPUS)
# Sapaan di bawah cuma contoh. Hapus seluruh zona ini pun tidak apa-apa.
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
def make_server(host: str, port: int) -> HTTPServer:
    return HTTPServer((host, port), Handler)


if __name__ == "__main__":
    server = make_server("0.0.0.0", 8000)
    print("Listening on 0.0.0.0:8000", flush=True)
    server.serve_forever()
