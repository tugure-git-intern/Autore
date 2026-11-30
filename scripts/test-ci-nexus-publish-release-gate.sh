#!/usr/bin/env bash
# Test hermetik: kalau publish-release.sh gagal, pipeline harus ikut gagal.
# Dulu pemanggilannya memakai `|| true`, jadi rilis GitHub tanpa SHA256SUMS
# tetap tercatat sebagai build hijau.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRIPT="$ROOT/scripts/ci-nexus-publish.sh"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

DIGEST="sha256:$(printf 'a%.0s' {1..64})"
mkdir -p "$SCRATCH/bin" "$SCRATCH/cli" "$SCRATCH/scripts" "$SCRATCH/dist"

cat > "$SCRATCH/cli/Cargo.toml" <<'EOF'
[package]
name = "autore"
version = "0.0.0"
EOF

cat > "$SCRATCH/scripts/publish-release.sh" <<'EOF'
#!/usr/bin/env bash
echo "ERROR: SHA256SUMS rilis v0.0.0 tidak memuat ['autore-windows-x86_64.exe']" >&2
exit 1
EOF
chmod +x "$SCRATCH/scripts/publish-release.sh"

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

set +e
bash "$SCRIPT" > "$SCRATCH/out.txt" 2>&1
rc=$?
set -e

if (( rc == 0 )); then
  echo "GAGAL: publisher release gagal tapi pipeline tetap exit 0 (rilis GitHub tanpa SUMS lolos sebagai hijau)" >&2
  cat "$SCRATCH/out.txt" >&2
  exit 1
fi

if ! grep -q 'tidak memuat' "$SCRATCH/out.txt"; then
  echo "GAGAL: pesan gagal dari publish-release.sh tidak tampil di keluaran" >&2
  cat "$SCRATCH/out.txt" >&2
  exit 1
fi

echo "LULUS: kegagalan publisher release menggagalkan pipeline"
