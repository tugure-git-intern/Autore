#!/usr/bin/env python3
"""Gate isi situs dokumentasi: pasangan bilingual, link, snippet, dan nav.

Pemakaian: python3 check-content.py docs/site
Stdlib saja. Keluar 1 dan mencetak semua pelanggaran (path:nomor baris).
"""
import re
import sys
import unicodedata
from pathlib import Path
from urllib.parse import unquote, urlsplit

# Target tautan diambil utuh lalu dipecah di Python: satu regex dengan dua
# kuantifier bersebelahan (`[^)\s]+` diikuti `[^)]*`) membuat waktu proses
# kuadratik pada baris panjang — SonarQube menandainya sebagai super-linear.
LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)]*)\)")
SNIPPET_RE = re.compile(r"--8<--\s*[\"']([^\"']+)[\"']")
SKIP_SCHEMES = frozenset({"http", "https", "mailto", "tel"})
BASE_PATH_RE = re.compile(r"^\s*base_path:\s*\[(.*?)\]")
ATTR_ID_RE = re.compile(r"\{#([^}\s]+)\}$")
HTML_ID_RE = re.compile(r"<a[^>]+(?:id|name)=[\"']([^\"']+)[\"']")
INLINE_LINK_RE = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")
TAG_RE = re.compile(r"<[^>]+>")
NON_SLUG_RE = re.compile(r"[^\w\s-]")
SPACE_RE = re.compile(r"[-\s]+")


def slugify(text):
    """Generate Python-Markdown-style anchor slug for ordinary headings."""
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    return SPACE_RE.sub("-", NON_SLUG_RE.sub("", ascii_text).strip().lower())


def nav_target(line):
    """Ambil target `.md` dari satu baris `nav:`; None kalau bukan entri nav.

    Dulu ini satu regex dengan beberapa kuantifier yang saling menimpa
    (`\\s+` lalu `[^:\\n]+`) sehingga rawan backtracking; memecahnya per langkah
    membuat waktunya linear dan lebih mudah dibaca.
    """
    entry = line.strip()
    if not entry.startswith("-"):
        return None
    entry = entry[1:].strip()
    if ":" in entry:
        entry = entry.rsplit(":", 1)[1].strip()
    entry = entry.strip("\"'")
    return entry if entry.endswith(".md") else None


def heading_text(line):
    """Teks judul ATX (`## Judul`) tanpa `#` dan spasi tepi; None kalau bukan judul.

    Sengaja tanpa regex: pola `\\s+(.*?)\\s*$` yang lama rawan backtracking.
    """
    hashes = len(line) - len(line.lstrip("#"))
    if not 1 <= hashes <= 6:
        return None
    rest = line[hashes:]
    if not rest or rest[0] not in " \t":
        return None
    return rest.strip()


class Checker:
    def __init__(self, site):
        self.site = site.resolve()
        self.content = (self.site / "content").resolve()
        self.violations = []
        self.snippet_bases = [self.site]
        self._read_config()

    def _read_config(self):
        config = self.site / "properdocs.yml"
        self.config_lines = []
        if not config.is_file():
            self.violations.append(("properdocs.yml", 1, "properdocs.yml tidak ada"))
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
            target = nav_target(line)
            if target is None:
                continue
            if not (self.content / target).is_file():
                self.report(self.site / "properdocs.yml", lineno,
                            f"target nav tidak ada: {target}")

    def _snippet_path(self, target):
        for base in self.snippet_bases:
            path = (base / target).resolve()
            if path.is_file():
                return path
        return None

    def _lines(self, page, owner, stack=(), at=None):
        """Expand quoted snippets before checking page links and anchors."""
        lines = []
        for lineno, line in enumerate(page.read_text(encoding="utf-8").splitlines(), 1):
            match = SNIPPET_RE.search(line)
            if not match:
                lines.append((at or lineno, line))
                continue
            snippet = self._snippet_path(match.group(1))
            if snippet is None:
                self.report(owner, at or lineno,
                            f"target snippet tidak ada: {match.group(1)}")
            elif snippet not in stack:
                lines.extend(self._lines(snippet, owner, stack + (page,), at or lineno))
        return lines

    def _content_target(self, page, target):
        path, _, fragment = target.partition("#")
        path = unquote(path.split("?", 1)[0])
        fragment = unquote(fragment)
        if not path:
            candidate = page
        elif path.startswith("/"):
            route = path.lstrip("/")
            locale = ""
            if route.startswith("id/"):
                locale, route = ".id", route[3:]
            route = route.strip("/")
            if route.endswith(".md"):
                candidates = [self.content / route]
            elif route:
                candidates = [self.content / f"{route}.md",
                              self.content / route / "index.md"]
            else:
                candidates = [self.content / "index.md"]
            if locale:
                candidates = [
                    c if c.name.endswith(".id.md")
                    else c.with_name(c.name[:-3] + ".id.md")
                    for c in candidates
                ]
            candidates = [c.resolve() for c in candidates]
            candidate = next((c for c in candidates if c.is_file()), candidates[0])
        else:
            candidate = (page.parent / path).resolve()
        if not candidate.is_relative_to(self.content):
            return None, fragment
        if page.name.endswith(".id.md") and not candidate.name.endswith(".id.md"):
            pair = candidate.with_name(candidate.stem + ".id.md")
            if pair.is_file():
                candidate = pair
        return candidate, fragment

    def heading_ids(self, page):
        ids = set()
        counts = {}
        in_fence = False
        for _, line in self._lines(page, page):
            if line.lstrip().startswith(("```", "~~~")):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            ids.update(HTML_ID_RE.findall(line))
            text = heading_text(line)
            if text is None:
                continue
            attr = ATTR_ID_RE.search(text)
            if attr:
                ids.add(attr.group(1))
                continue
            text = INLINE_LINK_RE.sub(r"\1", text)
            text = TAG_RE.sub("", text).strip()
            base = slugify(text)
            if not base:
                continue
            count = counts.get(base, 0)
            ids.add(base if count == 0 else f"{base}_{count}")
            counts[base] = count + 1
        return ids

    def check_link(self, page, lineno, target):
        if urlsplit(target).scheme in SKIP_SCHEMES:
            return
        candidate, fragment = self._content_target(page, target)
        path = target.partition("#")[0].split("?", 1)[0]
        if candidate is None:
            self.report(page, lineno, f"target link di luar content situs: {path or target}")
            return
        if not candidate.is_file():
            self.report(page, lineno, f"target link tidak ada: {path or target}")
            return
        if fragment and fragment not in self.heading_ids(candidate):
            self.report(page, lineno, f"anchor tidak ada: {fragment}")

    def check_page(self, page):
        in_fence = False
        for lineno, line in self._lines(page, page):
            if line.lstrip().startswith(("```", "~~~")):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            for match in LINK_RE.finditer(line):
                # Isi kurung: `target` lalu opsional judul ("Judul"). Ambil
                # token pertama; penguraian di Python menghindari regex yang
                # rawan backtracking.
                target = match.group(1).split()
                if target:
                    self.check_link(page, lineno, target[0])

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
