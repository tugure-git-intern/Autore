#!/usr/bin/env bash
# Build situs dokumentasi lalu kirim ke VPS kantor (nginx, port 80).
# Pakai: ./deploy.sh            (build + deploy)
#        ./deploy.sh --build    (build saja, tanpa ssh)
set -euo pipefail

VENV="${AUTORE_DOCS_VENV:-$HOME/.venvs/mkdocs-autore}"
VPS="${AUTORE_DOCS_VPS:-vps}"
TARGET="${AUTORE_DOCS_TARGET:-/var/www/autore-docs}"
SITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Gate wajib sebelum build/deploy: pasangan bilingual, link, snippet, nav.
python3 "$SITE_DIR/scripts/check-content.py" "$SITE_DIR"

if [[ ! -x "$VENV/bin/mkdocs" ]]; then
  echo "venv tidak ada: $VENV" >&2
  echo "buat dulu: python3 -m venv $VENV && $VENV/bin/pip install -r $SITE_DIR/requirements.txt" >&2
  exit 1
fi

cd "$SITE_DIR"
# --strict: warning (mis. target nav/route rusak) menggagalkan build.
"$VENV/bin/mkdocs" build --clean --strict
echo "build selesai: $SITE_DIR/build"

if [[ "${1:-}" == "--build" ]]; then
  exit 0
fi

tar czf - -C build . | ssh "$VPS" "sudo -n mkdir -p $TARGET && sudo -n tar xzf - -C $TARGET && sudo -n chown -R www-data:www-data $TARGET"
echo "deploy selesai ke $VPS:$TARGET"
