#!/usr/bin/env python3
"""Exercise backup and restore using temporary files only (stdlib)."""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
BACKUP_SCRIPT = REPO / "scripts" / "backup-ledger.py"


class RestoreDrillTest(unittest.TestCase):
    def test_fixture_backup_restore_never_touches_real_workspace(self):
        with tempfile.TemporaryDirectory(prefix="autore-restore-drill-") as tmp:
            workspace = Path(tmp)
            ledger = workspace / "release-state.json"
            backup_dir = workspace / "backup"
            retention_log = workspace / "image-retention.log"
            environments = workspace / "environments.json"
            original = json.dumps({
                "version": 1,
                "events": [{"kind": "approved", "app": "fixture", "build_number": 1}],
            }, separators=(",", ":")).encode("utf-8")
            ledger.write_bytes(original)
            environments.write_text(json.dumps({
                "fixture": {
                    "staging": {"target": "127.0.0.1", "deploy_port": 18081},
                    "production": {
                        "target": "127.0.0.1", "deploy_port": 18082,
                        "container_port": 8080,
                    },
                },
            }), encoding="utf-8")
            original_sha256 = hashlib.sha256(original).hexdigest()

            env = os.environ.copy()
            env.update({
                "AUTORE_WORKSPACE": str(workspace),
                "AUTORE_LEDGER": str(ledger),
                "AUTORE_BACKUP_DIR": str(backup_dir),
                "AUTORE_RETENTION_LOG": str(retention_log),
                "AUTORE_BACKUP_DAYS": "30",
                "AUTORE_LOG_MAX_BYTES": str(1024 * 1024),
                "AUTORE_LOG_KEEP_DAYS": "90",
            })
            result = subprocess.run(
                [sys.executable, str(BACKUP_SCRIPT), "--apply"],
                cwd=REPO,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual(hashlib.sha256(ledger.read_bytes()).hexdigest(), original_sha256)
            self.assertEqual(ledger.read_bytes(), original)
            backups = list(backup_dir.glob("release-state-*.json"))
            self.assertEqual(len(backups), 1, result.stdout)
            backup = backups[0]
            self.assertEqual(hashlib.sha256(backup.read_bytes()).hexdigest(), original_sha256)

            ledger.write_bytes(b"{corrupted fixture\n")
            corrupted_source = ledger.read_bytes()
            restore_target = workspace / "restore-target" / "release-state.json"
            restore_target.parent.mkdir(parents=True)
            shutil.copy2(backup, restore_target)

            self.assertEqual(ledger.read_bytes(), corrupted_source)
            self.assertEqual(hashlib.sha256(restore_target.read_bytes()).hexdigest(), original_sha256)
            restored = json.loads(restore_target.read_text(encoding="utf-8"))
            self.assertIsInstance(restored, dict)
            self.assertIsInstance(restored.get("events"), list)
            self.assertEqual(
                json.loads(environments.read_text(encoding="utf-8"))["fixture"]["staging"]["target"],
                "127.0.0.1",
            )
            for path in (ledger, backup, retention_log, environments, restore_target):
                self.assertTrue(path.resolve().is_relative_to(workspace.resolve()), path)

    def test_segment_archive_restore_without_legacy_ledger(self):
        """Segmen bulanan tetap ter-backup walau ledger lama sudah tidak ada."""
        with tempfile.TemporaryDirectory(prefix="autore-restore-drill-") as tmp:
            workspace = Path(tmp)
            segmen = workspace / "release-state"
            segmen.mkdir()
            isi = {
                "2026-11.jsonl": '{"id": "a", "ts": "2026-11-01T00:00:00Z"}\n',
                "2026-12.jsonl": '{"id": "b", "ts": "2026-12-01T00:00:00Z"}\n'
                '{"id": "c", "ts": "2026-12-02T00:00:00Z"}\n',
            }
            for nama, teks in isi.items():
                (segmen / nama).write_text(teks, encoding="utf-8")
            backup_dir = workspace / "backup"

            env = os.environ.copy()
            env.update({
                "AUTORE_WORKSPACE": str(workspace),
                "AUTORE_LEDGER": str(workspace / "release-state.json"),
                "AUTORE_SEGMEN_DIR": str(segmen),
                "AUTORE_BACKUP_DIR": str(backup_dir),
                "AUTORE_RETENTION_LOG": str(workspace / "image-retention.log"),
            })
            result = subprocess.run(
                [sys.executable, str(BACKUP_SCRIPT), "--apply"],
                cwd=REPO,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

            arsip = list(backup_dir.glob("release-state-*.tar.gz"))
            self.assertEqual(len(arsip), 1, result.stdout)
            target = workspace / "restore-target"
            target.mkdir()
            with tarfile.open(arsip[0]) as berkas:
                berkas.extractall(target, filter="data")
            for nama, teks in isi.items():
                dipulihkan = target / "release-state" / nama
                self.assertEqual(dipulihkan.read_text(encoding="utf-8"), teks)
                # Sumber tidak boleh berubah karena proses backup.
                self.assertEqual((segmen / nama).read_text(encoding="utf-8"), teks)


if __name__ == "__main__":
    unittest.main()
