#!/usr/bin/env bash
# scripts/test-publish-release-rollback.sh — tes hermetik untuk publish-release.sh.
#
# Yang dijaga: kalau unggahan aset baru gagal SESUDAH aset lama dihapus, aset lama
# harus dipasang kembali. Tanpa ini rilis kehilangan aset secara permanen dan semua
# `autore update` gagal 404 (kejadian nyata pada v0.6.32 dan v0.6.33).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Regresi: heredoc python di publish-release.sh dikutip ('PY'), jadi default URL
# tidak boleh berupa placeholder shell. Tanpa env override, rilis dulu gagal
# dengan "unknown url type: '{API}/repos/...'".
if grep -q '"{API}"' "${ROOT_DIR}/scripts/publish-release.sh"; then
  echo "GAGAL: publish-release.sh masih memakai placeholder {API} sebagai default" >&2
  exit 1
fi
if ! grep -q 'https://api.github.com' "${ROOT_DIR}/scripts/publish-release.sh"; then
  echo "GAGAL: default AUTORE_GITHUB_API bukan GitHub asli" >&2
  exit 1
fi

SCRATCH="$(mktemp -d)"
SRV_PID=""
bersihkan() {
  [[ -n "${SRV_PID}" ]] && kill "${SRV_PID}" 2>/dev/null || true
  rm -rf "${SCRATCH}"
}
trap bersihkan EXIT

PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')"

cat > "${SCRATCH}/server.py" <<'PY'
"""Server GitHub palsu: cukup untuk menguji jalur unggah/gagal/pulih."""
import hashlib
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

port = int(sys.argv[1])
mode = sys.argv[2]  # "gagal-sekali" | "normal"
siap_gagal = {"aktif": mode == "gagal-sekali"}
musl_lama = b"musl-lama"
exe_lama = b"exe-lama"
mac_lama = b"mac-lama"
sums_lama = (
    hashlib.sha256(musl_lama).hexdigest() + "  autore-linux-x86_64-musl\n"
    + hashlib.sha256(exe_lama).hexdigest() + "  autore-windows-x86_64.exe\n"
    + hashlib.sha256(mac_lama).hexdigest() + "  autore-macos-aarch64\n"
).encode()
aset = {
    "SHA256SUMS": {"id": 1, "data": sums_lama},
    "autore-linux-x86_64-musl": {"id": 2, "data": musl_lama},
    "autore-windows-x86_64.exe": {"id": 3, "data": exe_lama},
    "autore-macos-aarch64": {"id": 4, "data": mac_lama},
}
berikut_id = {"nilai": 10}


def cari_id(asset_id):
    for nama, info in aset.items():
        if info["id"] == asset_id:
            return nama
    return None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):  # senyap
        pass

    def _json(self, kode, obj):
        badan = json.dumps(obj).encode()
        self.send_response(kode)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(badan)))
        self.end_headers()
        self.wfile.write(badan)

    def _bytes(self, kode, data):
        self.send_response(kode)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/_state":
            return self._json(200, {
                "aset": {n: {"data": i["data"].decode(errors="replace")} for n, i in aset.items()},
                "siap_gagal": siap_gagal["aktif"],
            })
        if "/releases/tags/" in self.path:
            daftar = [
                {
                    "name": n,
                    "id": i["id"],
                    "url": f"http://127.0.0.1:{port}/repos/o/r/releases/assets/{i['id']}",
                    "browser_download_url": f"http://127.0.0.1:{port}/repos/o/r/releases/assets/{i['id']}",
                }
                for n, i in aset.items()
            ]
            return self._json(200, {"id": 7, "tag_name": "v9.9.9", "assets": daftar})
        if "/releases/assets/" in self.path:
            asset_id = int(self.path.rsplit("/", 1)[1])
            nama = cari_id(asset_id)
            if nama is None:
                return self._json(404, {"message": "Not Found"})
            return self._bytes(200, aset[nama]["data"])
        return self._json(404, {"message": "Not Found"})

    def do_DELETE(self):
        asset_id = int(self.path.rsplit("/", 1)[1])
        nama = cari_id(asset_id)
        if nama is not None:
            del aset[nama]
        # GitHub menjawab 204 tanpa badan — inilah yang dulu memicu JSONDecodeError.
        self.send_response(204)
        self.end_headers()

    def do_POST(self):
        if "/releases" in self.path and "/assets?name=" in self.path:
            nama = self.path.split("/assets?name=", 1)[1]
            panjang = int(self.headers.get("Content-Length", "0"))
            data = self.rfile.read(panjang)
            if nama == "SHA256SUMS" and siap_gagal["aktif"]:
                siap_gagal["aktif"] = False  # hanya percobaan pertama yang gagal
                badan = b"<html><body>502 Bad Gateway</body></html>"
                self.send_response(502)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(badan)))
                self.end_headers()
                self.wfile.write(badan)
                return
            berikut_id["nilai"] += 1
            aset[nama] = {"id": berikut_id["nilai"], "data": data}
            return self._json(201, {"id": berikut_id["nilai"], "name": nama})
        return self._json(404, {"message": "Not Found"})


