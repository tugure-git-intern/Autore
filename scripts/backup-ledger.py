#!/usr/bin/env python3
"""Backup ledger Autore dan rotasi log harian.

Riwayat rilis disimpan sebagai segmen bulanan (`<workspace>/release-state/YYYY-MM.jsonl`);
ledger lama `release-state.json` masih disalin kalau ada. Keduanya diarsipkan harian di
`<workspace>/backup/` dan dipangkas ke 30 hari terakhir. `image-retention.log`
digzip begitu lewat 1 MB supaya tidak tumbuh tanpa batas. Skrip ini tidak pernah menulis
ke ledger: hanya membaca, memvalidasi, lalu menyalin. Default dry-run, `--apply` untuk
benar-benar menulis.
"""
import gzip
import json
import os
import shutil
import sys
import tarfile
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

WS = Path(os.environ.get("AUTORE_WORKSPACE", str(Path.home() / "autore-workspace")))
LEDGER = Path(os.environ.get("AUTORE_LEDGER", str(WS / "release-state.json")))
SEGMEN = Path(os.environ.get("AUTORE_SEGMEN_DIR", str(WS / "release-state")))
BACKUP = Path(os.environ.get("AUTORE_BACKUP_DIR", str(WS / "backup")))
LOG = Path(os.environ.get("AUTORE_RETENTION_LOG", str(WS / "image-retention.log")))
SIMPAN_HARI = int(os.environ.get("AUTORE_BACKUP_DAYS", "30"))
# Salinan .bak-* dibuat tiap pemasangan, jadi dibatasi jumlahnya, bukan umurnya saja.
SIMPAN_SALINAN = int(os.environ.get("AUTORE_BACKUP_KEEP", "5"))
LOG_MAKS = int(os.environ.get("AUTORE_LOG_MAX_BYTES", str(1024 * 1024)))
LOG_SIMPAN_HARI = int(os.environ.get("AUTORE_LOG_KEEP_DAYS", "90"))


def ledger_sah(path):
    """Ledger hanya layak disalin kalau JSON-nya sah dan punya larik `events`."""
    try:
        isi = json.loads(path.read_text())
    except (OSError, ValueError):
        return False
    return isinstance(isi, dict) and isinstance(isi.get("events"), list)


def salin_ledger(ledger, backup_dir, hari):
    """Salin ledger ke `backup/release-state-YYYYMMDD.json`; None kalau ledger tidak sah."""
    if not ledger_sah(ledger):
        return None
    backup_dir.mkdir(parents=True, exist_ok=True)
    tujuan = backup_dir / f"release-state-{hari:%Y%m%d}.json"
    shutil.copy2(ledger, tujuan)
    return tujuan


def segmen_sah(dir_segmen):
    """Segmen layak diarsipkan kalau setiap baris `*.jsonl` adalah JSON sah.

    Direktori belum ada atau kosong dianggap sah (belum ada rilis), tapi tidak
    menghasilkan arsip: arsip kosong justru menipu saat restore.
    """
    if not dir_segmen.exists():
        return True
    for berkas in sorted(dir_segmen.glob("*.jsonl")):
        try:
            for baris in berkas.read_text().splitlines():
                if baris.strip():
                    json.loads(baris)
        except (OSError, ValueError):
            return False
    return True


def salin_segmen(dir_segmen, backup_dir, hari):
    """Arsipkan segmen ke `backup/release-state-YYYYMMDD.tar.gz`; None kalau tidak layak."""
    if not segmen_sah(dir_segmen):
        return None
    berkas = sorted(dir_segmen.glob("*.jsonl"))
    if not berkas:
        return None
    backup_dir.mkdir(parents=True, exist_ok=True)
    tujuan = backup_dir / f"release-state-{hari:%Y%m%d}.tar.gz"
    with tarfile.open(tujuan, "w:gz") as arsip:
        for satu in berkas:
            arsip.add(satu, arcname=f"release-state/{satu.name}")
    return tujuan


