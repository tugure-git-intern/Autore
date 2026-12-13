#!/usr/bin/env bash
# scripts/ci-sonarqube-app.sh — SonarQube SAST untuk repo APLIKASI (non-Rust).
#
# Stage 4 (`ci-sonarqube-gate.sh`) hanya berlaku untuk repo Rust (Autore sendiri).
# Sebelum skrip ini ada, repo aplikasi (Python, Node, Go, .NET) tidak pernah dipindai
# kode sama sekali, padahal ringkasan build tetap menulis "9/9 gerbang lolos
# (... SonarQube ...)". Skrip ini menutup celah itu: satu analisis per build aplikasi.
#
# Ambang batas yang ditegakkan: BUG, VULNERABILITY, dan DUPLIKASI.
# COVERAGE SENGAJA TIDAK DITEGAKKAN: aplikasi belum mengirim data coverage, dan gerbang
# yang merah karena alat ukurnya belum dipasang akan diabaikan orang. Menaikkannya cukup
# menambah cek di blok python3 di bawah — alurnya tidak perlu dibongkar.
#
# Stack didukung: .NET, Go, Python, Node. Java belum (butuh Maven/Gradle menyuplai
# sonar.java.binaries) dan ditulis "DILEWATI" + penanda .sonar-app-skip, bukan diklaim lolos.
set -euo pipefail

WORKSPACE="${WORKSPACE:-$(pwd)}"
SONAR_HOST_URL="${SONAR_HOST_URL:-http://127.0.0.1:9000}"
SONAR_PROJECT_KEY="${SONAR_PROJECT_KEY:-}"
SONAR_TOKEN="${SONAR_TOKEN:-}"
SONAR_SCANNER_IMAGE="${SONAR_SCANNER_IMAGE:-sonarsource/sonar-scanner-cli:12.3.0.4285_8.1.0@sha256:47956b669bf486bdad919e1cbd0533223515aa0b6d1d31763e5a3754942df6d7}"
DOTNET_SDK_IMAGE="${DOTNET_SDK_IMAGE:-}"
CE_TASK_TIMEOUT="${CE_TASK_TIMEOUT:-300}"
AMBANG_DUPLIKASI="${AMBANG_DUPLIKASI:-3.0}"

log() { printf '\n==> [SonarQube App] %s\n' "$*"; }

# Stack belum didukung = keluar 0 + penanda. Pipeline melaporkannya "dilewati" —
# bukan gagal palsu (repo bersalah padahal bukan), bukan lolos palsu (mengaku dipindai).
lewati() {
  printf 'DILEWATI: %s\n' "$*"
  printf '%s\n' "$*" > "${WORKSPACE}/.sonar-app-skip"
  exit 0
}

# Token lewat stdin config, tidak pernah di argv: konsol Jenkins read-only dan terekam.
sonar_api_get() {
  local endpoint="$1"
  printf 'header = "Authorization: Bearer %s"\nurl = "%s%s"\n' \
    "${SONAR_TOKEN}" "${SONAR_HOST_URL}" "${endpoint}" | curl -fsS --max-time 20 --config -
}

rm -f "${WORKSPACE}/.sonar-app-skip"
[[ -n "${SONAR_PROJECT_KEY}" ]] || { echo "ERROR: SONAR_PROJECT_KEY kosong" >&2; exit 1; }
[[ -n "${SONAR_TOKEN}" ]] || { echo "ERROR: SONAR_TOKEN kosong" >&2; exit 1; }

