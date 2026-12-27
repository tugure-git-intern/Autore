#!/usr/bin/env bash
# scripts/build-musl-release.sh — Build binary release Linux musl + Windows x86_64 & SHA256SUMS.
# Linux dan Windows dibangun dari commit yang sama supaya SHA256SUMS selalu lengkap;
# updater di satu platform tidak boleh menerima SUMS yang tidak menyebut platformnya.
# Rilis resmi (WAJIB_ASSET_MACOS=1): binary macOS wajib sudah ada di DIST_DIR
# (dibangun lewat build-macos-release.sh di Mac) dan ikut SHA256SUMS; tanpa itu
# updater Mac gagal. Pipeline CI repo lain tidak wajib punya aset Mac.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}" )" && pwd)"
if [[ -n "${WORKSPACE:-}" && -f "${WORKSPACE}/cli/Cargo.toml" ]]; then
  REPO_ROOT="${WORKSPACE}"
elif [[ -f "$(pwd)/cli/Cargo.toml" ]]; then
  REPO_ROOT="$(pwd)"
else
  REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
fi
DIST_DIR="${DIST_DIR:-${REPO_ROOT}/dist}"
TARGET="x86_64-unknown-linux-musl"
WIN_TARGET="x86_64-pc-windows-gnu"
VERSION="$(grep -E '^version\s*=\s*"' "${REPO_ROOT}/cli/Cargo.toml" | head -n1 | sed -E 's/.*"([^"]+)".*/\1/')"
RELEASE_TAG="v${VERSION}"

mkdir -p "${DIST_DIR}"

if [[ "${WAJIB_ASSET_MACOS:-0}" == "1" && ! -f "${DIST_DIR}/autore-macos-aarch64" ]]; then
  echo "ERROR: Aset macOS belum ada: ${DIST_DIR}/autore-macos-aarch64" >&2
  echo "       Bangun di Mac dengan scripts/build-macos-release.sh lalu salin ke ${DIST_DIR}." >&2
  exit 1
fi

log() { printf '\n==> [Build Release] %s\n' "$*"; }

# Tag image memuat toolchain Windows: image lama tidak punya mingw maupun target
# x86_64-pc-windows-gnu, jadi ganti tag (bukan timpa) agar builder baru ikut dibangun.
BUILDER_IMAGE="${MUSL_BUILDER_IMAGE:-autore/rust-musl-builder:1.85-alpine-win}"
BUILDER_DOCKERFILE="${REPO_ROOT}/sandbox/services/rust-musl-builder.Dockerfile"

if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  if ! docker image inspect "${BUILDER_IMAGE}" >/dev/null 2>&1; then
    log "Membangun image builder ${BUILDER_IMAGE} (sekali saja)..."
    docker build -q -t "${BUILDER_IMAGE}" \
      -f "${BUILDER_DOCKERFILE}" "$(dirname "${BUILDER_DOCKERFILE}")"
  fi
  CARGO_CACHE="${CARGO_CACHE_DIR:-${HOME}/.cache/autore/musl-cargo}"
  mkdir -p "${CARGO_CACHE}"
  log "Menjalankan kompilasi release linux-musl + windows-gnu di container ${BUILDER_IMAGE}..."
  docker run --rm \
    --user "$(id -u):$(id -g)" \
    -e CARGO_HOME="/tmp/cargo-home" \
    -e AUTORE_RELEASE_VERSION="${RELEASE_TAG}" \
    -v "${CARGO_CACHE}:/tmp/cargo-home" \
    -v "${REPO_ROOT}:/workspace" \
    -w /workspace \
    "${BUILDER_IMAGE}" \
    sh -c "cargo build --locked --manifest-path /workspace/cli/Cargo.toml --target ${TARGET} --release \
        && cargo build --locked --manifest-path /workspace/cli/Cargo.toml --target ${WIN_TARGET} --release"
else
  log "docker tidak tersedia; fallback ke toolchain rustup host..."
  for t in "${TARGET}" "${WIN_TARGET}"; do
    rustup target list --installed | grep -q "^${t}$" || rustup target add "${t}"
  done
  AUTORE_RELEASE_VERSION="${RELEASE_TAG}" cargo build --locked --manifest-path "${REPO_ROOT}/cli/Cargo.toml" --target "${TARGET}" --release
  AUTORE_RELEASE_VERSION="${RELEASE_TAG}" cargo build --locked --manifest-path "${REPO_ROOT}/cli/Cargo.toml" --target "${WIN_TARGET}" --release
fi

SRC_BIN="${REPO_ROOT}/cli/target/${TARGET}/release/autore"
DEST_BIN="${DIST_DIR}/autore-linux-x86_64-musl"
SRC_EXE="${REPO_ROOT}/cli/target/${WIN_TARGET}/release/autore.exe"
DEST_EXE="${DIST_DIR}/autore-windows-x86_64.exe"

[[ -f "${SRC_BIN}" ]] || { echo "ERROR: Binary hasil kompilasi tidak ditemukan di ${SRC_BIN}" >&2; exit 1; }
[[ -f "${SRC_EXE}" ]] || { echo "ERROR: Binary Windows hasil kompilasi tidak ditemukan di ${SRC_EXE}" >&2; exit 1; }

cp "${SRC_BIN}" "${DEST_BIN}"
chmod 0755 "${DEST_BIN}"
cp "${SRC_EXE}" "${DEST_EXE}"
chmod 0755 "${DEST_EXE}"

if command -v strip >/dev/null 2>&1; then
  log "Menghapus debug symbol dengan strip..."
  strip "${DEST_BIN}" || true
fi

# Binary Windows di-strip oleh strip milik mingw (host strip bisa merusak PE).
if command -v x86_64-w64-mingw32-strip >/dev/null 2>&1; then
  x86_64-w64-mingw32-strip "${DEST_EXE}" || true
fi

log "Memverifikasi bahwa binary bertipe statically linked (bukan dynamic executable)..."
if command -v ldd >/dev/null 2>&1; then
  ldd_out="$(ldd "${DEST_BIN}" 2>&1 || true)"
  if ! echo "${ldd_out}" | grep -qE "statically linked|not a dynamic executable"; then
    echo "ERROR: ldd mendeteksi binary bergantung pada shared library: ${ldd_out}" >&2
    exit 1
  fi
fi

file_out="$(file "${DEST_BIN}" 2>&1 || true)"
if ! echo "${file_out}" | grep -qE "statically linked|static-pie linked"; then
  echo "ERROR: file command mendeteksi binary bukan static: ${file_out}" >&2
  exit 1
fi

exe_out="$(file "${DEST_EXE}" 2>&1 || true)"
if ! echo "${exe_out}" | grep -qE "PE32\+ executable"; then
  echo "ERROR: file command mendeteksi artefak Windows bukan PE32+ executable: ${exe_out}" >&2
  exit 1
fi

log "Menghasilkan checksum SHA256SUMS..."
(
  cd "${DIST_DIR}"
  assets=(autore-linux-x86_64-musl autore-windows-x86_64.exe)
  [[ -f autore-macos-aarch64 ]] && assets+=(autore-macos-aarch64)
  sha256sum "${assets[@]}" > SHA256SUMS
  sha256sum -c SHA256SUMS
)

log "SUKSES! Binary release & checksum tersedia di: ${DIST_DIR}"