def pangkas_backup(backup_dir, hari, simpan_hari=SIMPAN_HARI):
    """Hapus backup yang tanggalnya di namanya lebih tua dari `simpan_hari`."""
    batas = hari - timedelta(days=simpan_hari)
    dihapus = []
    kandidat = list(backup_dir.glob("release-state-*.json")) + list(backup_dir.glob("release-state-*.tar.gz"))
    for berkas in sorted(kandidat):
        tanggal_teks = berkas.name.removeprefix("release-state-").split(".")[0]
        try:
            tanggal = datetime.strptime(tanggal_teks, "%Y%m%d")
        except ValueError:
            continue
        if tanggal < batas:
            berkas.unlink()
            dihapus.append(berkas.name)
    return dihapus


def pangkas_salinan(*direktori, hari, simpan_hari=SIMPAN_HARI, simpan_jumlah=SIMPAN_SALINAN):
    """Hapus salinan `*.bak-*` per nama dasar, sisakan `simpan_jumlah` terbaru.

    Skrip pemasangan menyimpan cadangan bertanda `.bak-<stempel>` di samping berkas
    aslinya dan tidak ada yang pernah menghapusnya, jadi menumpuk cepat (169 berkas,
    33 MB). Retensi berdasarkan umur saja tidak cukup: salinan dibuat jauh lebih
    sering daripada sebulan sekali, sehingga hampir semuanya masih "muda".

    Dua alasan hapus, cukup salah satu: berkas lebih tua dari `simpan_hari`, ATAU
    bukan `simpan_jumlah` terbaru untuk nama dasarnya. Alasan kedua yang biasanya
    bekerja - salinan dibuat tiap pemasangan, jadi semuanya masih "muda" dan
    batas umur sendiri hampir tidak memangkas apa pun.
    """
    batas = hari - timedelta(days=simpan_hari)
    dihapus = []
    for akar in direktori:
        akar = Path(akar)
        if not akar.is_dir():
            continue

        per_nama = {}
        for berkas in akar.glob("*.bak-*"):
            dasar = berkas.name.split(".bak-")[0]
            per_nama.setdefault(dasar, []).append(berkas)

        for berkas_list in per_nama.values():
            # Terbaru dulu; sisakan `simpan_jumlah` pertama.
            berkas_list.sort(key=lambda b: b.stat().st_mtime, reverse=True)
            for urutan, berkas in enumerate(berkas_list):
                try:
                    terlalu_tua = datetime.fromtimestamp(berkas.stat().st_mtime) < batas
                    if urutan < simpan_jumlah and not terlalu_tua:
                        continue
                    berkas.unlink()
                except OSError:
                    continue
                dihapus.append(berkas.name)
    return dihapus


def rotasi_log(log, hari, maks=LOG_MAKS):
    """Gzip log kalau lewat `maks`, lalu kosongkan log hidup. None kalau belum perlu."""
    if not log.exists() or log.stat().st_size <= maks:
        return None
    tujuan = log.with_name(f"{log.stem}-{hari:%Y%m%d}.log.gz")
    with log.open("rb") as asal, gzip.open(tujuan, "wb") as keluar:
        shutil.copyfileobj(asal, keluar)
    log.write_bytes(b"")
    return tujuan


def pangkas_rotasi(log, hari, simpan_hari=LOG_SIMPAN_HARI):
    """Hapus gz rotasi yang lebih tua dari `simpan_hari`."""
    batas = hari - timedelta(days=simpan_hari)
    dihapus = []
    for berkas in sorted(log.parent.glob(f"{log.stem}-*.log.gz")):
        try:
            tanggal = datetime.strptime(berkas.name.removeprefix(f"{log.stem}-")[:8], "%Y%m%d")
        except ValueError:
            continue
        if tanggal < batas:
            berkas.unlink()
            dihapus.append(berkas.name)
    return dihapus


