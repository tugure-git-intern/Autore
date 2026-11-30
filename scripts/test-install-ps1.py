"""Smoke-test install.ps1: pasang dari aset rilis sungguhan lewat server lokal.

Dipakai di runner `windows-latest` dan bisa dijalankan di Linux dengan pwsh.
Membuktikan tiga hal yang tidak terlihat dari membaca skrip: unduhan+verifikasi
SHA256 benar-benar lolos, exe terpasang di %USERPROFILE%\\.autore\\bin, dan
checksum yang salah menolak instalasi.
"""

import argparse
import hashlib
import http.server
import os
import shutil
import subprocess
import tempfile
import threading
import urllib.request
from functools import partial
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INSTALLER = ROOT / "install.ps1"
RELEASE = "https://github.com/tugure-git-intern/Autore/releases/download/v0.6.10"
ASSET = "autore-windows-x86_64.exe"


def serve(directory: Path):
    handler = partial(http.server.SimpleHTTPRequestHandler, directory=str(directory))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}"


def run_installer(pwsh: str, home: Path, base_url: str):
    script = (
        INSTALLER.read_text(encoding="utf-8")
        .replace('"https://github.com/$Repo/releases/latest/download"', f'"{base_url}"')
        .replace('"https://github.com/$Repo/releases/download/$Version"', f'"{base_url}"')
    )
    local = home.parent / "install.ps1"
    local.write_text(script, encoding="utf-8")
    env = {**os.environ, "HOME": str(home), "USERPROFILE": str(home)}
    return subprocess.run(
        [pwsh, "-NoProfile", "-File", str(local)],
        capture_output=True, text=True, env=env, timeout=120,
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pwsh", default=shutil.which("pwsh"), help="PowerShell executable")
    args = parser.parse_args()
    if not args.pwsh:
        parser.error("pwsh not found; pass --pwsh PATH")

    with tempfile.TemporaryDirectory(prefix="autore-installer-") as tmp:
        tmpdir = Path(tmp)
        home, assets = tmpdir / "home", tmpdir / "assets"
        home.mkdir()
        assets.mkdir()
        for name in (ASSET, "SHA256SUMS"):
            urllib.request.urlretrieve(f"{RELEASE}/{name}", assets / name)

        exe = assets / ASSET
        digest = hashlib.sha256(exe.read_bytes()).hexdigest()
        sums = [l for l in (assets / "SHA256SUMS").read_text().splitlines() if ASSET not in l]
        (assets / "SHA256SUMS").write_text("\n".join([*sums, f"{digest}  {ASSET}", ""]))

        httpd, base_url = serve(assets)
        try:
            res = run_installer(args.pwsh, home, base_url)
            installed = home / ".autore" / "bin" / "autore.exe"
            if res.returncode != 0:
                raise SystemExit(f"instalasi gagal (exit {res.returncode})\n{res.stdout}{res.stderr}")
            if not installed.is_file() or installed.read_bytes() != exe.read_bytes():
                raise SystemExit("exe terpasang tidak identik dengan aset rilis")
            if os.name == "nt":
                smoke = subprocess.run([str(installed), "--version"], capture_output=True, text=True, timeout=30)
                if smoke.returncode != 0:
                    raise SystemExit(f"installed autore.exe --version gagal: {smoke.stdout}{smoke.stderr}")

            (assets / "SHA256SUMS").write_text(f"{'0' * 64}  {ASSET}\n")
            shutil.rmtree(home / ".autore")
            bad = run_installer(args.pwsh, home, base_url)
            if bad.returncode == 0 or (home / ".autore" / "bin" / "autore.exe").exists():
                raise SystemExit("checksum salah tetap dipasang — verifikasi tidak menjaga apa pun")

            print(f"PASS: install.ps1 memasang {ASSET} ({digest[:12]}...) dan menolak checksum salah")
        finally:
            httpd.shutdown()


if __name__ == "__main__":
    main()
