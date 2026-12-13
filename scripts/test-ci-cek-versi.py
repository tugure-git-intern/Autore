#!/usr/bin/env python3
"""scripts/test-ci-cek-versi.py — kontrak gerbang versi aplikasi (hermetik, tanpa jaringan).

Memanggil scripts/ci-cek-versi.py di direktori contoh. Tidak ada tes yang membaca
pipeline: yang diuji perilaku skripnya (deteksi berkas versi, status naik/sama/pertama,
gagal jelas kalau berkas tidak ada), bukan bentuk teks kodenya.
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

TARGET = Path(__file__).resolve().parent / "ci-cek-versi.py"
lulus = 0
gagal = 0


def ok(nama):
    global lulus
    lulus += 1
    print(f"ok - {nama}")


def tidak_ok(nama, alasan):
    global gagal
    gagal += 1
    print(f"not ok - {nama}: {alasan}")


def jalankan(ws, sebelum=None):
    env = dict(os.environ, WORKSPACE=str(ws))
    env.pop("AUTORE_VERSI_SEBELUM", None)
    if sebelum is not None:
        env["AUTORE_VERSI_SEBELUM"] = sebelum
    hasil = subprocess.run([sys.executable, str(TARGET)], capture_output=True, text=True, env=env)
    return hasil.returncode, hasil.stdout + hasil.stderr


def ambil(teks, kunci):
    for baris in teks.splitlines():
        if baris.startswith(kunci + "="):
            return baris.split("=", 1)[1].strip()
    return None


def kasus(nama, berkas, versi, sebelum, harap_status, harap_versi=None, harap_kode=0):
    with tempfile.TemporaryDirectory() as tmp:
        ws = Path(tmp)
        if berkas:
            (ws / berkas).parent.mkdir(parents=True, exist_ok=True)
            (ws / berkas).write_text(versi, encoding="utf-8")
        kode, keluaran = jalankan(ws, sebelum)
        if kode != harap_kode:
            tidak_ok(nama, f"exit {kode} (harap {harap_kode}): {keluaran.strip()[:120]}")
            return
        if harap_status:
            dapat = ambil(keluaran, "VERSI_STATUS")
            if dapat != harap_status:
                tidak_ok(nama, f"status {dapat} (harap {harap_status})")
                return
        if harap_versi:
            dapat = ambil(keluaran, "VERSI_APP")
            if dapat != harap_versi:
                tidak_ok(nama, f"versi {dapat} (harap {harap_versi})")
                return
        ok(nama)


kasus("node: versi naik -> naik", "package.json", '{"name":"a","version":"1.0.1"}', "1.0.0", "naik", "1.0.1")
kasus("node: versi sama -> sama", "package.json", '{"name":"a","version":"1.0.0"}', "1.0.0", "sama", "1.0.0")
kasus("tanpa versi sebelumnya -> pertama", "package.json", '{"name":"a","version":"1.0.0"}', None, "pertama")
kasus("python pyproject [project].version", "pyproject.toml",
      '[project]\nname = "a"\nversion = "2.1.0"\n', "2.0.0", "naik", "2.1.0")
kasus("rust Cargo.toml [package].version", "Cargo.toml",
      '[package]\nname = "a"\nversion = "0.4.2"\n', "0.4.2", "sama", "0.4.2")
kasus("java pom.xml pakai versi project, bukan versi dependency", "pom.xml",
      "<project><modelVersion>4.0.0</modelVersion><groupId>g</groupId>"
      "<artifactId>a</artifactId><version>1.2.3</version>"
      "<dependencies><dependency><artifactId>d</artifactId><version>9.9.9</version></dependency>"
      "</dependencies></project>", "1.2.2", "naik", "1.2.3")
kasus("dotnet csproj <Version>", "app/Api.csproj",
      "<Project><PropertyGroup><Version>3.0.0</Version></PropertyGroup></Project>", "3.0.0", "sama", "3.0.0")
kasus("csproj hanya di obj/ -> dianggap tidak ada", "obj/Api.csproj",
      "<Project><PropertyGroup><Version>5.0.0</Version></PropertyGroup></Project>", None, "tiada", harap_kode=0)

# Tanpa berkas versi: dilaporkan "dilewati" + penanda .versi-skip, BUKAN gagal palsu dan
# BUKAN "lolos". Gerbang yang mengaku memeriksa padahal tidak = gerbang yang bohong.
with tempfile.TemporaryDirectory() as tmp:
    ws = Path(tmp)
    kode, keluaran = jalankan(ws, None)
    if (kode, ambil(keluaran, "VERSI_STATUS")) != (0, "tiada"):
        tidak_ok("tanpa berkas versi -> dilewati", f"exit {kode}: {keluaran.strip()[:120]}")
    elif not (ws / ".versi-skip").is_file():
        tidak_ok("penanda .versi-skip", "tidak tertulis")
    else:
        ok("tanpa berkas versi -> status tiada + penanda .versi-skip tertulis")
# Manifest ada tapi versi tidak dideklarasikan (kasus nyata sandbox/dummy-app-dotnet/Api.csproj):
# tetap "dilewati", bukan gagal palsu — yang gagal hanya berkas yang rusak/tidak terbaca.
kasus("csproj tanpa <Version> -> tiada", "Api.csproj",
      "<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>",
      "1.0.0", "tiada", harap_kode=0)
kasus("versi kosong -> tiada", "package.json", '{"name":"a","version":""}', None, "tiada", harap_kode=0)
kasus("composer.json ber-version -> terbaca", "composer.json",
      '{"name":"a/b","version":"1.4.2"}', "1.0.0", "naik", "1.4.2")
kasus("composer.json tanpa version -> tiada", "composer.json",
      '{"name":"a/b"}', None, "tiada", harap_kode=0)

# DOCTYPE/ENTITY ditolak (parser stdlib rentan billion laughs).
kasus("pom dengan DOCTYPE -> exit 1", "pom.xml",
      '<!DOCTYPE project [<!ENTITY x "y">]><project><version>1.0.0&x;</version></project>',
      None, None, harap_kode=1)

# versi-app.json wajib tertulis (dibaca pipeline), dan isinya cocok dengan status.
with tempfile.TemporaryDirectory() as tmp:
    ws = Path(tmp)
    (ws / "package.json").write_text('{"name":"a","version":"7.7.7"}', encoding="utf-8")
    kode, keluaran = jalankan(ws, "7.7.6")
    try:
        data = json.loads((ws / "versi-app.json").read_text(encoding="utf-8"))
    except Exception as galat:  # noqa: BLE001 - apa pun sebabnya, ini gagal kontrak
        tidak_ok("versi-app.json tertulis", f"tidak terbaca: {galat}")
    else:
        if (kode, data["status"], data["versi"], data["berkas"]) == (0, "naik", "7.7.7", "package.json"):
            ok("versi-app.json tertulis dengan status/versi/berkas benar")
        else:
            tidak_ok("versi-app.json", f"isi tidak sesuai: {data}")

print(f"\n{lulus} lulus, {gagal} gagal")
sys.exit(1 if gagal else 0)
