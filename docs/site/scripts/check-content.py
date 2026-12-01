#!/usr/bin/env python3
"""Gate isi situs dokumentasi: pasangan bilingual, link, snippet, dan nav.

Pemakaian: python3 check-content.py docs/site
Stdlib saja. Keluar 1 dan mencetak semua pelanggaran (path:nomor baris).
"""
import re
import sys
from pathlib import Path

LINK_RE = re.compile(r"!?\[[^\]]*\]\(\s*([^)\s]+)[^)]*\)")
SNIPPET_RE = re.compile(r"--8<--\s*[\"']([^\"']+)[\"']")
SKIP_SCHEMES = ("http://", "https://", "mailto:", "tel:")
NAV_TARGET_RE = re.compile(r"^\s*-\s+[^:\n]+:\s*(\S+\.md)\s*$")
BASE_PATH_RE = re.compile(r"^\s*base_path:\s*\[(.*?)\]")


class Checker:
    def __init__(self, site):
        self.site = site.resolve()
        self.content = self.site / "content"
        self.violations = []
        self.snippet_bases = [self.site]
        self._read_config()

    def _read_config(self):
        config = self.site / "mkdocs.yml"
        self.config_lines = []
        if not config.is_file():
            self.violations.append(("mkdocs.yml", 1, "mkdocs.yml tidak ada"))
            return
        self.config_lines = config.read_text(encoding="utf-8").splitlines()
        for line in self.config_lines:
            match = BASE_PATH_RE.match(line)
            if match:
                bases = re.findall(r"[\"']([^\"']+)[\"']", match.group(1))
                self.snippet_bases = [
                    (self.site / base).resolve() for base in bases
                ] or [self.site]

    def report(self, path, line, message):
        try:
            rel = path.resolve().relative_to(self.site)
        except ValueError:
            rel = path
        self.violations.append((str(rel), line, message))

    def check_pairs(self):
        for page in sorted(self.content.rglob("*.md")):
            if page.name.endswith(".id.md"):
                source = page.with_name(page.name[: -len(".id.md")] + ".md")
                if not source.is_file():
                    self.report(page, 1,
                                f"halaman Indonesia tanpa sumber Inggris: {source.name}")
            else:
                pair = page.with_name(page.stem + ".id.md")
                if not pair.is_file():
                    self.report(page, 1, f"pasangan Indonesia tidak ada: {pair.name}")

    def check_nav(self):
        in_nav = False
        for lineno, line in enumerate(self.config_lines, 1):
            if line and not line[0].isspace():
                in_nav = line.strip() == "nav:"
                continue
            if not in_nav:
                continue
            match = NAV_TARGET_RE.match(line)
            if match and not (self.content / match.group(1)).is_file():
                self.report(self.site / "mkdocs.yml", lineno,
                            f"target nav tidak ada: {match.group(1)}")

    def check_snippet(self, page, lineno, target):
        if not any((base / target).is_file() for base in self.snippet_bases):
            self.report(page, lineno, f"target snippet tidak ada: {target}")

    def check_link(self, page, lineno, target):
        if target.startswith(SKIP_SCHEMES) or target.startswith("#"):
            return
        path = target.split("#", 1)[0].split("?", 1)[0]
        if not path:
            return
        if path.startswith("/"):
            route = path.lstrip("/")
            locale = ""
            if route.startswith("id/"):
                locale, route = ".id", route[3:]
            if not route:
                route = "index"
            if not route.endswith(".md"):
                route = route.rstrip("/") + ".md"
            if locale and not route.endswith(".id.md"):
                route = route[: -len(".md")] + ".id.md"
            candidate = self.content / route
            if not candidate.is_file():
                self.report(page, lineno, f"route tidak ada: {path}")
        elif not (page.parent / path).resolve().is_file():
            self.report(page, lineno, f"target link tidak ada: {path}")

    def check_page(self, page):
        in_fence = False
        for lineno, line in enumerate(
                page.read_text(encoding="utf-8").splitlines(), 1):
            if line.lstrip().startswith(("```", "~~~")):
                in_fence = not in_fence
                continue
            for match in SNIPPET_RE.finditer(line):
                self.check_snippet(page, lineno, match.group(1))
            if in_fence:
                continue
            for match in LINK_RE.finditer(line):
                self.check_link(page, lineno, match.group(1))

    def run(self):
        if not self.content.is_dir():
            self.report(self.content, 1, "direktori content tidak ada")
        else:
            self.check_pairs()
            for page in sorted(self.content.rglob("*.md")):
                self.check_page(page)
        self.check_nav()
        for rel, line, message in self.violations:
            location = f"{rel}:{line}" if line else rel
            print(f"{location}: {message}")
        if self.violations:
            print(f"{len(self.violations)} pelanggaran ditemukan")
            return 1
        print("check-content: OK")
        return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(f"pemakaian: {sys.argv[0]} <root situs, mis. docs/site>")
    sys.exit(Checker(Path(sys.argv[1])).run())
