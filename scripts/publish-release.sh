#!/usr/bin/env bash
# publish-release.sh — Unggah binary Linux musl, Windows .exe, macOS arm64, dan SHA256SUMS ke GitHub Releases.
# Otomatis membaca versi dari cli/Cargo.toml (mis. 0.3.0 -> tag v0.3.0).
#
# SHA256SUMS WAJIB memuat SEMUA platform yang dirilis. Kalau direktori artefak hanya
# berisi satu platform (mis. CI yang cuma membangun musl), hash platform lain diambil
# dari aset rilis yang sudah ada — bukan dihapus dari SUMS. Tanpa aturan ini, updater
# di platform yang hilang gagal dengan "checksum tidak ditemukan".
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(grep -E '^version\s*=\s*"' "${ROOT_DIR}/cli/Cargo.toml" | head -n1 | sed -E 's/.*"([^"]+)".*/\1/')"
TAG="v${VERSION}"
REPO="${AUTORE_GITHUB_REPO:-tugure-git-intern/Autore}"
ARTIFACT_DIR="${1:-/tmp}"

if [[ ! -f "${ARTIFACT_DIR}/autore-linux-x86_64-musl" ]]; then
  echo "ERROR: File aset tidak ditemukan: ${ARTIFACT_DIR}/autore-linux-x86_64-musl" >&2
  exit 1
fi

if [[ ! -f "${ARTIFACT_DIR}/autore-windows-x86_64.exe" && -f "/tmp/autore-windows-x86_64.exe" ]]; then
  cp "/tmp/autore-windows-x86_64.exe" "${ARTIFACT_DIR}/autore-windows-x86_64.exe"
fi

echo "==> Mengunggah aset rilis ${TAG} ke GitHub (${REPO}) dari ${ARTIFACT_DIR}..."
TAG="${TAG}" REPO="${REPO}" ARTIFACT_DIR="${ARTIFACT_DIR}" python3 - <<'PY'
import hashlib
import json
import os
import urllib.error
import urllib.request

tag = os.environ["TAG"]
repo = os.environ["REPO"]
art_dir = os.environ["ARTIFACT_DIR"]

# Semua platform yang boleh dipakai updater (lihat cli/src/updater.rs).
PLATFORM_ASSETS = ["autore-linux-x86_64-musl", "autore-windows-x86_64.exe"]
OPSIONAL_ASSETS = ["autore-macos-aarch64"]
SEMUA_ASSETS = PLATFORM_ASSETS + OPSIONAL_ASSETS
SUMS = "SHA256SUMS"

token = os.environ.get("GITHUB_TOKEN", "").strip()
if not token:
    cred_path = os.path.expanduser("~/.git-credentials")
    if os.path.exists(cred_path):
        cred = open(cred_path).read().strip()
        token = cred.split(":")[2].split("@")[0]
if not token:
    raise SystemExit("ERROR: GITHUB_TOKEN atau ~/.git-credentials tidak ditemukan")

# Basis URL bisa diarahkan ke server palsu saat tes hermetik.
# Default = GitHub asli. Heredoc ini dikutip ('PY'), jadi placeholder shell
# seperti {API} TIDAK akan disubstitusi — dulu itu membuat rilis gagal dengan
# "unknown url type: '{API}/repos/...'" saat dijalankan tanpa env override.
API = os.environ.get("AUTORE_GITHUB_API", "https://api.github.com").rstrip("/")
UPLOAD = os.environ.get("AUTORE_GITHUB_UPLOAD", "https://uploads.github.com").rstrip("/")

headers = {
    "Authorization": f"Bearer {token}",
    "Accept": "application/vnd.github+json",
}


def api(url, method="GET", data=None, raw=False, extra=None):
    h = dict(headers)
    if extra:
        h.update(extra)
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    with urllib.request.urlopen(req, timeout=180) as resp:
        body = resp.read()
    if raw:
        return body
    # DELETE aset menjawab 204 tanpa badan; json.loads("") akan meledak sesudah
    # asetnya benar-benar terhapus di GitHub (kejadian v0.6.33).
    return json.loads(body.decode()) if body.strip() else {}


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


try:
    rel = api(f"{API}/repos/{repo}/releases/tags/{tag}")
except urllib.error.HTTPError:
    payload = json.dumps({
        "tag_name": tag,
        "name": f"Autore CLI {tag}",
        "body": f"Rilis stabil {tag} Autore CLI (Linux x86_64 static musl, Windows x86_64 + macOS arm64 bila tersedia + SHA256SUMS).",
        "draft": False,
        "prerelease": False,
    }).encode()
    rel = api(f"{API}/repos/{repo}/releases", method="POST",
              data=payload, extra={"Content-Type": "application/json"})

rid = rel["id"]
existing = {a["name"]: a for a in rel.get("assets", [])}


def remote_bytes(asset):
    return api(asset["url"], raw=True, extra={"Accept": "application/octet-stream"})


# Hash yang sudah beredar di SUMS rilis lama: dipakai untuk tahu aset mana yang berubah.
old_sums = {}
if SUMS in existing:
    for line in remote_bytes(existing[SUMS]).decode().splitlines():
        cols = line.split()
        if len(cols) >= 2 and len(cols[0]) == 64:
            old_sums[cols[1].lstrip("*")] = cols[0]