HTTPServer(("127.0.0.1", port), Handler).serve_forever()
PY

# Artefak lokal: musl berubah (memicu unggah), exe sama, tanpa SUMS (dihitung ulang).
siapkan_artefak() {
  local dir="$1"
  mkdir -p "${dir}"
  printf 'musl-baru' > "${dir}/autore-linux-x86_64-musl"
  printf 'exe-lama' > "${dir}/autore-windows-x86_64.exe"
}

mulai_server() {
  python3 "${SCRATCH}/server.py" "${PORT}" "$1" &
  SRV_PID=$!
  for _ in $(seq 100); do
    if curl -fsS "http://127.0.0.1:${PORT}/_state" >/dev/null 2>&1; then return 0; fi
    sleep 0.1
  done
  echo "GAGAL: server palsu tidak siap" >&2
  exit 1
}

hentikan_server() {
  kill "${SRV_PID}" 2>/dev/null || true
  wait "${SRV_PID}" 2>/dev/null || true
  SRV_PID=""
}

jalankan_publish() {
  GITHUB_TOKEN=dummy \
  AUTORE_GITHUB_REPO=o/r \
  AUTORE_GITHUB_API="http://127.0.0.1:${PORT}" \
  AUTORE_GITHUB_UPLOAD="http://127.0.0.1:${PORT}" \
  bash "${ROOT_DIR}/scripts/publish-release.sh" "$1"
}

gagal() { echo "GAGAL: $*" >&2; exit 1; }

# ---------------------------------------------------------------- Kasus 1: gagal
echo "==> Kasus 1: unggahan SHA256SUMS gagal setelah aset lama dihapus"
siapkan_artefak "${SCRATCH}/artefak1"
mulai_server "gagal-sekali"
set +e
keluaran="$(jalankan_publish "${SCRATCH}/artefak1" 2>&1)"
kode=$?
set -e
printf '%s\n' "${keluaran}" | sed 's/^/    /'
[[ ${kode} -ne 0 ]] || gagal "skrip seharusnya keluar tidak nol saat unggahan gagal"
printf '%s' "${keluaran}" | grep -q "dipasang kembali" || gagal "tidak ada pesan pemulihan aset"
negara="$(curl -fsS "http://127.0.0.1:${PORT}/_state")"
python3 - "$negara" <<'PY' || exit 1
import hashlib, json, sys
s = json.loads(sys.argv[1])["aset"]
sums = s.get("SHA256SUMS", {}).get("data", "")
musl = s.get("autore-linux-x86_64-musl", {}).get("data", "")
assert sums, "SHA256SUMS hilang dari rilis — pemulihan gagal"
assert "autore-windows-x86_64.exe" in sums, f"SUMS tidak lagi memuat windows: {sums!r}"
assert "autore-macos-aarch64" in sums, f"SUMS tidak lagi memuat macOS: {sums!r}"
assert musl == "musl-baru", f"musl baru tidak terpasang: {musl!r}"
print("    ✔ aset lama dipulihkan, unggahan musl yang berhasil tetap ada")
PY
hentikan_server

# --------------------------------------------------------------- Kasus 2: sukses
echo "==> Kasus 2: unggahan normal mengganti SHA256SUMS"
siapkan_artefak "${SCRATCH}/artefak2"
mulai_server "normal"
keluaran="$(jalankan_publish "${SCRATCH}/artefak2" 2>&1)" || { printf '%s\n' "${keluaran}" >&2; gagal "publish normal seharusnya sukses"; }
printf '%s\n' "${keluaran}" | sed 's/^/    /'
negara="$(curl -fsS "http://127.0.0.1:${PORT}/_state")"
python3 - "$negara" <<'PY' || exit 1
import hashlib, json, sys
s = json.loads(sys.argv[1])["aset"]
sums = s.get("SHA256SUMS", {}).get("data", "")
harap = hashlib.sha256(b"musl-baru").hexdigest()
assert harap in sums, f"SUMS tidak memuat hash musl baru: {sums!r}"
print("    ✔ SHA256SUMS diperbarui ke hash baru")
PY
hentikan_server

echo "OK: 2 kasus publish-release.sh lulus (gagal → pulih, normal → diperbarui)."
