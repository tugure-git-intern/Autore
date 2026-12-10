#!/usr/bin/env bash
# Tes jalur build docs/site/deploy.sh tanpa memasang properdocs dan tanpa menyentuh
# Docker sungguhan: venv palsu + docker palsu, lalu periksa perintah yang dipanggil.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEPLOY="$ROOT/docs/site/deploy.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

gagal=0
cek() { # cek <nama> <berkas> <pola>
  if grep -q -- "$3" "$2" 2>/dev/null; then
    echo "ok: $1"
  else
    echo "GAGAL: $1 — pola '$3' tidak ada di $2" >&2
    gagal=1
  fi
}

# docker palsu: mencatat setiap panggilan, selalu sukses (termasuk `info`).
cat > "$TMP/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $*" >> "$DOCKER_LOG"
exit 0
EOF
chmod +x "$TMP/docker"

# venv palsu dengan properdocs yang mencatat argumennya.
mkdir -p "$TMP/venv/bin"
cat > "$TMP/venv/bin/properdocs" <<'EOF'
#!/usr/bin/env bash
echo "properdocs $*" >> "$PROPERDOCS_LOG"
exit 0
EOF
chmod +x "$TMP/venv/bin/properdocs"

# 1. venv ada -> properdocs dipanggil langsung, Docker tidak disentuh.
: > "$TMP/docker1.log"
: > "$TMP/properdocs1.log"
DOCKER_LOG="$TMP/docker1.log" PROPERDOCS_LOG="$TMP/properdocs1.log" \
  AUTORE_DOCS_VENV="$TMP/venv" AUTORE_DOCS_DOCKER="$TMP/docker" \
  bash "$DEPLOY" --build > "$TMP/out1" 2>&1
cek "venv: properdocs dipanggil dengan --strict" "$TMP/properdocs1.log" "build --clean --strict"
if [[ -s "$TMP/docker1.log" ]]; then
  echo "GAGAL: venv ada tapi Docker tetap dipanggil" >&2
  gagal=1
else
  echo "ok: venv ada -> Docker tidak dipanggil"
fi

# 2. venv tidak ada, Docker hidup -> build lewat container.
: > "$TMP/docker2.log"
DOCKER_LOG="$TMP/docker2.log" \
  AUTORE_DOCS_VENV="$TMP/tidak-ada" AUTORE_DOCS_DOCKER="$TMP/docker" \
  AUTORE_DOCS_IMAGE="python:3.12-slim" \
  bash "$DEPLOY" --build > "$TMP/out2" 2>&1
cek "container: docker run dipanggil" "$TMP/docker2.log" "docker run"
cek "container: memakai image yang diminta" "$TMP/docker2.log" "python:3.12-slim"
cek "container: workdir docs/site" "$TMP/docker2.log" "-w /work/docs/site"
cek "container: repo di-mount ke /work" "$TMP/docker2.log" "-v .*:/work"
cek "container: properdocs strict dijalankan" "$TMP/docker2.log" "properdocs build --clean --strict"

# 3. Tidak ada venv dan tidak ada Docker -> berhenti dengan dua jalan keluar.
if AUTORE_DOCS_VENV="$TMP/tidak-ada" AUTORE_DOCS_DOCKER="$TMP/tidak-ada-docker" \
  bash "$DEPLOY" --build > "$TMP/out3" 2>&1; then
  echo "GAGAL: seharusnya keluar dengan kode 1" >&2
  gagal=1
else
  cek "galat: menyebut cara membuat venv" "$TMP/out3" "python3 -m venv"
  cek "galat: menyebut Docker" "$TMP/out3" "Docker"
fi

if [[ "$gagal" -ne 0 ]]; then
  echo "TES DEPLOY DOCS GAGAL" >&2
  exit 1
fi
echo "semua tes deploy docs lulus"
