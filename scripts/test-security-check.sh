#!/usr/bin/env bash
# scripts/test-security-check.sh — kontrak penjaga scripts/security-check.sh.
#
# Hanya Lapis 1 (static guard) yang diuji: SECURITY_SKIP_DOCKER=1 melewati
# pemindaian Gitleaks & Trivy supaya tes ini tidak butuh Docker.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKRIP="${ROOT}/scripts/security-check.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT
GAGAL=0

ok() { printf 'ok - %s\n' "$*"; }
fail() { printf 'not ok - %s\n' "$*" >&2; GAGAL=1; }

# jalankan <workspace> -> keluaran gate (gagal = exit != 0)
jalankan() {
  env WORKSPACE="$1" APP_DIR="app" SECURITY_SKIP_DOCKER=1 bash "${SKRIP}" 2>&1
}

# Fixture A: kode bersih + berkas biner (cache Python) yang memuat pola
# terlarang. Berkas biner tidak boleh dipindai sebagai sumber.
A="${TMP}/a"
mkdir -p "${A}/app/__pycache__"
printf 'print("hai")\n' >"${A}/app/main.py"
printf '\x00os.sys%s("rm -rf /")\n' 'tem' >"${A}/app/__pycache__/modul.cpython-312.pyc"
if keluar=$(jalankan "${A}"); then
  ok "berkas biner (.pyc) tidak memblokir gate"
else
  fail "berkas biner memblokir gate palsu: ${keluar@Q}"
fi

# Fixture B: pola berbahaya benar-benar ada di kode sumber -> harus diblokir.
B="${TMP}/b"
mkdir -p "${B}/app"
printf 'import os\nos.sys%s("rm -rf /")\n' 'tem' >"${B}/app/main.py"
if keluar=$(jalankan "${B}"); then
  fail "pola berbahaya di kode sumber lolos gate"
elif grep -q "Terdeteksi fungsi berbahaya" <<<"${keluar}"; then
  ok "pola berbahaya di kode sumber diblokir"
else
  fail "pesan blokir tidak sesuai: ${keluar@Q}"
fi

# Fixture C: Dockerfile stage akhir tetap root -> harus diblokir.
C="${TMP}/c"
mkdir -p "${C}/app"
printf 'print("hai")\n' >"${C}/app/main.py"
printf 'FROM python:3.12-slim\nUSER root\n' >"${C}/app/Dockerfile"
if keluar=$(jalankan "${C}"); then
  fail "Dockerfile ber-user root lolos gate"
elif grep -q "non-root USER" <<<"${keluar}"; then
  ok "Dockerfile ber-user root diblokir"
else
  fail "pesan blokir Dockerfile tidak sesuai: ${keluar@Q}"
fi

if [ "${GAGAL}" -eq 0 ]; then
  printf 'security-check: semua uji lulus\n'
else
  printf 'security-check: ADA YANG GAGAL\n' >&2
  exit 1
fi
