#!/usr/bin/env bash
# Build situs dokumentasi lalu kirim ke VPS kantor (nginx, port 80).
# Pakai: ./deploy.sh                     (build + deploy dari laptop)
#        ./deploy.sh --build             (build saja, tanpa kirim)
#        AUTORE_DOCS_VPS=local ./deploy.sh  (dijalankan di server dokumentasinya)
#
# Build punya dua jalur dan skrip ini memilihnya sendiri:
#   1. venv lokal (~/.venvs/mkdocs-autore) — cepat, tanpa container;
#   2. container python:3.12 — dipakai kalau venv belum ada, supaya tidak ada
#      yang mentok di "venv tidak ada" lalu memasang paket sistem. Image ini
#      (bukan -slim) dipilih karena tema shadcn memanggil git saat build.
set -euo pipefail

VENV="${AUTORE_DOCS_VENV:-$HOME/.venvs/mkdocs-autore}"
DOCKER="${AUTORE_DOCS_DOCKER:-docker}"
IMAGE="${AUTORE_DOCS_IMAGE:-python:3.12}"
VPS="${AUTORE_DOCS_VPS:-vps}"
TARGET="${AUTORE_DOCS_TARGET:-/var/www/autore-docs}"
SITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SITE_DIR/../.." && pwd)"

# Gate wajib sebelum build/deploy: pasangan bilingual, link, snippet, nav.
python3 "$SITE_DIR/scripts/check-content.py" "$SITE_DIR"

if [[ -x "$VENV/bin/properdocs" ]]; then
  cd "$SITE_DIR"
  # --strict: warning (mis. target nav/route rusak) menggagalkan build.
  "$VENV/bin/properdocs" build --clean --strict
  echo "build selesai (venv): $SITE_DIR/build"
elif command -v "$DOCKER" >/dev/null 2>&1 && "$DOCKER" info >/dev/null 2>&1; then
  # Snippet memakai base_path ke root repo (properdocs.yml), jadi container harus
  # melihat seluruh repo, bukan hanya docs/site. Di dalam container kita bukan
  # root, jadi pip memasang properdocs ke /tmp/.local — PATH diberi direktori itu.
  echo "venv tidak ada ($VENV) — build lewat container $IMAGE"
  "$DOCKER" run --rm \
    --user "$(id -u):$(id -g)" \
    -e HOME=/tmp \
    -e PATH=/tmp/.local/bin:/usr/local/bin:/usr/bin:/bin \
    -v "$REPO_ROOT":/work \
    -w /work/docs/site \
    "$IMAGE" sh -c 'pip install -q -r requirements.lock.txt && properdocs build --clean --strict'
  echo "build selesai (container): $SITE_DIR/build"
else
  echo "venv tidak ada: $VENV" >&2
  echo "Docker juga tidak bisa dipakai: '$DOCKER info' gagal." >&2
  echo "pilih salah satu:" >&2
  echo "  • python3 -m venv $VENV && $VENV/bin/pip install -r $SITE_DIR/requirements.lock.txt" >&2
  echo "  • pasang Docker, lalu jalankan ulang skrip ini" >&2
  exit 1
fi

if [[ "${1:-}" == "--build" ]]; then
  exit 0
fi

# Dua jalur kirim: lewat ssh (dari laptop) atau lokal (dijalankan di server
# dokumentasinya sendiri). Di server itu hostname "vps" tidak resolve, jadi
# tanpa cabang ini skrip berhenti dengan pesan yang membingungkan.
if [[ "$VPS" == "local" ]]; then
  sudo -n mkdir -p "$TARGET"
  tar czf - -C "$SITE_DIR/build" . | sudo -n tar xzf - -C "$TARGET"
  sudo -n chown -R www-data:www-data "$TARGET"
  echo "deploy selesai ke $TARGET (lokal)"
else
  if ! ssh -o BatchMode=yes "$VPS" true 2>/dev/null; then
    echo "tidak bisa ssh ke '$VPS'." >&2
    echo "kalau kamu sedang di server dokumentasinya sendiri, jalankan:" >&2
    echo "  AUTORE_DOCS_VPS=local bash deploy.sh" >&2
    exit 1
  fi
  tar czf - -C "$SITE_DIR/build" . | ssh "$VPS" "sudo -n mkdir -p $TARGET && sudo -n tar xzf - -C $TARGET && sudo -n chown -R www-data:www-data $TARGET"
  echo "deploy selesai ke $VPS:$TARGET"
fi
