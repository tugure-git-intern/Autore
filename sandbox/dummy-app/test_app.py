"""Tes contoh: menguji perilaku HTTP, bukan teks sapaan.

Ganti sapaan di app.py sesukamu — tes ini tetap hijau.
"""

import json
import os
import threading
import unittest
import urllib.error
import urllib.request
from unittest import mock

from app import make_server


class AppTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = make_server("127.0.0.1", 0)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def get(self, path):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{path}", timeout=5) as resp:
                return resp.status, resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            return err.code, err.read().decode("utf-8")

    def test_health_returns_ok(self):
        status, body = self.get("/health")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"status": "ok"})

    def test_root_returns_200_dan_ada_isi(self):
        status, body = self.get("/")
        self.assertEqual(status, 200)
        self.assertTrue(body.strip(), "halaman utama tidak boleh kosong")

    def test_root_menyertakan_app_version(self):
        with mock.patch.dict(os.environ, {"APP_VERSION": "1.2.3"}):
            status, body = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn("1.2.3", body)

    def test_unknown_path_returns_404(self):
        status, _ = self.get("/nope")
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()
