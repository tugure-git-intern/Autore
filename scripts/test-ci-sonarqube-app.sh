#!/usr/bin/env bash
# scripts/test-ci-sonarqube-app.sh — kontrak gerbang SonarQube aplikasi (tanpa jaringan).
# Menjalankan ci-sonarqube-app.sh dengan stub docker/curl supaya pemilihan scanner,
# deteksi stack, dan penegakan ambang teruji tanpa SonarQube maupun Docker nyata.
set -uo pipefail

TARGET="${TARGET:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ci-sonarqube-app.sh}"
PASS=0
FAIL=0
ok() { echo "ok - $*"; PASS=$((PASS + 1)); }
not_ok() { echo "not ok - $*"; FAIL=$((FAIL + 1)); }

TMP="$(mktemp -d)"
# Stub docker/curl berjalan sebagai proses anak: tanpa export, ${TMP} kosong di sana
# dan catatan pemanggilan tidak pernah tertulis (uji jadi hijau palsu).
export TMP
trap 'rm -rf "${TMP}"' EXIT
mkdir -p "${TMP}/bin" "${TMP}/ws"
export PATH="${TMP}/bin:${PATH}"

# --- stub docker: catat pemanggilan, tulis report-task.txt, tandai mode (cli/dotnet) ---
cat > "${TMP}/bin/docker" <<'EOS'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${TMP}/docker.log"
ws="$(sed -n 's/.*-v \([^ ]*\):\/usr\/src.*/\1/p' <<< "$*")"
if [[ "$*" == *"sonarscanner begin"* || "$*" == *"dotnet-sonarscanner"* ]]; then
  echo dotnet >> "${TMP}/mode.log"
else
  echo cli >> "${TMP}/mode.log"
fi
mkdir -p "${ws}/.scannerwork"
printf 'ceTaskId=uji\n' > "${ws}/.scannerwork/report-task.txt"
exit 0
EOS

# --- stub curl: balasan SonarQube per skenario (SONAR_SKENARIO) ---
cat > "${TMP}/bin/curl" <<'EOS'
#!/usr/bin/env bash
# Gate mengirim token + URL lewat stdin config (`curl --config -`), bukan argv,
# supaya token tidak pernah muncul di daftar proses. Stub ini menirunya.
cfg="$(cat)"
case "${cfg}" in
  *api/languages/list*) printf '{"languages":[{"key":"%s"}]}' "${SONAR_BAHASA:-cs}" ;;
  *api/ce/task*) printf '{"task":{"status":"SUCCESS"}}' ;;
  *api/measures/component*) printf '%s' "${SONAR_MEASURES}" ;;
  *) printf '{}' ;;
esac
EOS
chmod +x "${TMP}/bin/docker" "${TMP}/bin/curl"

jalankan() {  # jalankan <nama-uji> <ws> ; stdout/err ke log, status ke $STATUS
  WORKSPACE="$2" SONAR_PROJECT_KEY=uji-app SONAR_TOKEN=rahasia \
    bash "${TARGET}" >"${TMP}/out.log" 2>&1
  STATUS=$?
}

bersih() { rm -rf "${TMP}/ws" "${TMP}/docker.log" "${TMP}/mode.log"; mkdir -p "${TMP}/ws"; }

# 1. Preflight bahasa gagal -> build harus gagal, bukan lolos diam-diam.
bersih
touch "${TMP}/ws/main.py"
SONAR_BAHASA=rust SONAR_MEASURES='{}' jalankan "python tanpa analizer" "${TMP}/ws"
if [[ "${STATUS}" -ne 0 ]] && grep -q "tidak punya analizer" "${TMP}/out.log"; then
  ok "analizer tidak ada di server -> gagal"
else
  not_ok "analizer tidak ada di server seharusnya gagal (status=${STATUS})"
fi

# 2. Python: pakai SonarScanner CLI + projectKey diteruskan.
bersih
touch "${TMP}/ws/main.py"
SONAR_BAHASA=py \
  SONAR_MEASURES='{"component":{"measures":[{"metric":"ncloc","value":"120"},{"metric":"duplicated_lines_density","value":"1.2"}]}}' \
  jalankan "python" "${TMP}/ws"
if grep -q "sonar-scanner-cli" "${TMP}/docker.log" && grep -q "sonar.projectKey=uji-app" "${TMP}/docker.log"; then
  ok "python memakai SonarScanner CLI dengan projectKey benar"
else
  not_ok "python tidak memakai SonarScanner CLI/projectKey (lihat ${TMP}/docker.log)"
fi

# 3. .NET: SDK mengikuti TargetFramework + scanner .NET dipakai (bukan CLI scanner).
bersih
printf '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>' \
  > "${TMP}/ws/Api.csproj"
SONAR_BAHASA=cs SONAR_MEASURES='{"component":{"measures":[{"metric":"ncloc","value":"42"},{"metric":"bugs","value":"0"}]}}' \
  jalankan "dotnet" "${TMP}/ws"
if grep -q "mcr.microsoft.com/dotnet/sdk:8.0" "${TMP}/docker.log" && grep -q "sonarscanner" "${TMP}/docker.log"; then
  ok ".NET memakai sdk:8.0 dari TargetFramework + dotnet-sonarscanner"
else
  not_ok ".NET tidak memakai SDK/scanner yang benar (lihat ${TMP}/docker.log)"
fi

