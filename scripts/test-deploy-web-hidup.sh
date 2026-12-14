#!/usr/bin/env bash
# scripts/test-deploy-web-hidup.sh — kontrak `hidup()` di deploy-web.sh.
#
# Kenapa ada: dulu `hidup()` hanya memeriksa "ada yang menjawab di port". Build
# yang hijau tetapi kehilangan sebuah rute tetap menjawab, hanya dengan 404 —
# `/api/kerja` pernah persis begitu dan deploy tetap dinyatakan sukses.
#
# Tes menjalankan fungsi yang sama dengan `curl` palsu, tanpa Next.js dan tanpa
# systemd.
#
# Jalankan: bash scripts/test-deploy-web-hidup.sh
set -uo pipefail

DEPLOY="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/deploy-web.sh"
[[ -f "${DEPLOY}" ]] || { echo "tidak menemukan ${DEPLOY}" >&2; exit 1; }

lulus=0
gagal=0
cek() {
  if [[ "$2" == "$3" ]]; then
    printf '  ok   %s\n' "$1"; lulus=$((lulus + 1))
  else
    printf '  GAGAL %s (harap %s, dapat %s)\n' "$1" "$2" "$3"; gagal=$((gagal + 1))
  fi
}

# Ambil fungsi asli dari skrip, jangan salin: salinan akan menyimpang.
# `hidup`, `kode_http`, dan `alamat` di-source dengan curl/ss palsu.
ambil() {
  sed -n "/^kode_http()/,/^}/p;/^hidup()/,/^}/p;/^rute_rewrite()/,/^}/p;/^alamat()/,/^}/p" "$DEPLOY"
}

jalankan() {
  local skenario="$1" login="$2" rute="$3"
  local dir; dir="$(mktemp -d)"
  mkdir -p "${dir}/bin"

  cat >"${dir}/bin/curl" <<SHIM
#!/usr/bin/env bash
url="\${*: -1}"
case "\$url" in
  */login) echo -n "${login}" ;;
  *)       echo -n "${rute}" ;;
esac
SHIM

  cat >"${dir}/bin/ss" <<'SHIM'
#!/usr/bin/env bash
# Bentuk asli ss -ltnH: 4 kolom; alamat() mengambil kolom ke-4.
echo "LISTEN 0 511 192.168.0.89:9120 0.0.0.0:*"
SHIM

  chmod +x "${dir}/bin/"*
  (
    export PATH="${dir}/bin:${PATH}"
    export PORT=9120
    export SKENARIO="${skenario}"
    # rute_rewrite dipakai apa adanya, tapi sumbernya diganti daftar tetap.
    eval "$(ambil | sed '/^rute_rewrite()/,/^}/d')"
    rute_rewrite() {
      # Skenario "kosong": meniru grep yang tidak menemukan apa pun.
      [[ "${SKENARIO}" == "kosong" ]] && return 0
      printf '%s\n' /api/version /api/kerja
    }
    hidup
  ) >/dev/null 2>&1
  local kode=$?
  rm -rf "${dir}"
  echo "${kode}"
}

echo "deploy-web.sh — kontrak hidup()"

cek "semua sehat -> hidup"                    0 "$(jalankan "sehat"  200 401)"
cek "/login 307 (belum siap) -> tidak hidup"  1 "$(jalankan "login"  307 401)"
cek "/login 500 -> tidak hidup"               1 "$(jalankan "login"  500 401)"
cek "rute API 404 -> tidak hidup"             1 "$(jalankan "rute"   200 404)"
cek "rute API 0 (mati) -> tidak hidup"        1 "$(jalankan "rute"   200 000)"
cek "rute API 502 -> tidak hidup"             1 "$(jalankan "rute"   200 502)"
cek "rute API 401 (butuh sesi) -> hidup"      0 "$(jalankan "rute"   200 401)"
cek "rute API 307 -> hidup"                   0 "$(jalankan "rute"   200 307)"
cek "daftar rute kosong -> tidak hidup"       1 "$(jalankan "kosong" 200 401)"

echo
if [[ "${gagal}" -eq 0 ]]; then
  printf 'LULUS: %d kasus\n' "${lulus}"; exit 0
fi
printf 'GAGAL: %d dari %d kasus\n' "${gagal}" "$((lulus + gagal))"; exit 1
