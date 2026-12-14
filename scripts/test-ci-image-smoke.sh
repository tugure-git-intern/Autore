#!/usr/bin/env bash
# scripts/test-ci-image-smoke.sh — kontrak ci-image-smoke.sh tanpa Docker sungguhan.
#
# Yang diuji adalah keputusan lulus/gagal, bukan Docker: `docker` dan `curl`
# diganti fungsi palsu yang menjawab sesuai skenario. Tanpa ini, satu-satunya cara
# menguji gate adalah menunggu pipeline 10 menit.
#
# Jalankan: bash scripts/test-ci-image-smoke.sh
set -uo pipefail

SKRIP="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/ci-image-smoke.sh"
[[ -f "${SKRIP}" ]] || { echo "tidak menemukan ${SKRIP}" >&2; exit 1; }

lulus=0
gagal=0
cek() {
  local nama="$1" harap="$2" dapat="$3"
  if [[ "${harap}" == "${dapat}" ]]; then
    printf '  ok   %s\n' "${nama}"
    lulus=$((lulus + 1))
  else
    printf '  GAGAL %s (harap exit %s, dapat %s)\n' "${nama}" "${harap}" "${dapat}"
    gagal=$((gagal + 1))
  fi
}

# Setiap kasus dijalankan di subshell dengan PATH berisi shim docker/curl/ss.
jalankan() {
  local kasus="$1" health="$2" skenario="$3"
  local dir
  dir="$(mktemp -d)"
  mkdir -p "${dir}/bin"

  cat >"${dir}/bin/docker" <<'SHIM'
#!/usr/bin/env bash
case "$1" in
  image) exit 0 ;;
  run)
    name=""
    shift
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --name) name="$2"; shift 2 ;;
        *) shift ;;
      esac
    done
    echo "${name}" > "${SIM_DIR}/container"
    exit 0 ;;
  ps)
    # Skenario "mati": container langsung hilang.
    [[ "${SIM_SKENARIO}" == "mati" ]] && exit 0
    echo "abc123"; exit 0 ;;
  logs) echo "(log palsu)"; exit 0 ;;
  rm) exit 0 ;;
esac
exit 0
SHIM

  cat >"${dir}/bin/curl" <<'SHIM'
#!/usr/bin/env bash
url="${*: -1}"
case "${SIM_SKENARIO}" in
  sehat)   printf '{"status":"ok"}'; exit 0 ;;
  up)      printf '{"status":"UP"}'; exit 0 ;;
  down)    printf '{"status":"DOWN"}'; exit 0 ;;
  bukan)   printf '<html>ok</html>'; exit 0 ;;
  tidak)   [[ "${url}" == */health ]] && exit 22; printf 'halo'; exit 0 ;;
  kosong)  exit 22 ;;
esac
exit 22
SHIM

  cat >"${dir}/bin/ss" <<'SHIM'
#!/usr/bin/env bash
# Tidak ada listener: skrip harus memilih port 8400.
exit 0
SHIM

  chmod +x "${dir}/bin/"*
  (
    export PATH="${dir}/bin:${PATH}"
    export SIM_DIR="${dir}"
    export SIM_SKENARIO="${skenario}"
    export HEALTH_ENDPOINT="${health}"
    export CONTAINER_PORT=8000
    export SMOKE_TIMEOUT=3
    bash "${SKRIP}" "contoh:tag" >"${dir}/out.txt" 2>&1
  )
  local kode=$?
  echo "${kode}" >"${dir}/kode"
  kasus_dir="${dir}"
  return "${kode}"
}

echo "ci-image-smoke.sh — kontrak lulus/gagal"

jalankan "js" /health sehat;               cek "health ok diterima"             0 "$(cat "${kasus_dir}/kode")"
jalankan "js" /health up;                  cek "health UP (Spring) diterima"    0 "$(cat "${kasus_dir}/kode")"
jalankan "js" /health down;                cek "status DOWN ditolak"            1 "$(cat "${kasus_dir}/kode")"
jalankan "js" /health bukan;               cek "body bukan JSON ditolak"        1 "$(cat "${kasus_dir}/kode")"
jalankan "js" /health kosong;              cek "tidak ada jawaban ditolak"      1 "$(cat "${kasus_dir}/kode")"
jalankan "js" /health tidak;               cek "health mati, / hidup ditolak"   1 "$(cat "${kasus_dir}/kode")"
jalankan "js" /health mati;                cek "container mati ditolak"         1 "$(cat "${kasus_dir}/kode")"
jalankan "js" ""       sehat;              cek "tanpa HEALTH_ENDPOINT: / 2xx"   0 "$(cat "${kasus_dir}/kode")"

echo
if [[ "${gagal}" -eq 0 ]]; then
  printf 'LULUS: %d kasus\n' "${lulus}"
  exit 0
fi
printf 'GAGAL: %d dari %d kasus\n' "${gagal}" "$((lulus + gagal))"
exit 1
