#!/usr/bin/env python3
"""Test fixture untuk check-content.py (stdlib unittest, tanpa sumber repo asli)."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECKER = Path(__file__).with_name("check-content.py")
SITE = Path(__file__).resolve().parents[1]
DOCS = SITE.parent

# Halaman wajib situs operasional. Ditambah per task; pasangan bahasa wajib ada.
REQUIRED_PAGES = (
    "howto/daily-workflow",
    "concepts/release-evidence",
    "runbooks/RUNBOOK-ACCESS",
    "runbooks/RUNBOOK-CREDENTIALS",
    "runbooks/RUNBOOK-INCIDENT",
    "runbooks/RUNBOOK-UPGRADE",
    "runbooks/RUNBOOK-BACKUP-RESTORE",
)

MKDOCS_OK = """site_name: Fixture
docs_dir: content
markdown_extensions:
  - pymdownx.snippets:
      base_path: ["../.."]
      check_paths: true
nav:
  - Overview: index.md
  - Concepts:
      - Pipeline: concepts/pipeline.md
"""


def write(root, rel, text=""):
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


class CheckContentTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.site = self.root / "docs" / "site"
        self.site.mkdir(parents=True)
        self.make_complete()

    def make_complete(self):
        write(self.site, "properdocs.yml", MKDOCS_OK)
        write(self.site, "content/index.md",
              "# Home\n\n[Pipeline](concepts/pipeline.md) "
              "[anchor](concepts/pipeline.md#pipeline) "
              "[self](#home) [ext](https://example.com/x) "
              "[mail](mailto:a@b.c)\n"
              "[route](/concepts/pipeline/) [id route](/id/concepts/pipeline/)\n")
        write(self.site, "content/index.id.md", "# Beranda\n")
        write(self.site, "content/concepts/pipeline.md",
              "# Pipeline\n\n```sh\n--8<-- \"scripts/deploy.sh\"\n```\n"
              "--8<-- \"docs/RUNBOOK.md\"\n")
        write(self.site, "content/concepts/pipeline.id.md", "# Tahap\n")
        write(self.root, "docs/RUNBOOK.md", "# Runbook\n")
        write(self.root, "scripts/deploy.sh", "#!/bin/sh\n")

    def run_checker(self):
        return subprocess.run(
            [sys.executable, str(CHECKER), str(self.site)],
            capture_output=True, text=True)

    def assert_clean(self):
        result = self.run_checker()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def assert_violation(self, needle):
        result = self.run_checker()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn(needle, result.stdout)

    def test_complete_fixture_passes(self):
        self.assert_clean()

    def test_link_with_title_still_resolved(self):
        # Tautan bergaya `[teks](target "Judul")`: target tetap diperiksa,
        # judul diabaikan (dulu satu regex, sekarang dipecah di Python).
        write(self.site, "content/index.md",
              "# Home\n\n[ok](concepts/pipeline.md \"Judul\") "
              "[broken](hilang.md \"Judul\")\n")
        self.assert_violation("target link tidak ada: hilang.md")

    def test_heading_trailing_spaces_and_explicit_anchor(self):
        # Spasi ekor sebelum `{#anchor}` tidak boleh membuat id hilang.
        write(self.site, "content/concepts/pipeline.md",
              "# Pipeline\n\n## Bagian   {#bagian}\n")
        write(self.site, "content/index.md",
              "# Home\n\n[ke bagian](concepts/pipeline.md#bagian)\n")
        self.assert_clean()

    def test_missing_indonesian_pair(self):
        (self.site / "content/concepts/pipeline.id.md").unlink()
        self.assert_violation("pipeline.id.md")

    def test_orphan_indonesian_page(self):
        write(self.site, "content/lonely.id.md", "# Yatim\n")
        self.assert_violation("lonely.id.md")

    def test_missing_relative_link_target(self):
        write(self.site, "content/index.md", "# Home\n\n[broken](nowhere.md)\n")
        self.assert_violation("nowhere.md")

    def test_missing_parent_relative_link_target(self):
        write(self.site, "content/concepts/pipeline.md",
              "# Pipeline\n\n[broken](../nowhere.md#frag)\n")
        self.assert_violation("nowhere.md")

    def test_missing_root_relative_route(self):
        write(self.site, "content/index.md", "# Home\n\n[broken](/nowhere/)\n")
        self.assert_violation("/nowhere/")

    def test_missing_indonesian_root_relative_route(self):
        write(self.site, "content/index.md", "# Home\n\n[broken](/id/nowhere/)\n")
        self.assert_violation("/id/nowhere/")

    def test_missing_snippet_target(self):
        write(self.site, "content/concepts/pipeline.md",
              "# Pipeline\n\n--8<-- \"docs/MISSING.md\"\n")
        self.assert_violation("docs/MISSING.md")

    def test_nav_points_to_missing_page(self):
        write(self.site, "properdocs.yml", MKDOCS_OK.replace(
            "concepts/pipeline.md", "concepts/missing.md"))
        self.assert_violation("concepts/missing.md")

    def test_nav_shorthand_missing_page(self):
        write(self.site, "properdocs.yml", MKDOCS_OK + "  - missing.md\n")
        self.assert_violation("missing.md")

    def test_nav_quoted_shorthand_missing_page(self):
        write(self.site, "properdocs.yml", MKDOCS_OK + "  - \"missing.md\"\n")
        self.assert_violation("missing.md")

    def test_missing_heading_anchor(self):
        write(self.site, "content/index.md", "# Home\n\n[broken](concepts/pipeline.md#tahap)\n")
        self.assert_violation("tahap")

    def test_missing_same_page_anchor(self):
        write(self.site, "content/index.md", "# Home\n\n[broken](#nowhere)\n")
        self.assert_violation("nowhere")

    def test_relative_link_outside_content(self):
        write(self.root, "docs/site/outside.md", "# Outside\n")
        write(self.site, "content/index.md", "# Home\n\n[escaped](../outside.md)\n")
        self.assert_violation("di luar content")

    def test_directory_route_to_index_page(self):
        write(self.site, "content/section/index.md", "# Section\n")
        write(self.site, "content/section/index.id.md", "# Bagian\n")
        write(self.site, "content/index.md", "# Home\n\n[dir](/section/)\n")
        self.assert_clean()



class RequiredPagesTest(unittest.TestCase):
    """Manifest situs nyata: setiap halaman rencana ada bilingual dan di-nav."""

    def test_required_pages_exist_in_both_languages(self):
        missing = [
            f"{page}{suffix}.md"
            for page in REQUIRED_PAGES
            for suffix in ("", ".id")
            if not (SITE / "content" / f"{page}{suffix}.md").is_file()
        ]
        self.assertEqual(missing, [], f"halaman wajib belum ada: {missing}")

    def test_required_pages_in_navigation(self):
        config = (SITE / "properdocs.yml").read_text(encoding="utf-8")
        missing = [page for page in REQUIRED_PAGES if f"{page}.md" not in config]
        self.assertEqual(missing, [], f"halaman wajib tidak ada di nav: {missing}")

    def test_high_risk_runbooks_are_not_presented_as_live_procedures(self):
        watchdog = (DOCS / "RUNBOOK-WATCHDOG.md").read_text(encoding="utf-8")
        watchdog_en = (SITE / "content/runbooks/RUNBOOK-WATCHDOG.md").read_text(encoding="utf-8")
        promote = (DOCS / "RUNBOOK-PROMOTE.md").read_text(encoding="utf-8")
        rollback = (DOCS / "RUNBOOK-ROLLBACK.md").read_text(encoding="utf-8")
        self.assertIn("Draft — instalasi dan uji live belum diverifikasi", watchdog)
        self.assertIn("mencatat `akan_rollback`", watchdog)
        self.assertIn("bukan bukti rollback atau pemulihan berhasil", watchdog)
        self.assertIn("aplikasi uji **nonproduction yang terisolasi**", watchdog)
        self.assertIn("jalur pemulihan yang sudah disetujui", watchdog)
        self.assertIn("Periksa dan cadangkan file environment per-app yang sudah ada", watchdog)
        self.assertIn("jangan jalankan pengujian", watchdog)
        self.assertNotIn("docker stop <app>-production", watchdog)
        self.assertNotIn("sudo tee", watchdog)
        self.assertIn("Draft — installation and live testing not verified", watchdog_en)
        self.assertIn("Dry-run logs `akan_rollback`", watchdog_en)
        self.assertIn("isolated non-production test app only", watchdog_en)
        self.assertIn("approved recovery path", watchdog_en)
        self.assertIn("Inspect and back up the existing per-app environment file", watchdog_en)
        self.assertIn("If no safe non-production target", watchdog_en)
        self.assertNotIn("docker stop <app>-production", watchdog_en)
        self.assertNotIn("sudo tee", watchdog_en)
        for page in (promote, rollback):
            self.assertIn("Draft — prosedur live belum diverifikasi", page)
            self.assertIn("Hentikan semua penulis ke ledger terlebih dahulu", page)
            self.assertIn("validasi salinan offline/fixture", page)
            self.assertIn("Tidak ada perintah edit manual yang diberikan", page)

    def test_version_gate_and_retention_claims_are_present(self):
        """Gerbang versi dan retensi/logrotate: klaim EN dan ID harus ada di halaman."""
        for suffix, judul, status in (
            ("", "## Application version gate (stage 1b)", "VERSI_STATUS=tiada"),
            (".id", "## Gerbang versi aplikasi (stage 1b)", "VERSI_STATUS=tiada"),
        ):
            pipeline = (SITE / f"content/concepts/pipeline{suffix}.md").read_text(encoding="utf-8")
            self.assertIn(judul, pipeline)
            self.assertIn(status, pipeline)
            self.assertIn(".versi-skip", pipeline)
            self.assertIn("1b |", pipeline)
        watchdog_id = (DOCS / "RUNBOOK-WATCHDOG.md").read_text(encoding="utf-8")
        watchdog_en = (SITE / "content/runbooks/RUNBOOK-WATCHDOG.md").read_text(encoding="utf-8")
        self.assertIn("## Retensi image dan rotasi log", watchdog_id)
        self.assertIn("autore-retensi-image.timer", watchdog_id)
        self.assertIn("registry Nexus, ledger, dan log Jenkins tidak disentuh", watchdog_id)
        self.assertIn("## Image retention and log rotation", watchdog_en)
        self.assertIn("autore-retensi-image.timer", watchdog_en)
        self.assertIn("the Nexus registry, the ledger, and Jenkins logs are not touched", watchdog_en)
        for suffix, jangkar in (("", "optional `versi` field"), (".id", "bidang `versi` opsional")):
            halaman = (SITE / f"content/concepts/release-evidence{suffix}.md").read_text(encoding="utf-8")
            self.assertIn(jangkar, halaman)

    def test_deploy_preflight_and_archive_scope_are_explicit(self):
        for suffix in ("", ".id"):
            daily = (SITE / f"content/howto/daily-workflow{suffix}.md").read_text(encoding="utf-8")
            cli = (SITE / f"content/reference/cli{suffix}.md").read_text(encoding="utf-8")
            self.assertIn("push `main`", cli)
            self.assertIn("force-push", cli)
            self.assertIn("Jenkins", cli)
            self.assertIn("credential", cli.lower())
            self.assertIn("git status", daily)
            self.assertIn("git diff", daily)
        for page in ("index.md", "index.id.md"):
            text = (SITE / "content" / page).read_text(encoding="utf-8")
            self.assertNotIn("docs/plans/", text)
            self.assertNotIn("docs/superpowers/", text)
            self.assertIn("runbook", text.lower())
        readme = (SITE / "README.md").read_text(encoding="utf-8")
        self.assertIn("canonical `docs/runbook-*.md` sources", readme.lower())
        self.assertIn("included as snippets", readme.lower())

    def test_english_pages_label_scope_and_ui_permissions(self):
        incident = (SITE / "content/runbooks/RUNBOOK-INCIDENT.md").read_text(encoding="utf-8")
        upgrade = (SITE / "content/runbooks/RUNBOOK-UPGRADE.md").read_text(encoding="utf-8")
        daily = (SITE / "content/howto/daily-workflow.md").read_text(encoding="utf-8")
        access = (SITE / "content/runbooks/RUNBOOK-ACCESS.md").read_text(encoding="utf-8")
        credentials = (SITE / "content/runbooks/RUNBOOK-CREDENTIALS.md").read_text(encoding="utf-8")
        credentials_id = (DOCS / "RUNBOOK-CREDENTIALS.md").read_text(encoding="utf-8")
        self.assertIn("Draft for live steps", incident)
        self.assertIn("## Triage symptoms to evidence, safe action, and escalation", incident)
        self.assertIn("Do not delete Docker volumes", incident)
        self.assertIn("Draft for every live upgrade", upgrade)
        self.assertIn("## Preflight — required before every component", upgrade)
        self.assertIn("No one-line rollback command", upgrade)
        self.assertIn("The **Rollback Production** button is hidden", daily)
        self.assertIn("API rejects those roles with HTTP `403`", daily)
        self.assertIn("The **Rollback Staging** button is shown to `qa`", daily)
        self.assertIn("The **Promote to Production** button", daily)
        self.assertIn("**Rollback Production**", daily)
        self.assertIn("Settings — Users & Roles", access)
        self.assertIn("**Add**", access)
        self.assertIn("**Save**", access)
        self.assertIn("creates a backup file", access)
        self.assertIn("preserves at least one `admin`", access)
        self.assertIn("saving rejects the stale revision with HTTP `409`", access)
        self.assertIn("For an environment-supplied allowlist, the page is read-only", access)
        self.assertIn("best-effort", credentials.lower())
        self.assertIn("best-effort", credentials_id.lower())

    def test_english_promote_and_rollback_procedures_are_translated_and_draft(self):
        promote = (SITE / "content/runbooks/RUNBOOK-PROMOTE.md").read_text(encoding="utf-8")
        rollback = (SITE / "content/runbooks/RUNBOOK-ROLLBACK.md").read_text(encoding="utf-8")
        for page in (promote, rollback):
            self.assertIn("Draft — live procedure not verified", page)
            self.assertIn("Do not execute a live", page)
            self.assertIn("coordinate all ledger writers before any live-file change", page)
            self.assertIn("validate a copied offline fixture", page)
            self.assertIn("No manual-edit command is provided", page)
        for heading in (
            "## What promotion means",
            "## Prerequisites",
            "## Who may promote",
            "## Route 1 — dashboard UI (production)",
            "## Route 2 — API",
            "## Route 3 — direct Jenkins (emergency)",
            "## What runs behind the scenes",
            "## Verification after promotion",
            "## If promotion fails",
            "## Prohibitions",
        ):
            self.assertIn(heading, promote)
        self.assertIn("**Promote to Production**", promote)
        self.assertIn("role `admin`", promote)
        self.assertIn("four-eyes rule", promote)
        self.assertIn("## What rollback means", rollback)
        self.assertIn("## Who may roll back", rollback)
        self.assertIn("## Route 1 — dashboard UI (staging or production)", rollback)
        self.assertIn("## Route 2 — API (staging or production)", rollback)
        self.assertIn("**Rollback Production**", rollback)
        self.assertIn("select **Rollback Staging** (`qa` and above)", rollback)
        self.assertIn("`403` | Insufficient role; production requires `admin`", rollback)
        self.assertIn("## Verification after rollback", rollback)
        self.assertIn("## If rollback fails", rollback)


if __name__ == "__main__":
    unittest.main()
