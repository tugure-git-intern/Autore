# ─────────────────────────────────────────────────────────────
# BOLEH DIGANTI / DIHAPUS — isinya tes kontrak, bukan bagian aplikasi.
# Kalau berkas tes tidak ada, build hanya memastikan kode bisa dikompilasi.
# ─────────────────────────────────────────────────────────────
"""Tes kontrak: mengetuk aplikasi dari luar, persis seperti yang dilakukan Jenkins.

Tes ini TIDAK mengimpor isi `app.py`. Jadi kamu bebas menulis ulang aplikasinya —
tes tetap hijau selama aplikasi masih dijalankan dengan `python app.py` dan
menjawab `/health` dengan JSON `{"status": "ok"}` (atau `"UP"`).

Butuh port 8000 bebas. Kalau aplikasimu sedang berjalan di laptop, hentikan dulu.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

HOST = "127.0.0.1"
PORT = 8000
BATAS_SIAP_DETIK = 20.0


def ambil(path):
    """GET ke aplikasi; kode 4xx/5xx dikembalikan sebagai nilai, bukan exception."""
    try:
        with urllib.request.urlopen(f"http://{HOST}:{PORT}{path}", timeout=5) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode("utf-8", "replace")


def _pastikan_port_bebas():
    """Gagal cepat dengan pesan jelas kalau port sudah dipakai aplikasi lain."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind((HOST, PORT))
        except OSError:
            raise AssertionError(
                f"port {PORT} sedang dipakai proses lain. Hentikan aplikasi yang "
                "sedang berjalan (misalnya `python app.py` di terminal lain), "
                "lalu ulangi tes."
            ) from None


class KontrakAplikasiTest(unittest.TestCase):
    proses = None
    log = None

    @classmethod
    def setUpClass(cls):
        _pastikan_port_bebas()
        akar = os.path.dirname(os.path.abspath(__file__))
        cls.log = tempfile.NamedTemporaryFile(prefix="autore-tes-", suffix=".log", delete=False)
        cls.proses = subprocess.Popen(
            [sys.executable, "app.py"],
            cwd=akar,
            stdout=cls.log,
            stderr=subprocess.STDOUT,
        )
        mulai = time.time()
        while time.time() - mulai < BATAS_SIAP_DETIK:
            if cls.proses.poll() is not None:
                raise AssertionError(
                    "`python app.py` berhenti sendiri sebelum sempat diuji:\n"
                    + cls._keluaran()
                )
            try:
                ambil("/health")
            except OSError:
                time.sleep(0.2)
                continue
            if cls.proses.poll() is not None:
                raise AssertionError(
                    f"port {PORT} sudah dipakai proses lain — hentikan aplikasi yang "
                    "sedang berjalan, lalu ulangi tes:\n" + cls._keluaran()
                )
            return
        raise AssertionError(
            f"aplikasi tidak menjawab dalam {BATAS_SIAP_DETIK:.0f} detik:\n" + cls._keluaran()
        )

    @classmethod
    def _keluaran(cls):
        if cls.log is None:
            return "(tidak ada keluaran)"
        cls.log.flush()
        try:
            with open(cls.log.name, encoding="utf-8", errors="replace") as berkas:
                return berkas.read()[-4000:]
        except OSError:
            return "(keluaran tidak terbaca)"

    @classmethod
    def tearDownClass(cls):
        if cls.proses is not None and cls.proses.poll() is None:
            cls.proses.terminate()
            try:
                cls.proses.wait(timeout=10)
            except subprocess.TimeoutExpired:
                cls.proses.kill()
                cls.proses.wait(timeout=10)
        if cls.log is not None:
            cls.log.close()
            try:
                os.unlink(cls.log.name)
            except OSError:
                pass

    def test_health_menjawab_status_ok(self):
        status, body = ambil("/health")
        self.assertEqual(status, 200, f"body: {body}")
        try:
            data = json.loads(body)
        except json.JSONDecodeError:
            self.fail(f"/health harus menjawab JSON, dapat: {body!r}")
        status_aplikasi = str(data.get("status", "")).lower()
        self.assertIn(
            status_aplikasi,
            {"ok", "up"},
            "gate deploy menerima status 'ok' (atau 'UP' untuk Spring Actuator)",
        )

    def test_halaman_utama_menjawab(self):
        status, body = ambil("/")
        self.assertEqual(status, 200, f"body: {body}")
        self.assertTrue(body.strip(), "halaman utama tidak boleh kosong")

    def test_path_tidak_dikenal_menjawab_404(self):
        status, _ = ambil("/tidak-ada")
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()
