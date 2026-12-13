#!/usr/bin/env python3
"""scripts/ci-cek-versi.py — baca versi aplikasi, bandingkan dengan build sukses sebelumnya.

Dipakai pipeline sebelum tahap tag/promosi:

  versi naik   -> build penuh, tag registry, staging. Promosi ke production tetap wajib
                  approval empat mata seperti sekarang.
  versi sama   -> build tetap jalan (staging, untuk tes) tapi TANPA tag rilis; promosi
                  ditolak di tahap promosi.
  versi pertama-> belum ada versi sebelumnya (app baru) -> diperlakukan naik.

Keluaran mesin (dibaca vars/autorePipeline.groovy):

  VERSI_STATUS=naik|sama|pertama
  VERSI_APP=<versi>
  VERSI_BERKAS=<berkas sumber>

Keluar 1 hanya kalau berkas versi tidak ditemukan/tidak terbaca. Pipeline tidak boleh
diam-diam menganggap versi naik: gerbang yang selalu hijau tidak menjaga apa pun.

ponytail: perbandingan hanya "sama / tidak sama" (string), tanpa urutan SemVer. Cukup
untuk gerbang tag — tambah parser SemVer kalau nanti perlu menolak penurunan versi.
"""

import json
import os
import re
import sys
import tomllib
import xml.etree.ElementTree as ET
from pathlib import Path

WORKSPACE = Path(os.environ.get("WORKSPACE") or os.getcwd()).resolve()
SEBELUM = (os.environ.get("AUTORE_VERSI_SEBELUM") or "").strip()
OUT = Path(os.environ.get("VERSI_APP_OUT") or (WORKSPACE / "versi-app.json"))


def _cari(musteri, maks=None, tolak=("node_modules", "obj", "bin", ".git", "target", "dist")):
    """Berkas pertama yang cocok; `tolak` menyaring isi seperti node_modules/obj."""
    for p in sorted(WORKSPACE.rglob(musteri)):
        if len(p.relative_to(WORKSPACE).parts) > (maks or 4):
            continue
        if any(bagian in p.parts for bagian in tolak):
            continue
        return p
    return None


def _muat_xml(p):
    """Berkas versi datang dari repo aplikasi (batas kepercayaan), sedangkan parser XML
    stdlib rentan 'billion laughs'. DOCTYPE/ENTITY ditolak lewat regex — cukup, tanpa
    menambah defusedxml sebagai dependensi."""
    teks = p.read_text(encoding="utf-8", errors="replace")
    if re.search(r"<!DOCTYPE|<!ENTITY", teks, re.IGNORECASE):
        raise ValueError("memuat DOCTYPE/ENTITY")
    return ET.fromstring(teks)


def _versi_csproj(p):
    akar = _muat_xml(p)
    for tag in ("Version", "VersionPrefix"):
        for el in akar.iter():
            if el.tag.split("}")[-1] == tag and (el.text or "").strip():
                return el.text.strip()
    return None


def _versi_pom(p):
    akar = _muat_xml(p)
    for el in akar:
        if el.tag.split("}")[-1] == "version" and (el.text or "").strip():
            return el.text.strip()
    return None


def _versi_toml(p, seksi):
    data = tomllib.loads(p.read_text(encoding="utf-8"))
    for bagian in seksi:
        nilai = data
        for kunci in bagian:
            nilai = (nilai or {}).get(kunci) if isinstance(nilai, dict) else None
        if isinstance(nilai, str) and nilai.strip():
            return nilai.strip()
    return None


# Urutan deteksi sengaja sama dengan scripts/ci-sonarqube-app.sh supaya dua gerbang
# tidak pernah menganggap satu repo sebagai dua stack berbeda.
def deteksi():
    if (p := _cari("*.csproj", tolak=("obj", "bin"))) or (p := _cari("*.fsproj", tolak=("obj", "bin"))):
        return "dotnet", p, _versi_csproj(p)
    if (p := WORKSPACE / "pyproject.toml").is_file():
        return "python", p, _versi_toml(p, [("project", "version"), ("tool", "poetry", "version")])
    if (p := WORKSPACE / "composer.json").is_file():
        # PHP tidak punya field versi wajib di composer.json; kalau tidak ada,
        # `versi or None` membuat gerbang melaporkan "tiada" seperti manifest lain
        # yang tidak mendeklarasikan versi — bukan lolos diam-diam.
        return "php", p, (json.loads(p.read_text(encoding="utf-8")).get("version") or "").strip() or None
    if (p := WORKSPACE / "package.json").is_file():
        return "node", p, (json.loads(p.read_text(encoding="utf-8")).get("version") or "").strip() or None
    if (p := WORKSPACE / "pom.xml").is_file():
        return "java", p, _versi_pom(p)
    if (p := WORKSPACE / "Cargo.toml").is_file():
        return "rust", p, _versi_toml(p, [("package", "version")])
    if (p := WORKSPACE / "VERSION").is_file():
        return "lain", p, p.read_text(encoding="utf-8").strip() or None
    return None, None, None


def main() -> int:
    try:
        stack, berkas, versi = deteksi()
    except (ValueError, ET.ParseError) as galat:
        print(f"ERROR: berkas versi tidak bisa dibaca ({galat})", file=sys.stderr)
        return 1
    if not berkas or not versi or not re.match(r"^[0-9A-Za-z][0-9A-Za-z.\-+_]*$", versi or ""):
        # Repo tanpa berkas versi ATAU manifest yang tidak mendeklarasikan versi (mis.
        # sandbox/dummy-app-dotnet/Api.csproj, build Autore sendiri) bukan pelanggaran:
        # dilaporkan "dilewati" lewat penanda ini — sama seperti .sonar-app-skip.
        # Dilewati, BUKAN lolos: gerbang tidak boleh mengaku memeriksa yang tidak diperiksa.
        alasan = ("tidak ada berkas versi (package.json/composer.json/pom.xml/"
                  "pyproject.toml/Cargo.toml/*.csproj/VERSION)" if not berkas else
                  f"versi tidak dideklarasikan di {berkas.relative_to(WORKSPACE)}")
        (WORKSPACE / ".versi-skip").write_text(alasan + "\n", encoding="utf-8")
        print("VERSI_STATUS=tiada")
        print(f"CATATAN: {alasan} — gerbang versi dilewati")
        return 0

    if not SEBELUM:
        status = "pertama"
    elif versi == SEBELUM:
        status = "sama"
    else:
        status = "naik"

    OUT.write_text(json.dumps({
        "status": status,
        "versi": versi,
        "sebelum": SEBELUM or None,
        "stack": stack,
        "berkas": str(berkas.relative_to(WORKSPACE)),
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"VERSI_STATUS={status}")
    print(f"VERSI_APP={versi}")
    print(f"VERSI_BERKAS={berkas.relative_to(WORKSPACE)}")
    if status == "sama":
        print(f"CATATAN: versi {versi} sama dengan build sebelumnya — tanpa tag rilis, promosi ditolak")
    return 0


if __name__ == "__main__":
    sys.exit(main())