# Urutan sengaja: .NET dulu (penanda paling spesifik), baru Go, Python, PHP, Node,
# terakhir Java.
deteksi_stack() {
  local p="${WORKSPACE}"
  if find "${p}" -maxdepth 4 \( -name '*.csproj' -o -name '*.fsproj' -o -name '*.sln' \) \
       -not -path '*/obj/*' -not -path '*/bin/*' -print -quit 2>/dev/null | grep -q .; then
    echo dotnet; return
  fi
  if [[ -f "${p}/go.mod" ]] || find "${p}" -maxdepth 2 -name '*.go' -print -quit 2>/dev/null | grep -q .; then
    echo go; return
  fi
  if [[ -f "${p}/pyproject.toml" || -f "${p}/requirements.txt" || -f "${p}/setup.py" ]] \
     || find "${p}" -maxdepth 2 -name '*.py' -print -quit 2>/dev/null | grep -q .; then
    echo python; return
  fi
  if [[ -f "${p}/composer.json" ]] || find "${p}" -maxdepth 3 -name '*.php' \
       -not -path '*/vendor/*' -print -quit 2>/dev/null | grep -q .; then
    echo php; return
  fi
  if [[ -f "${p}/package.json" ]] \
     || find "${p}" -maxdepth 3 -name 'package.json' -not -path '*/node_modules/*' -print -quit 2>/dev/null | grep -q .; then
    echo node; return
  fi
  if [[ -f "${p}/pom.xml" || -f "${p}/build.gradle" || -f "${p}/build.gradle.kts" ]]; then
    echo java; return
  fi
  echo tidak-dikenal
}

STACK="$(deteksi_stack)"
log "Stack terdeteksi: ${STACK}"

case "${STACK}" in
  dotnet) BUTUH='cs'; BAHASA='C#' ;;
  go) BUTUH='go'; BAHASA='Go' ;;
  python) BUTUH='py'; BAHASA='Python' ;;
  node) BUTUH='js'; BAHASA='JavaScript/TypeScript' ;;
  php) BUTUH='php'; BAHASA='PHP' ;;
  java) lewati "stack Java belum didukung (butuh Maven/Gradle untuk sonar.java.binaries)" ;;
  *) lewati "stack '${STACK}' belum didukung gerbang SonarQube aplikasi" ;;
esac

log "1/4: Preflight analizer ${BAHASA} ('${BUTUH}') di SonarQube..."
LANG_JSON="$(sonar_api_get '/api/languages/list')"
if ! grep -q "\"key\":\"${BUTUH}\"" <<< "${LANG_JSON}"; then
  echo "ERROR: server SonarQube (${SONAR_HOST_URL}) tidak punya analizer '${BUTUH}' (${BAHASA})" >&2
  exit 1
fi
log "Preflight LULUS: analizer '${BUTUH}' terdaftar di server (belum bukti analisis)."

