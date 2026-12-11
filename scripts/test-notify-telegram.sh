#!/usr/bin/env bash
# scripts/test-notify-telegram.sh — kontrak laporan audit Telegram.
# Dua hal yang pernah salah dan mahal: (1) klaim "9/9 gerbang lolos (… SonarQube …)"
# padahal gerbangnya di-skip, (2) baris "Binary SHA musl" muncul di build aplikasi.
# Tes ini menjalankan skrip dengan TELEGRAM_* kosong (payload dicetak, tidak dikirim).
set -uo pipefail

TARGET="${TARGET:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/notify-telegram.sh}"
PASS=0
FAIL=0
ok() { echo "ok - $*"; PASS=$((PASS + 1)); }
not_ok() { echo "not ok - $*"; FAIL=$((FAIL + 1)); }

# Hanya payload Telegram yang diuji: blok audit konsol SELALU memuat baris
# "Binary SHA-256" (jejak audit), jadi grep terhadap luaran mentah selalu cocok.
payload() {
  sed -n '/PAYLOAD HTML TELEGRAM/,/^====================/p' <<< "$1"
}

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

jalankan() {
  local ws="$1"; shift
  env -u TELEGRAM_BOT_TOKEN -u TELEGRAM_CHAT_ID \
    WORKSPACE="${ws}" BUILD_STATUS=SUCCESS APP_NAME=uji APP_PORT=8080 DEPLOY_PORT=8300 \
    BUILD_NUMBER=7 GIT_BRANCH=origin/main FULL_GIT_COMMIT=deadbeefcafe \
    "$@" bash "${TARGET}"
}

# --- build aplikasi: ada SBOM + SHA256SUMS (checksum SBOM), TIDAK ada binary musl ---
WS_APP="${TMP}/app"; mkdir -p "${WS_APP}/dist"
echo '{"bomFormat":"CycloneDX"}' > "${WS_APP}/dist/sbom.cdx.json"
( cd "${WS_APP}/dist" && sha256sum sbom.cdx.json > SHA256SUMS )
luaran="$(payload "$(jalankan "${WS_APP}" GATE_RINGKAS='7/7 gerbang berlaku lolos · digest x · dilewati: Clippy musl (hanya repo Rust)')")"

if grep -q "Binary SHA" <<< "${luaran}"; then
  not_ok "build aplikasi tanpa binary musl tidak boleh menulis baris Binary SHA"
else
  ok "build aplikasi tanpa binary musl: baris Binary SHA tidak ada"
fi
if grep -q "7/7 gerbang berlaku lolos" <<< "${luaran}"; then
  ok "ringkasan gerbang dari pipeline dipakai apa adanya (termasuk daftar dilewati)"
else
  not_ok "ringkasan GATE_RINGKAS tidak muncul di laporan"
fi

# --- build Rust: ada binary musl -> baris Binary SHA wajib muncul ---
WS_RUST="${TMP}/rust"; mkdir -p "${WS_RUST}/dist"
printf 'MZbinary' > "${WS_RUST}/dist/autore-linux-x86_64-musl"
( cd "${WS_RUST}/dist" && sha256sum autore-linux-x86_64-musl > SHA256SUMS )
luaran="$(payload "$(jalankan "${WS_RUST}" GATE_RINGKAS='9/9 gerbang berlaku lolos · digest y')")"

if grep -q "Binary SHA" <<< "${luaran}"; then
  ok "build Rust dengan binary musl: baris Binary SHA ada"
else
  not_ok "build Rust seharusnya menampilkan baris Binary SHA"
fi

# --- pipeline lama tanpa GATE_RINGKAS: jatuh ke teks cadangan, bukan kosong ---
luaran="$(payload "$(jalankan "${WS_APP}")")"
if grep -q "9/9 gerbang lolos" <<< "${luaran}"; then
  ok "tanpa GATE_RINGKAS, laporan memakai teks cadangan (pipeline lama)"
else
  not_ok "teks cadangan gerbang hilang saat GATE_RINGKAS kosong"
fi

echo "======"
echo "PASS=${PASS} FAIL=${FAIL}"
[[ "${FAIL}" -eq 0 ]] || exit 1
echo "OK: kontrak notify-telegram.sh lulus."