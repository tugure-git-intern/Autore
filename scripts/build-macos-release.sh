#!/usr/bin/env bash
# scripts/build-macos-release.sh — Build binary release macOS (Apple Silicon) di mesin Mac.
#
# Dipisah dari build-musl-release.sh karena macOS tidak bisa di-cross-compile dari
# Linux tanpa SDK Apple. Hasilnya ditaruh di DIST_DIR (default: <repo>/dist) dengan
# nama aset yang sama seperti yang dicari updater: autore-macos-aarch64.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -n "${WORKSPACE:-}" && -f "${WORKSPACE}/cli/Cargo.toml" ]]; then
  REPO_ROOT="${WORKSPACE}"
elif [[ -f "$(pwd)/cli/Cargo.toml" ]]; then
  REPO_ROOT="$(pwd)"
else
  REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
fi
DIST_DIR="${DIST_DIR:-${REPO_ROOT}/dist}"
VERSION="${AUTORE_RELEASE_VERSION:-$(grep -E '^version\s*=\s*"' "${REPO_ROOT}/cli/Cargo.toml" | head -n1 | sed -E 's/.*"([^"]+)".*/\1/')}"
VERSION="${VERSION#v}"
RELEASE_TAG="v${VERSION}"
BIN_NAME="autore-macos-aarch64"

if [[ "$(uname -s)" != "Darwin" || "$(uname -m)" != "arm64" ]]; then
  echo "ERROR: Build ini hanya untuk macOS Apple Silicon (terdeteksi: $(uname -s)/$(uname -m))." >&2
  exit 1
fi

mkdir -p "${DIST_DIR}"
echo "==> Build macOS arm64 (${RELEASE_TAG})..."
AUTORE_RELEASE_VERSION="${RELEASE_TAG}" \
  cargo build --locked --release --manifest-path "${REPO_ROOT}/cli/Cargo.toml"

SRC_BIN="${REPO_ROOT}/cli/target/release/autore"
DEST_BIN="${DIST_DIR}/${BIN_NAME}"
[[ -f "${SRC_BIN}" ]] || { echo "ERROR: Binary hasil kompilasi tidak ditemukan di ${SRC_BIN}" >&2; exit 1; }

cp "${SRC_BIN}" "${DEST_BIN}"
chmod 0755 "${DEST_BIN}"

file_out="$(file "${DEST_BIN}" 2>&1 || true)"
if ! echo "${file_out}" | grep -q "Mach-O.*arm64"; then
  echo "ERROR: file command mendeteksi artefak bukan Mach-O arm64: ${file_out}" >&2
  exit 1
fi

# Apple Silicon menolak binary tanpa tanda tangan; linker biasanya sudah memberi
# ad-hoc signature, tetapi tanda tangani ulang setelah copy agar pasti sah.
if command -v codesign >/dev/null 2>&1; then
  codesign --force --sign - "${DEST_BIN}" >/dev/null 2>&1 || true
fi

echo "SUKSES: ${DEST_BIN}"
