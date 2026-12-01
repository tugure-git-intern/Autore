#!/usr/bin/env python3
"""Test fixture untuk check-content.py (stdlib unittest, tanpa sumber repo asli)."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECKER = Path(__file__).with_name("check-content.py")
SITE = Path(__file__).resolve().parents[1]

# Halaman wajib situs operasional. Ditambah per task; pasangan bahasa wajib ada.
REQUIRED_PAGES = (
    "howto/daily-workflow",
    "concepts/release-evidence",
    "runbooks/RUNBOOK-ACCESS",
    "runbooks/RUNBOOK-CREDENTIALS",
    "runbooks/RUNBOOK-INCIDENT",
    "runbooks/RUNBOOK-UPGRADE",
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
        write(self.site, "mkdocs.yml", MKDOCS_OK)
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
        write(self.site, "mkdocs.yml", MKDOCS_OK.replace(
            "concepts/pipeline.md", "concepts/missing.md"))
        self.assert_violation("concepts/missing.md")

    def test_nav_shorthand_missing_page(self):
        write(self.site, "mkdocs.yml", MKDOCS_OK + "  - missing.md\n")
        self.assert_violation("missing.md")

    def test_nav_quoted_shorthand_missing_page(self):
        write(self.site, "mkdocs.yml", MKDOCS_OK + "  - \"missing.md\"\n")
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
        config = (SITE / "mkdocs.yml").read_text(encoding="utf-8")
        missing = [page for page in REQUIRED_PAGES if f"{page}.md" not in config]
        self.assertEqual(missing, [], f"halaman wajib tidak ada di nav: {missing}")


if __name__ == "__main__":
    unittest.main()