local = {}
for name in SEMUA_ASSETS:
    path = os.path.join(art_dir, name)
    if os.path.exists(path):
        local[name] = sha256_bytes(open(path, "rb").read())
    elif name in existing:
        local[name] = sha256_bytes(remote_bytes(existing[name]))
        print(f"==> {name} tidak ada di artefak; hash diambil dari aset rilis yang sudah ada.")
    elif name in OPSIONAL_ASSETS:
        print(f"==> {name} opsional dan tidak disiapkan; dilewati.")
    else:
        raise SystemExit(
            f"ERROR: {name} tidak ada di {art_dir} dan belum pernah dirilis. "
            f"SUMS tanpa aset ini akan memutus updater di platform tersebut."
        )

sums_text = "".join(f"{local[name]}  {name}\n" for name in SEMUA_ASSETS if name in local)
sums_bytes = sums_text.encode()

# Upload dulu aset biner yang berubah, SUMS paling akhir supaya tidak pernah menunjuk
# ke aset yang belum ada.
to_upload = [
    (name, open(os.path.join(art_dir, name), "rb").read())
    for name in SEMUA_ASSETS
    if name in local and os.path.exists(os.path.join(art_dir, name)) and old_sums.get(name) != local[name]
]
if old_sums.get(SUMS, "").strip() != sums_text.strip():
    to_upload.append((SUMS, sums_bytes))

def unggah(name, data):
    """Ganti aset bernama sama: DELETE dulu (API GitHub menolak nama kembar).

    DELETE yang sudah diterima GitHub tidak bisa dibatalkan. Jadi isi aset lama
    disimpan lebih dulu dan dipasang kembali kalau unggahan baru gagal — tanpa ini
    rilis kehilangan asetnya secara permanen (v0.6.32 dan v0.6.33 kehilangan
    SHA256SUMS sehingga semua `autore update` gagal 404).
    """
    lama = remote_bytes(existing[name]) if name in existing else None
    if name in existing:
        api(f"{API}/repos/{repo}/releases/assets/{existing[name]['id']}", method="DELETE")
    try:
        api(
            f"{UPLOAD}/repos/{repo}/releases/{rid}/assets?name={name}",
            method="POST",
            data=data,
            extra={"Content-Type": "application/octet-stream"},
        )
    except Exception as exc:  # noqa: BLE001 - apa pun sebabnya, aset harus pulih
        if lama is None:
            raise SystemExit(f"ERROR: gagal mengunggah {name} ke rilis {tag}: {exc}") from exc
        print(f"!! Gagal mengunggah {name}: {exc}")
        print(f"==> Memasang kembali isi {name} yang lama supaya rilis tidak kehilangan aset...")
        try:
            api(
                f"{UPLOAD}/repos/{repo}/releases/{rid}/assets?name={name}",
                method="POST",
                data=lama,
                extra={"Content-Type": "application/octet-stream"},
            )
        except Exception as exc2:  # noqa: BLE001
            raise SystemExit(
                f"ERROR: {name} hilang dari rilis {tag} dan pemulihan gagal ({exc2}). "
                f"Segera unggah ulang: bash scripts/publish-release.sh <dir-artefak>"
            ) from exc2
        raise SystemExit(
            f"ERROR: unggahan {name} gagal; isi lama sudah dipasang kembali sehingga "
            f"rilis {tag} tetap utuh. Coba lagi setelah masalah jaringan/izin beres."
        ) from exc


for name, data in to_upload:
    unggah(name, data)

# Verifikasi akhir: SUMS yang beredar harus memuat setiap platform.
final = api(f"{API}/repos/{repo}/releases/tags/{tag}")
final_sums = {a["name"]: a for a in final.get("assets", [])}[SUMS]
published = remote_bytes(final_sums).decode()
wajib_muncul = PLATFORM_ASSETS + [n for n in OPSIONAL_ASSETS if n in local]
missing = [n for n in wajib_muncul if n not in published]
if missing:
    raise SystemExit(f"ERROR: SHA256SUMS rilis {tag} tidak memuat {missing}: {published!r}")

# Aset bisa hilang setelah diunggah (pernah terjadi pada v0.6.32: SHA256SUMS
# lenyap sehingga semua `autore update` gagal 404). Periksa kelengkapan, dan
# unggah ulang sekali bila ada yang hilang, sebelum mengaku sukses.
harus_ada = PLATFORM_ASSETS + [n for n in OPSIONAL_ASSETS if n in local] + [SUMS]
hilang = [n for n in harus_ada if n not in {a["name"] for a in final.get("assets", [])}]
if hilang:
    print(f"==> Aset hilang setelah unggahan ({hilang}); mengunggah ulang...")
    for name in hilang:
        if name == SUMS:
            unggah(SUMS, sums_bytes)
        else:
            unggah(name, open(os.path.join(art_dir, name), "rb").read())
    final = api(f"{API}/repos/{repo}/releases/tags/{tag}")
    sisa = [n for n in harus_ada if n not in {a["name"] for a in final.get("assets", [])}]
    if sisa:
        raise SystemExit(f"ERROR: aset rilis {tag} masih hilang setelah unggah ulang: {sisa}")

uploaded = ", ".join(n for n, _ in to_upload) or "tidak ada perubahan"
print(f"✔ Release {tag} diperbarui ({uploaded}); SHA256SUMS memuat {len(local)} platform.")
PY
