#!/usr/bin/env bash
# scripts/test-pipeline-identity-warn.sh — penjaga statis untuk Tahap 2b.
#
# Yang dijaga: pipeline bersama (vars/autorePipeline.groovy) memakai identitas dari
# nama job Jenkins + ledger, bukan dari appName/deployPort yang dikirim Jenkinsfile
# repo target. Mode warn: build tidak digagalkan, nilai Jenkinsfile hanya diperingatkan.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GROOVY="${ROOT_DIR}/vars/autorePipeline.groovy"

gagal() {
  echo "GAGAL: $*" >&2
  exit 1
}

[[ -f "${GROOVY}" ]] || gagal "vars/autorePipeline.groovy tidak ditemukan"

grep -q 'pipeline identity --job' "${GROOVY}" \
  || gagal "pipeline tidak memanggil 'autore pipeline identity --job'"

grep -q 'AUTORE_WORKSPACE=${q(workspace)}' "${GROOVY}" \
  || gagal "identitas harus dibaca dari workspace admin, bukan path dari repo"

grep -q 'WARNING: Jenkinsfile mengaku appName' "${GROOVY}" \
  || gagal "tidak ada peringatan saat Jenkinsfile mengaku aplikasi lain"

grep -q 'WARNING: Jenkinsfile mengaku deployPort' "${GROOVY}" \
  || gagal "tidak ada peringatan saat Jenkinsfile mengaku port lain"

grep -q 'env.APP_NAME = appName' "${GROOVY}" \
  || gagal "env.APP_NAME tidak ditimpa dengan identitas hasil ledger"

grep -q 'env.DEPLOY_PORT = deployPort' "${GROOVY}" \
  || gagal "env.DEPLOY_PORT tidak ditimpa dengan identitas hasil ledger"

grep -q '|| true' "${GROOVY}" \
  || gagal "mode warn: kegagalan identitas tidak boleh menggagalkan build"

# Mode warn tidak boleh menelan kesalahan diam-diam: job tak terdaftar tetap dijelaskan.
grep -q 'tidak terdaftar di ledger' "${GROOVY}" \
  || gagal "job tak terdaftar tidak dilaporkan di log"

# Kalau binary tersedia, pastikan bentuk JSON-nya memang cocok dengan kunci yang
# dipakai regex di groovy (appPort/deployPort/registered). Dilewati bila tidak ada.
BIN="${AUTORE_BIN:-/usr/local/bin/autore}"
WS="${AUTORE_WORKSPACE:-/home/tugure/autore-workspace}"
if [[ -x "${BIN}" && -d "${WS}" ]]; then
  set +e
  OUT="$(AUTORE_WORKSPACE="${WS}" "${BIN}" pipeline identity --job 'tidak-ada-job-ini' --json 2>/dev/null)"
  set -e
  case "${OUT}" in
    *'"registered":false'*) ;;
    *) gagal "JSON identitas untuk job tak terdaftar tidak memuat \"registered\":false (dapat: ${OUT})" ;;
  esac
  echo "cek JSON nyata: OK"
fi

echo "OK: pipeline memakai identitas job + ledger (mode warn)."