# 4. Java: dilewati jujur (penanda), exit 0, tidak mengklaim dipindai.
bersih
touch "${TMP}/ws/pom.xml"
SONAR_MEASURES='{}' jalankan "java" "${TMP}/ws"
if [[ "${STATUS}" -eq 0 && -f "${TMP}/ws/.sonar-app-skip" ]] \
   && grep -q "Java" "${TMP}/ws/.sonar-app-skip" && [[ ! -s "${TMP}/docker.log" ]]; then
  ok "java dilewati dengan penanda .sonar-app-skip tanpa memanggil docker"
else
  not_ok "java tidak dilewati dengan benar (status=${STATUS})"
fi

# 4b. PHP: composer.json menang atas package.json (repo PHP sering punya
# package.json untuk aset frontend) dan analizer 'php' dipakai lewat CLI scanner.
bersih
mkdir -p "${TMP}/ws/public"
printf '<?php echo 1;' > "${TMP}/ws/public/index.php"
printf '{"name":"a/b"}' > "${TMP}/ws/composer.json"
printf '{}' > "${TMP}/ws/package.json"
SONAR_BAHASA=php \
  SONAR_MEASURES='{"component":{"measures":[{"metric":"ncloc","value":"30"},{"metric":"bugs","value":"0"}]}}' \
  jalankan "php" "${TMP}/ws"
if [[ "${STATUS}" -eq 0 ]] \
   && grep -q "Stack terdeteksi: php" "${TMP}/out.log" \
   && grep -q "sonar-scanner-cli" "${TMP}/docker.log"; then
  ok "php terdeteksi dari composer.json dan memakai SonarScanner CLI"
else
  not_ok "php tidak terdeteksi/dipindai dengan benar (status=${STATUS}, lihat ${TMP}/out.log)"
fi

# 4c. vendor/ bukan penanda stack: repo tanpa penanda tetap 'tidak-dikenal'.
bersih
mkdir -p "${TMP}/ws/vendor"
printf '<?php echo 1;' > "${TMP}/ws/vendor/x.php"
SONAR_MEASURES='{}' jalankan "vendor" "${TMP}/ws"
if grep -q "Stack terdeteksi: tidak-dikenal" "${TMP}/out.log"; then
  ok "vendor/ tidak memicu deteksi php"
else
  not_ok "vendor/ memicu deteksi yang salah (lihat ${TMP}/out.log)"
fi

# 5. Bug > 0 -> ambang gagal.
bersih
touch "${TMP}/ws/main.py"
SONAR_BAHASA=py SONAR_MEASURES='{"component":{"measures":[{"metric":"ncloc","value":"10"},{"metric":"bugs","value":"2"}]}}' \
  jalankan "bug" "${TMP}/ws"
if [[ "${STATUS}" -ne 0 ]] && grep -q "AMBANG GAGAL: bug: 2" "${TMP}/out.log"; then
  ok "bug > 0 menggagalkan gerbang"
else
  not_ok "bug > 0 seharusnya gagal (status=${STATUS})"
fi

# 6. Analisis kosong (ncloc=0) -> gagal, bukan lulus palsu.
bersih
touch "${TMP}/ws/main.py"
SONAR_BAHASA=py SONAR_MEASURES='{"component":{"measures":[{"metric":"ncloc","value":"0"}]}}' \
  jalankan "kosong" "${TMP}/ws"
if [[ "${STATUS}" -ne 0 ]] && grep -q "analisis kosong" "${TMP}/out.log"; then
  ok "ncloc=0 dianggap gagal (analisis kosong)"
else
  not_ok "ncloc=0 seharusnya gagal (status=${STATUS})"
fi

# 7. Duplikasi melewati ambang -> gagal; di bawah ambang -> lulus.
bersih
touch "${TMP}/ws/main.py"
SONAR_BAHASA=py SONAR_MEASURES='{"component":{"measures":[{"metric":"ncloc","value":"10"},{"metric":"duplicated_lines_density","value":"9.5"}]}}' \
  jalankan "duplikasi" "${TMP}/ws"
dup_gagal="${STATUS}"
SONAR_BAHASA=py SONAR_MEASURES='{"component":{"measures":[{"metric":"ncloc","value":"10"},{"metric":"duplicated_lines_density","value":"0.4"}]}}' \
  jalankan "duplikasi lulus" "${TMP}/ws"
if [[ "${dup_gagal}" -ne 0 && "${STATUS}" -eq 0 ]]; then
  ok "ambang duplikasi membedakan 9.5% (gagal) dan 0.4% (lulus)"
else
  not_ok "ambang duplikasi tidak konsisten (9.5%=${dup_gagal}, 0.4%=${STATUS})"
fi

# 8. Token kosong -> gagal cepat, bukan analisis anonim yang tak terverifikasi.
bersih
touch "${TMP}/ws/main.py"
WORKSPACE="${TMP}/ws" SONAR_PROJECT_KEY=uji-app SONAR_TOKEN= bash "${TARGET}" >"${TMP}/out.log" 2>&1
if [[ $? -ne 0 ]] && grep -q "SONAR_TOKEN kosong" "${TMP}/out.log"; then
  ok "token kosong gagal cepat"
else
  not_ok "token kosong seharusnya gagal cepat"
fi

echo "======"
echo "PASS=${PASS} FAIL=${FAIL}"
[[ "${FAIL}" -eq 0 ]] || exit 1
echo "OK: semua kasus kontrak ci-sonarqube-app.sh lulus."
