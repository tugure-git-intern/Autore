#!/usr/bin/env bash
# scripts/cek-rilis.sh — pastikan aset rilis GitHub lengkap dan SUMS cocok.
#
# Latar: pada v0.6.32 SHA256SUMS hilang dari rilis sesudah diunggah, sehingga
# `autore update` di semua mesin gagal dengan curl 404. Skrip ini memeriksa
# kelengkapan aset DAN mencocokkan hash yang beredar dengan isi SHA256SUMS.
#
# Pakai: bash scripts/cek-rilis.sh [tag]     (default: tag dari cli/Cargo.toml)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="${AUTORE_GITHUB_REPO:-tugure-git-intern/Autore}"
TAG="${1:-}"
if [[ -z "${TAG}" ]]; then
  # Salinan admin-installed (/usr/local/lib/autore-ci) tidak punya cli/Cargo.toml;
  # di sana yang diperiksa adalah rilis stabil terbaru, bukan versi repo.
  CARGO="${ROOT_DIR}/cli/Cargo.toml"
  if [[ -f "${CARGO}" ]]; then
    VERSION="$(grep -E '^version\s*=\s*"' "${CARGO}" | head -n1 | sed -E 's/.*"([^"]+)".*/\1/')"
    TAG="v${VERSION}"
  else
    TAG="latest"
  fi
fi

echo "==> Memeriksa rilis ${TAG} di ${REPO}..."
REPO="${REPO}" TAG="${TAG}" python3 - <<'PY'
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request

repo = os.environ["REPO"]
tag = os.environ["TAG"]
PLATFORM_ASSETS = ["autore-linux-x86_64-musl", "autore-windows-x86_64.exe"]
OPSIONAL_ASSETS = ["autore-macos-aarch64"]
SUMS = "SHA256SUMS"

token = os.environ.get("GITHUB_TOKEN", "").strip()
if not token:
    path = os.path.expanduser("~/.git-credentials")
    if os.path.exists(path):
        token = open(path).read().strip().split(":")[2].split("@")[0]
headers = {"Accept": "application/vnd.github+json"}
if token:
    headers["Authorization"] = f"Bearer {token}"


def get_json(url):
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def get_bytes(url):
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read()


wajib = os.environ.get("AUTORE_CEK_WAJIB") == "1"
try:
    if tag == "latest":
        rel = get_json(f"https://api.github.com/repos/{repo}/releases/latest")
        tag = rel.get("tag_name", tag)
        print(f"   rilis stabil terbaru: {tag}")
    else:
        rel = get_json(f"https://api.github.com/repos/{repo}/releases/tags/{tag}")
except urllib.error.HTTPError as e:
    if e.code == 404 and not wajib:
        # Versi di Cargo.toml boleh lebih baru daripada rilis yang sudah terbit
        # (commit versi di-push sebelum publish). Bukan kegagalan.
        print(f"   – rilis {tag} belum terbit; pemeriksaan dilewati")
        sys.exit(0)
    sys.exit(f"GAGAL: rilis {tag} tidak bisa dibaca (HTTP {e.code})")

aset = {a["name"]: a for a in rel.get("assets", [])}
print("   aset terpasang:", ", ".join(sorted(aset)) or "(kosong)")

masalah = []
for nama in PLATFORM_ASSETS + [SUMS]:
    if nama not in aset:
        masalah.append(f"aset '{nama}' tidak ada di rilis")
if masalah:
    for m in masalah:
        print(f"   ✘ {m}")
    sys.exit("GAGAL: rilis tidak lengkap; jalankan scripts/publish-release.sh")

teks = get_bytes(aset[SUMS]["browser_download_url"]).decode()
harapan = {}
for baris in teks.splitlines():
    kolom = baris.split()
    if len(kolom) >= 2 and len(kolom[0]) == 64:
        harapan[kolom[1].lstrip("*")] = kolom[0]

dicek = PLATFORM_ASSETS + [n for n in OPSIONAL_ASSETS if n in aset]
for nama in dicek:
    if nama not in harapan:
        print(f"   ✘ SHA256SUMS tidak memuat '{nama}'")
        sys.exit("GAGAL: SHA256SUMS tidak lengkap")
    isi = get_bytes(aset[nama]["browser_download_url"])
    nyata = hashlib.sha256(isi).hexdigest()
    if nyata != harapan[nama]:
        print(f"   ✘ {nama}: SUMS {harapan[nama][:12]}… != berkas {nyata[:12]}…")
        sys.exit("GAGAL: hash tidak cocok")
    print(f"   ✔ {nama}: {nyata[:12]}… ({len(isi)} byte)")

for nama in OPSIONAL_ASSETS:
    if nama not in aset:
        print(f"   – {nama}: opsional, tidak disertakan di rilis ini")

print(f"OK: rilis {tag} lengkap dan SUMS cocok untuk {len(dicek)} platform.")
PY
