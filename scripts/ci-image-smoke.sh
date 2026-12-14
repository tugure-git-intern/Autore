#!/usr/bin/env bash
# scripts/ci-image-smoke.sh — jalankan image yang baru dibangun di port sementara,
# tunggu health-nya, lalu matikan lagi.
#
# Kenapa: pipeline Autore membangun image di stage 6 dan mendorongnya ke Nexus di
# stage 9, tapi satu pun gerbang sebelum push tidak pernah MENJALANKAN image itu.
# Dockerfile yang lupa menyalin berkas, CMD yang salah, atau user tanpa izin tulis
# membuat semua gerbang tes tetap hijau. Skrip ini menjalankan image sebelum ia
# berhak masuk registry, jadi kerusakan paket ketahuan di stage 7, bukan di
# staging.
#
# Skrip milik admin: dipasang di /usr/local/lib/autore-ci/ dan dipanggil dari
# vars/autorePipeline.groovy. Repo yang dipindai tidak boleh menyediakan skrip ini,
# sama seperti ci-*.sh lain.
#
# Kontrak health sama dengan ci-deploy-by-digest.sh: path utama (HEALTH_ENDPOINT,
# default /health) wajib menjawab JSON dengan status "ok" atau "UP". Path cadangan
# (/) hanya dipakai kalau path utama tidak menjawab sama sekali. Sengaja TIDAK
# jatuh ke "/" saat body salah — itu justru meloloskan app rusak.
set -euo pipefail

IMAGE="${1:-}"
CONTAINER_PORT="${CONTAINER_PORT:-8000}"
HEALTH_ENDPOINT="${HEALTH_ENDPOINT:-}"
TUNGGU="${SMOKE_TIMEOUT:-30}"
NAMA="autore-smoke-$$"

log() { printf '\n==> [Image Smoke] %s\n' "$*"; }
gagal() { printf '\n[GAGAL] %s\n' "$*" >&2; exit 1; }

[[ -n "${IMAGE}" ]] || gagal "Pemakaian: ci-image-smoke.sh <image-ref> (env: CONTAINER_PORT, HEALTH_ENDPOINT, SMOKE_TIMEOUT)."
command -v docker >/dev/null 2>&1 || gagal "docker tidak ada di PATH."
docker image inspect "${IMAGE}" >/dev/null 2>&1 || gagal "Image ${IMAGE} tidak ada secara lokal; bangun dulu (stage 6)."

# Port sementara: ambil dari 8400-8499 (di luar range ledger app 8003-9000 dan
# range lingkungan 8300-8399) yang benar-benar belum dipakai listener mana pun.
port_kosong() {
  local p
  for p in $(seq 8400 8499); do
    if ! ss -lntH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${p}\$"; then
      printf '%s' "${p}"
      return 0
    fi
  done
  return 1
}
SMOKE_PORT="$(port_kosong)" || gagal "Tidak ada port kosong di 8400-8499 untuk smoke test image."

bersihkan() {
  docker rm -f "${NAMA}" >/dev/null 2>&1 || true
  return 0
}
trap bersihkan EXIT
trap 'gagal "Smoke image dihentikan (sinyal diterima)."' INT TERM

log "Menjalankan ${IMAGE} di port ${SMOKE_PORT} (container ${NAMA})"
# --rm tidak dipakai karena trap sudah membersihkan; container yang mati sendiri
# tetap harus bisa dibaca log-nya saat health gagal.
docker run -d --name "${NAMA}" \
  -p "127.0.0.1:${SMOKE_PORT}:${CONTAINER_PORT}" \
  "${IMAGE}" >/dev/null || gagal "docker run menolak image ${IMAGE} — image tidak bisa dijalankan sama sekali."

UTAMA="${HEALTH_ENDPOINT:-/}"
CADANGAN="/"

jawab_sehat() {
  local body
  if body="$(curl -fsS --max-time 2 "http://127.0.0.1:${SMOKE_PORT}${UTAMA}" 2>/dev/null)"; then
    [[ "${UTAMA}" == "/" ]] && return 0
    if printf '%s' "${body}" | python3 -c 'import json, sys; sys.exit(0 if str(json.load(sys.stdin).get("status", "")).lower() in ("ok", "up") else 1)' 2>/dev/null; then
      return 0
    fi
    return 2
  fi
  if [[ "${CADANGAN}" != "${UTAMA}" ]]; then
    curl -fsS --max-time 2 "http://127.0.0.1:${SMOKE_PORT}${CADANGAN}" >/dev/null 2>&1 && return 1
  fi
  return 3
}

log "Menunggu ${UTAMA} sehat, maksimal ${TUNGGU} detik"
kode=3
for _ in $(seq 1 "${TUNGGU}"); do
  # Container yang sudah mati tidak akan pernah sehat; berhenti lebih awal
  # daripada menunggu 30 detik penuh.
  if [[ -z "$(docker ps -q --filter "name=^${NAMA}$" 2>/dev/null)" ]]; then
    kode=4
    break
  fi
  set +e
  jawab_sehat
  kode=$?
  set -e
  [[ "${kode}" -eq 0 ]] && break
  sleep 1
done

if [[ "${kode}" -ne 0 ]]; then
  case "${kode}" in
    2) sebab="path ${UTAMA} menjawab, tetapi body-nya bukan JSON berstatus ok/UP" ;;
    1) sebab="hanya path cadangan ${CADANGAN} yang menjawab, ${UTAMA} tidak" ;;
    4) sebab="container berhenti sendiri sebelum health-nya siap" ;;
    *) sebab="tidak ada jawaban di ${UTAMA} selama ${TUNGGU} detik" ;;
  esac
  log "GAGAL: ${sebab}. 20 baris log terakhir:"
  docker logs --tail 20 "${NAMA}" 2>&1 || true
  gagal "Image ${IMAGE} tidak lolos smoke test, jadi tidak boleh didorong ke registry."
fi

log "LULUS: ${IMAGE} menjalankan ${UTAMA} dengan status sehat di port ${SMOKE_PORT}."
