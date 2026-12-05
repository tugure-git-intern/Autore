#!/usr/bin/env bash
# Test hermetik: build rutin TIDAK boleh menulis ke GitHub Releases.
#
# Dulu ci-nexus-publish.sh memanggil publish-release.sh di setiap build. Langkah
# itu menghapus aset lama lebih dulu, lalu unggahan barunya gagal (DELETE menjawab
# 204 tanpa badan -> JSONDecodeError), sehingga SHA256SUMS lenyap dan semua
# `autore update` gagal 404 pada v0.6.32 dan v0.6.33.
#
# Yang dijaga sekarang:
#   1. publish-release.sh tidak pernah dipanggil dari pipeline (tidak ada tulisan).
#   2. cek-rilis.sh dipanggil sebagai pemeriksaan hanya-baca.
#   3. Kalau pemeriksaan itu gagal, build tetap hijau (hanya peringatan).
#   4. Pemeriksa dijalankan dari salinan admin-installed, bukan dari checkout
#      yang dibangun (stage ini memegang kredensial Nexus).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRIPT="$ROOT/scripts/ci-nexus-publish.sh"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

gagal() { echo "GAGAL: $*" >&2; exit 1; }

# ------------------------------------------------------------------ 1. statis
if grep -q '"\${WORKSPACE}/scripts/publish-release.sh"' "$SCRIPT"; then
  gagal "ci-nexus-publish.sh masih memanggil publish-release.sh (build rutin menulis rilis)"
fi
grep -q 'cek-rilis.sh' "$SCRIPT" || gagal "ci-nexus-publish.sh tidak memeriksa kelengkapan rilis"

# --------------------------------------------------------------- 2. jalankan
DIGEST="sha256:$(printf 'a%.0s' {1..64})"
mkdir -p "$SCRATCH/bin" "$SCRATCH/cli" "$SCRATCH/scripts" "$SCRATCH/dist"

cat > "$SCRATCH/cli/Cargo.toml" <<'EOF'
[package]
name = "autore"
version = "0.0.0"
EOF

# Kalau sampai dipanggil, penanda ini muncul di keluaran.
cat > "$SCRATCH/scripts/publish-release.sh" <<'EOF'
#!/usr/bin/env bash
echo "PANGGILAN_TERLARANG: publish-release.sh dijalankan dari pipeline" >&2
exit 1
EOF
chmod +x "$SCRATCH/scripts/publish-release.sh"

# Salinan di checkout = jebakan: kalau dieksekusi, penandanya muncul.
cat > "$SCRATCH/scripts/cek-rilis.sh" <<'EOF'
#!/usr/bin/env bash
echo "PANGGILAN_TERLARANG: cek-rilis.sh dari checkout dieksekusi"
exit 0
EOF
chmod +x "$SCRATCH/scripts/cek-rilis.sh"

# Salinan admin-installed: ini yang harus dipakai.
mkdir -p "$SCRATCH/lib"
cat > "$SCRATCH/lib/cek-rilis.sh" <<'EOF'
#!/usr/bin/env bash
echo "cek-rilis palsu: rilis belum lengkap"
exit 1
EOF
chmod +x "$SCRATCH/lib/cek-rilis.sh"

cat > "$SCRATCH/bin/docker" <<STUBEOF
#!/usr/bin/env bash
case "\$1" in
  login) exit 0 ;;
  push) exit 0 ;;
  image) printf '127.0.0.1:5000/test-autore-dummy@${DIGEST}\n' ;;
esac
exit 0
STUBEOF

cat > "$SCRATCH/bin/curl" <<STUBEOF
#!/usr/bin/env bash
for arg in "\$@"; do
  case "\$arg" in
    HEAD) echo "Docker-Content-Digest: ${DIGEST}"; exit 0 ;;
    --upload-file) exit 0 ;;
  esac
done
printf '{"storage":{"writePolicy":"ALLOW_ONCE"}}'
STUBEOF
chmod +x "$SCRATCH/bin/docker" "$SCRATCH/bin/curl"

printf 'dummy\n' > "$SCRATCH/dist/SHA256SUMS"
printf 'dummy\n' > "$SCRATCH/dist/sbom.cdx.json"

export PATH="$SCRATCH/bin:$PATH"
export APP_NAME=test-autore-dummy
export BUILD_NUMBER=1
export GIT_COMMIT=0123456789abcdef0123456789abcdef01234567
export NEXUS_USER=test
export NEXUS_PASS=test
export NEXUS_DOCKER_REGISTRY=127.0.0.1:5000
export NEXUS_API_URL=http://127.0.0.1:8082
export NEXUS_RAW_URL=http://127.0.0.1:8082/repository/autore-releases
export WORKSPACE="$SCRATCH"
export AUTORE_CI_LIB_DIR="$SCRATCH/lib"

set +e
bash "$SCRIPT" > "$SCRATCH/out.txt" 2>&1
rc=$?
set -e

(( rc == 0 )) || { cat "$SCRATCH/out.txt" >&2; gagal "pipeline harus tetap hijau saat pemeriksaan rilis gagal (exit $rc)"; }
if grep -q 'PANGGILAN_TERLARANG' "$SCRATCH/out.txt"; then
  cat "$SCRATCH/out.txt" >&2
  gagal "publish-release.sh masih dipanggil dari pipeline"
fi
grep -q 'PERINGATAN: rilis GitHub belum lengkap' "$SCRATCH/out.txt" \
  || { cat "$SCRATCH/out.txt" >&2; gagal "peringatan kelengkapan rilis tidak muncul"; }
if grep -q 'PANGGILAN_TERLARANG' "$SCRATCH/out.txt"; then
  cat "$SCRATCH/out.txt" >&2
  gagal "cek-rilis.sh dari checkout dieksekusi di stage berkredensial"
fi

echo "LULUS: pipeline tidak menulis rilis GitHub dan hanya memperingatkan bila belum lengkap"