def main():
    apply = "--apply" in sys.argv
    hari = datetime.now()
    baris = [f"{hari.isoformat(timespec='seconds')} mode={'apply' if apply else 'dry-run'}"]

    ada_ledger = ledger_sah(LEDGER)
    ada_segmen = bool(list(SEGMEN.glob("*.jsonl"))) if SEGMEN.exists() else False
    if not ada_ledger and not ada_segmen:
        print("\n".join(baris + [f"  tidak ada ledger sah di {LEDGER} maupun segmen di {SEGMEN}"]))
        return 1

    if ada_ledger:
        tujuan = BACKUP / f"release-state-{hari:%Y%m%d}.json"
        baris.append(f"  {'salin' if apply else 'akan salin'} {LEDGER} -> {tujuan}")
    else:
        baris.append(f"  ledger lama tidak ada/tidak sah, dilewati: {LEDGER}")

    if ada_segmen:
        tujuan_segmen = BACKUP / f"release-state-{hari:%Y%m%d}.tar.gz"
        jumlah = len(list(SEGMEN.glob("*.jsonl")))
        baris.append(
            f"  {'arsipkan' if apply else 'akan arsipkan'} {jumlah} segmen {SEGMEN} -> {tujuan_segmen}"
        )
    else:
        baris.append(f"  belum ada segmen, dilewati: {SEGMEN}")

    if not apply:
        if LOG.exists() and LOG.stat().st_size > LOG_MAKS:
            baris.append(f"  akan rotasi {LOG} ({LOG.stat().st_size} byte > {LOG_MAKS})")
        print("\n".join(baris))
        return 0

    hasil_ledger = salin_ledger(LEDGER, BACKUP, hari) if ada_ledger else None
    baris.append(f"  salin ledger: {'ok' if hasil_ledger else 'dilewati'}")
    hasil_segmen = salin_segmen(SEGMEN, BACKUP, hari) if ada_segmen else None
    baris.append(f"  arsip segmen: {'ok' if hasil_segmen else 'dilewati'}")
    dipangkas = pangkas_backup(BACKUP, hari)
    baris.append(f"  pangkas backup: {len(dipangkas)} berkas")
    rotasi = rotasi_log(LOG, hari)
    baris.append(f"  rotasi log: {rotasi.name if rotasi else 'tidak perlu'}")
    baris.append(f"  pangkas rotasi: {len(pangkas_rotasi(LOG, hari))} berkas")
    # Salinan .bak-* menumpuk tanpa batas kalau tidak ikut dipangkas di sini.
    dipangkas_salinan = pangkas_salinan(WS, Path("/usr/local/lib/autore-ci"), hari=hari)
    baris.append(f"  pangkas salinan .bak-*: {len(dipangkas_salinan)} berkas")
    print("\n".join(baris))
    return 0 if (hasil_ledger or hasil_segmen) else 1