analisis_dotnet() {
  local proyek target sdk
  proyek="$(find "${WORKSPACE}" -maxdepth 4 \( -name '*.sln' -o -name '*.csproj' \) \
            -not -path '*/obj/*' -not -path '*/bin/*' | sort | head -1)"
  [[ -n "${proyek}" ]] || { echo "ERROR: tidak menemukan .sln/.csproj" >&2; exit 1; }
  # SDK mengikuti TargetFramework proyek (net8.0 -> sdk:8.0); lini versi lain tetap hak pemilik repo.
  target="$(grep -hoE '<TargetFrameworks?>[^<]+' \
            $(find "${WORKSPACE}" -maxdepth 4 -name '*.csproj' -not -path '*/obj/*') 2>/dev/null \
            | sed -E 's/.*>//' | grep -oE 'net[0-9]+' | head -1 | tr -d 'net')"
  sdk="${DOTNET_SDK_IMAGE:-mcr.microsoft.com/dotnet/sdk:${target:-8}.0}"
  log "2/4: dotnet-sonarscanner + build Release di ${sdk} (proyek ${proyek#"${WORKSPACE}/"})..."
  # Token dikirim sebagai env dan hanya di-expand DI DALAM container; argv di host tidak
  # pernah memuat nilainya (argv host terekam di daftar proses & konsol).
  #
  # --user 0:0 disengaja: sebagai uid non-root, .NET CLI gagal pada perintah dotnet KEDUA
  # di container ini ("System.IO.IOException: ... 'NuGet-Migrations'" saat mutex migrasi
  # NuGet dibuat). Diuji di mesin ini: non-root gagal konsisten, termasuk dengan seccomp
  # unconfined, apparmor unconfined, ipc=host, dan HOME/DOTNET_CLI_HOME/TMPDIR di volume.
  # Sebabnya di luar kendali gate, jadi gate memakai root DI DALAM container ini saja, lalu
  # menyerahkan kembali kepemilikan berkas ke pemakai agent (chown di akhir) supaya langkah
  # berikutnya (docker build, pembersihan workspace) tetap bisa membaca/menghapusnya.
  docker run --rm --network host --user 0:0 \
    -e HOME=/tmp -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e DOTNET_NOLOGO=1 -e NUGET_PACKAGES=/tmp/nuget \
    -e SONAR_HOST_URL="${SONAR_HOST_URL}" -e SONAR_TOKEN -e SONAR_PROJECT_KEY="${SONAR_PROJECT_KEY}" \
    -e AGENT_UID="$(id -u)" -e AGENT_GID="$(id -g)" \
    -v "${WORKSPACE}:/usr/src" -w /usr/src \
    "${sdk}" bash -c '
set -euo pipefail
export PATH="${PATH}:/tmp/.dotnet/tools"
sasaran="$(ls -1 *.sln 2>/dev/null | head -1 || true)"
if [ -z "${sasaran}" ]; then sasaran="$(ls -1 *.csproj 2>/dev/null | head -1 || true)"; fi
if [ -z "${sasaran}" ]; then
  sasaran="$(find . -maxdepth 4 -name "*.csproj" -not -path "*/obj/*" | head -1)"
fi
[[ -n "${sasaran}" ]] || { echo "ERROR: tidak ada .sln/.csproj di dalam container" >&2; exit 1; }
# Scanner 10.x butuh runtime .NET 8+; SDK lama (6/7) dipasangkan versi 9.x.
dotnet tool install --global dotnet-sonarscanner >/dev/null 2>&1 \
  || dotnet tool install --global dotnet-sonarscanner --version 9.* >/dev/null
dotnet sonarscanner begin /k:"${SONAR_PROJECT_KEY}" /n:"${SONAR_PROJECT_KEY}" \
  /d:sonar.host.url="${SONAR_HOST_URL}" /d:sonar.token="${SONAR_TOKEN}" \
  /d:sonar.exclusions="**/bin/**,**/obj/**,**/node_modules/**"
dotnet build "${sasaran}" -c Release --nologo
dotnet sonarscanner end /d:sonar.token="${SONAR_TOKEN}"
# Kembalikan kepemilikan (bin/obj hasil build) ke pemakai agent Jenkins.
chown -R "${AGENT_UID}:${AGENT_GID}" /usr/src/bin /usr/src/obj 2>/dev/null || true
chown -R "${AGENT_UID}:${AGENT_GID}" /usr/src 2>/dev/null || true
'
}

analisis_cli_scanner() {
  local -a tambahan=()
  if [[ "${STACK}" == "node" && -f "${WORKSPACE}/coverage/lcov.info" ]]; then
    tambahan+=(-Dsonar.javascript.lcov.reportPaths=coverage/lcov.info)
  fi
  log "2/4: SonarScanner CLI di ${SONAR_SCANNER_IMAGE%%@*}..."
  docker run --rm --network host --user "$(id -u):$(id -g)" \
    -e SONAR_HOST_URL="${SONAR_HOST_URL}" \
    -e SONAR_TOKEN \
    -e SONAR_USER_HOME="/tmp/sonar-user-home-$(id -u)" \
    -v "${WORKSPACE}:/usr/src" -w /usr/src \
    "${SONAR_SCANNER_IMAGE}" \
    -Dsonar.projectKey="${SONAR_PROJECT_KEY}" \
    -Dsonar.projectName="${SONAR_PROJECT_KEY}" \
    -Dsonar.sources="." \
    -Dsonar.working.directory=/usr/src/.scannerwork \
    -Dsonar.exclusions="**/node_modules/**,**/.next/**,**/dist/**,**/build/**,**/vendor/**,**/__pycache__/**,**/.venv/**,**/site-packages/**" \
    "${tambahan[@]}"
}

if [[ "${STACK}" == "dotnet" ]]; then
  analisis_dotnet
else
  analisis_cli_scanner
fi

log "3/4: Menunggu Compute Engine task selesai..."
REPORT_TASK="$(find "${WORKSPACE}" \( -path '*scannerwork/report-task.txt' -o -path '*/.sonarqube/*report-task.txt' \) 2>/dev/null | head -1)"
[[ -n "${REPORT_TASK}" && -f "${REPORT_TASK}" ]] || { echo "ERROR: report-task.txt tidak ada setelah analisis" >&2; exit 1; }
CE_TASK_ID="$(grep -E '^ceTaskId=' "${REPORT_TASK}" | cut -d= -f2 | tr -d '\r\n')"
[[ -n "${CE_TASK_ID}" ]] || { echo "ERROR: ceTaskId tidak ada di ${REPORT_TASK}" >&2; exit 1; }

mulai="$(date +%s)"
while true; do
  TASK_RESP="$(sonar_api_get "/api/ce/task?id=${CE_TASK_ID}")"
  STATUS="$(python3 -c "import sys,json;print(json.loads(sys.stdin.read()).get('task',{}).get('status',''))" <<< "${TASK_RESP}")"
  if [[ "${STATUS}" == "SUCCESS" ]]; then
    log "Analisis selesai diproses server (ceTaskId=${CE_TASK_ID})."
    break
  fi
  if [[ "${STATUS}" == "FAILED" || "${STATUS}" == "CANCELED" ]]; then
    echo "ERROR: Compute Engine task ${CE_TASK_ID} berstatus '${STATUS}'" >&2
    exit 1
  fi
  if (( $(date +%s) - mulai > CE_TASK_TIMEOUT )); then
    echo "ERROR: timeout (> ${CE_TASK_TIMEOUT}s) menunggu CE task ${CE_TASK_ID}" >&2
    exit 1
  fi
  sleep 2
done

log "4/4: Menegakkan ambang batas aplikasi (bug, vulnerability, duplikasi)..."
MEASURES="$(sonar_api_get "/api/measures/component?component=${SONAR_PROJECT_KEY}&metricKeys=ncloc,bugs,vulnerabilities,code_smells,security_hotspots,duplicated_lines_density,software_quality_security_issues,software_quality_reliability_issues,software_quality_maintainability_issues")"

python3 - "${MEASURES}" "${AMBANG_DUPLIKASI}" "${SONAR_PROJECT_KEY}" <<'PY'
import json
import sys

data = json.loads(sys.argv[1])
ambang = float(sys.argv[2])
kunci = sys.argv[3]
nilai = {m["metric"]: m.get("value") for m in data.get("component", {}).get("measures", [])}


def angka(nama):
    try:
        return float(nilai[nama])
    except (KeyError, TypeError, ValueError):
        return None


ncloc = angka("ncloc") or 0.0
bug = angka("bugs")
vuln = angka("vulnerabilities")
hotspot = angka("security_hotspots")
smell = angka("code_smells")
dup = angka("duplicated_lines_density")
sq_sec = angka("software_quality_security_issues")
sq_rel = angka("software_quality_reliability_issues")
sq_maint = angka("software_quality_maintainability_issues")

print(f"ncloc (baris kode teranalisis) : {ncloc:.0f}")
for nama, v in (
    ("bugs", bug),
    ("vulnerabilities", vuln),
    ("security_hotspots (info)", hotspot),
    ("code_smells (info)", smell),
    ("duplicated_lines_density %", dup),
    ("software_quality_security_issues", sq_sec),
    ("software_quality_reliability_issues", sq_rel),
    ("software_quality_maintainability_issues (info)", sq_maint),
):
    if v is not None:
        print(f"{nama:<45}: {v:.1f}")

gagal = []
if ncloc <= 0:
    gagal.append("tidak ada baris kode yang teranalisis (ncloc=0) — analisis kosong, bukan lulus")
for nama, v in (("bug", bug), ("vulnerability", vuln)):
    if v is not None and v > 0:
        gagal.append(f"{nama}: {v:.0f} temuan")
if sq_sec is not None and sq_sec > 0:
    gagal.append(f"isu keamanan (software quality security): {sq_sec:.0f}")
if sq_rel is not None and sq_rel > 0:
    gagal.append(f"isu reliabilitas (software quality reliability): {sq_rel:.0f}")
if dup is not None and dup > ambang:
    gagal.append(f"duplikasi {dup:.1f}% melewati ambang {ambang:.1f}%")

if gagal:
    print("")
    for g in gagal:
        print(f"AMBANG GAGAL: {g}")
    sys.exit(1)

print(f"\nAMBANG LULUS: tidak ada bug/vulnerability, duplikasi di bawah {ambang:.1f}%.")
print(f"Catatan: coverage belum ditegakkan (opsi A) — data coverage belum dikirim aplikasi.")
print(f"Dasbor: {sys.argv[3]} di server SonarQube (lihat /dashboard?id={kunci})")
PY
