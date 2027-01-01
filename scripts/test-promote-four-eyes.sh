#!/usr/bin/env bash
# scripts/test-promote-four-eyes.sh — tes gerbang empat mata promosi production.
#
# Yang dijaga: PROMOTE_ACTOR saja tidak cukup untuk promosi. Jenkins memverifikasi
# token tanda tangan (release, pelaku, digest, port) sebelum deploy, jadi memicu
# job `<app>-promote` langsung dengan actor karangan ditolak.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "${SCRATCH}"' EXIT

gagal() {
  echo "GAGAL: $*" >&2
  exit 1
}

BIN="${AUTORE_BIN:-}"
if [[ -z "${BIN}" ]]; then
  for calon in "${ROOT_DIR}/cli/target/debug/autore" "${ROOT_DIR}/cli/target/release/autore" "$(command -v autore || true)"; do
    [[ -n "${calon}" && -x "${calon}" ]] && BIN="${calon}" && break
  done
fi
[[ -n "${BIN}" && -x "${BIN}" ]] || gagal "binary autore tidak ditemukan (set AUTORE_BIN)"

KUNCI="${SCRATCH}/approval.key"
KUNCI_LAIN="${SCRATCH}/approval-lain.key"
head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "${KUNCI}"
head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "${KUNCI_LAIN}"

RILIS="tes-initt:0123456789abcdef0123456789abcdef01234567:7"
DIGEST="sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
WS="${SCRATCH}/ws"
mkdir -p "${WS}"

token() { # $1 = berkas kunci, $2 = actor
  "${BIN}" release sign-approval --release-id "${RILIS}" --actor "$2" --digest "${DIGEST}" \
    --container-port 8080 --deploy-port 8154 --health-path /health --secret-file "$1"
}

periksa() { # $1 = token, $2 = actor, $3 = kunci
  AUTORE_WORKSPACE="${WS}" "${BIN}" release verify-approval --release-id "${RILIS}" --actor "$2" \
    --token "$1" --digest "${DIGEST}" --container-port 8080 --deploy-port 8154 --health-path /health \
    --secret-file "$3" 2>&1 || true
}

# 1. Token sah diterima, lalu ditahan aturan empat mata di ledger (belum disetujui).
TOKEN_SAH="$(token "${KUNCI}" "admin-dua")"
KELUAR="$(periksa "${TOKEN_SAH}" "admin-dua" "${KUNCI}")"
case "${KELUAR}" in
  *"belum disetujui"*) ;;
  *) gagal "token sah seharusnya lolos verifikasi lalu berhenti di approval ledger, dapat: ${KELUAR}" ;;
esac

# 2. Token milik pelaku lain tidak bisa dipakai.
KELUAR="$(periksa "${TOKEN_SAH}" "orang-lain" "${KUNCI}")"
case "${KELUAR}" in
  *"tidak cocok"*) ;;
  *) gagal "token untuk pelaku lain seharusnya ditolak, dapat: ${KELUAR}" ;;
esac

# 3. Token yang ditandatangani kunci lain ditolak.
TOKEN_ASING="$(token "${KUNCI_LAIN}" "admin-dua")"
KELUAR="$(periksa "${TOKEN_ASING}" "admin-dua" "${KUNCI}")"
case "${KELUAR}" in
  *"tidak cocok"*) ;;
  *) gagal "token dari kunci lain seharusnya ditolak, dapat: ${KELUAR}" ;;
esac

# 4. Tanpa token, Jenkins menolak sebelum menyentuh apa pun.
TOKEN_KOSONG="$(periksa "" "admin-dua" "${KUNCI}")"
case "${TOKEN_KOSONG}" in
  *"tidak dikenali"*) ;;
  *) gagal "token kosong seharusnya ditolak, dapat: ${TOKEN_KOSONG}" ;;
esac

# 5. Jenkinsfile.promote wajib meminta dan meneruskan token.
PROMOTE="${ROOT_DIR}/Jenkinsfile.promote"
grep -q "PROMOTE_APPROVAL_TOKEN" "${PROMOTE}" || gagal "Jenkinsfile.promote tidak punya parameter PROMOTE_APPROVAL_TOKEN"
grep -q "autore-verify-approval" "${PROMOTE}" || gagal "Jenkinsfile.promote harus verifikasi lewat helper root, bukan baca kunci sendiri"
grep -q 'PR_TOKEN' "${PROMOTE}" || gagal "Jenkinsfile.promote tidak membaca token"
grep -q -- '--token "\$PR_TOKEN"' "${PROMOTE}" || gagal "Jenkinsfile.promote tidak meneruskan token ke verify-approval"
grep -q -- '--digest "\$PR_DIGEST"' "${PROMOTE}" || gagal "token tidak terikat digest"
grep -q -- '--deploy-port "\$PR_DEPLOY_PORT"' "${PROMOTE}" || gagal "token tidak terikat port production"

# 6. Tanpa kunci approval, token tidak bisa dibuat sama sekali.
if "${BIN}" release sign-approval --release-id "${RILIS}" --actor budi --digest "${DIGEST}" \
  --deploy-port 8154 --secret-file "${SCRATCH}/tidak-ada.key" >/dev/null 2>&1; then
  gagal "sign-approval seharusnya gagal bila kunci approval tidak ada"
fi

# 7. Jenkinsfile.rollback wajib memakai gerbang token yang sama kerasnya:
#    job rollback bisa dipicu langsung ke Jenkins, dan tanpa token siapa pun bisa
#    mengembalikan port aktif ke digest pilihannya sendiri.
ROLLBACK="${ROOT_DIR}/Jenkinsfile.rollback"
grep -q "ROLLBACK_APPROVAL_TOKEN" "${ROLLBACK}" || gagal "Jenkinsfile.rollback tidak punya parameter ROLLBACK_APPROVAL_TOKEN"
grep -q "autore-verify-rollback" "${ROLLBACK}" || gagal "Jenkinsfile.rollback harus verifikasi lewat helper root, bukan baca kunci sendiri"
grep -q 'RB_TOKEN' "${ROLLBACK}" || gagal "Jenkinsfile.rollback tidak membaca token"
grep -q -- '--token "\$RB_TOKEN"' "${ROLLBACK}" || gagal "Jenkinsfile.rollback tidak meneruskan token ke verify-rollback"
for terikat in '--digest "\$RB_DIGEST"' '--environment "\$RB_ENV"' '--deployment-id "\$RB_DEPLOYMENT_ID"' '--deploy-port' '--release-id "\$RB_RELEASE_ID"'; do
  grep -q -- "${terikat}" "${ROLLBACK}" || gagal "token rollback tidak terikat: ${terikat}"
done

echo "OK: gerbang empat mata promosi production memakai token tanda tangan."