def self_test():
    import hashlib

    with tempfile.TemporaryDirectory(prefix="autore-backup-tes-") as tmp:
        akar = Path(tmp)
        ledger = akar / "release-state.json"
        isi = json.dumps({"events": [{"kind": "approved", "app": "a", "build_number": 1}]})
        ledger.write_text(isi)
        sidik = hashlib.sha256(ledger.read_bytes()).hexdigest()
        hari = datetime(2026, 11, 15)

        # Ledger rusak tidak boleh menghasilkan backup kosong yang menipu.
        rusak = akar / "rusak.json"
        rusak.write_text("{bukan json")
        assert not ledger_sah(rusak)
        assert salin_ledger(rusak, akar / "backup", hari) is None
        assert not (akar / "backup").exists()

        tujuan = salin_ledger(ledger, akar / "backup", hari)
        assert tujuan == akar / "backup" / "release-state-20261115.json"
        assert tujuan.read_text() == isi
        assert hashlib.sha256(ledger.read_bytes()).hexdigest() == sidik

        # 30 hari: 2026-10-15 lulus, 2026-10-16 masih disimpan, nama asing diabaikan.
        for nama, tanggal in [
            ("release-state-20261015.json", datetime(2026, 10, 15)),
            ("release-state-20261016.json", datetime(2026, 10, 16)),
            ("catatan-lain.json", None),
        ]:
            berkas = akar / "backup" / nama
            berkas.write_text("{}" if tanggal else "abaikan")
        assert pangkas_backup(akar / "backup", hari) == ["release-state-20261015.json"]
        assert (akar / "backup" / "release-state-20261016.json").exists()
        assert (akar / "backup" / "catatan-lain.json").exists()

        # Segmen: dua bulan diarsipkan jadi satu tar.gz, ledger asli tidak berubah.
        dir_segmen = akar / "release-state"
        dir_segmen.mkdir()
        (dir_segmen / "2026-11.jsonl").write_text('{"id": "a", "ts": "2026-11-01T00:00:00Z"}\n')
        (dir_segmen / "2026-12.jsonl").write_text('{"id": "b", "ts": "2026-12-01T00:00:00Z"}\n')
        assert segmen_sah(dir_segmen)
        arsip = salin_segmen(dir_segmen, akar / "backup", hari)
        assert arsip == akar / "backup" / "release-state-20261115.tar.gz"
        with tarfile.open(arsip) as isi_arsip:
            nama = sorted(isi_arsip.getnames())
            assert nama == ["release-state/2026-11.jsonl", "release-state/2026-12.jsonl"]
            assert isi_arsip.extractfile("release-state/2026-11.jsonl").read().startswith(b'{"id": "a"')

        # Satu baris rusak = seluruh arsip dibatalkan, bukan arsip separuh.
        (dir_segmen / "2026-12.jsonl").write_text("{rusak\n")
        assert not segmen_sah(dir_segmen)
        assert salin_segmen(dir_segmen, akar / "backup", hari) is None

        # Direktori kosong tidak menghasilkan arsip.
        kosong = akar / "segmen-kosong"
        kosong.mkdir()
        assert segmen_sah(kosong)
        assert salin_segmen(kosong, akar / "backup", hari) is None

        # Retensi ikut menghapus arsip tar.gz yang tua.
        tua = akar / "backup" / "release-state-20261001.tar.gz"
        tua.write_bytes(b"")
        assert "release-state-20261001.tar.gz" in pangkas_backup(akar / "backup", hari)
        assert not tua.exists()

        # Rotasi: log 2 MB jadi gz dengan isi utuh, log hidup kosong, gz lama dipangkas.
        log = akar / "image-retention.log"
        log.write_bytes(b"baris\n" * 400_000)
        assert log.stat().st_size > LOG_MAKS
        gz = rotasi_log(log, hari)
        assert gz == akar / "image-retention-20261115.log.gz"
        assert log.stat().st_size == 0
        with gzip.open(gz, "rb") as berkas:
            assert berkas.read() == b"baris\n" * 400_000
        lama = akar / "image-retention-20260601.log.gz"
        lama.write_bytes(b"")
        assert pangkas_rotasi(log, hari) == ["image-retention-20260601.log.gz"]
        assert not lama.exists() and gz.exists()

        # Log kecil tidak dirotasi.
        log.write_bytes(b"kecil\n")
        assert rotasi_log(log, hari) is None

        # Salinan .bak-*: yang tua dipangkas, yang muda dibiarkan, nama lain diabaikan.
        tua_bak = akar / "environments.json.bak-20261001"
        muda_bak = akar / "environments.json.bak-20261114"
        lain = akar / "catatan.json"
        for berkas, umur in ((tua_bak, 45), (muda_bak, 1), (lain, 45)):
            berkas.write_text("{}")
            stempel = (hari - timedelta(days=umur)).timestamp()
            os.utime(berkas, (stempel, stempel))
        # Tujuh salinan nama dasar sama; hanya 5 terbaru yang disimpan.
        for i in range(7):
            b = akar / f"app.bak-{i:02d}"
            b.write_text("{}")
            stempel = (hari - timedelta(days=i + 1)).timestamp()
            os.utime(b, (stempel, stempel))
        dihapus_bak = pangkas_salinan(akar, hari=hari)
        # Alasan umur: salinan 45 hari dihapus walau cuma dua bersaudara.
        assert "environments.json.bak-20261001" in dihapus_bak, dihapus_bak
        assert muda_bak.exists()
        # Berkas yang bukan salinan tidak disentuh.
        assert lain.exists()
        # Alasan jumlah: dari 7 salinan nama dasar app, 5 terbaru bertahan.
        sisa_app = sorted(b.name for b in akar.glob("app.bak-*"))
        assert sisa_app == ["app.bak-00", "app.bak-01", "app.bak-02", "app.bak-03", "app.bak-04"], sisa_app

    print("self-test ok")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test()
    else:
        sys.exit(main())