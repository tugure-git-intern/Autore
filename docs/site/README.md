# Situs dokumentasi Autore

Situs statis (MkDocs Material) yang disajikan nginx di VPS kantor:
**http://192.168.0.89/** — versi Indonesia di `/id/`.

## Struktur

```text
docs/site/
├── mkdocs.yml          # tema, plugin i18n, nav
├── requirements.txt    # versi paket yang dipin
├── deploy.sh           # build + kirim ke VPS
├── content/            # halaman; tiap halaman punya pasangan .md dan .id.md
└── build/              # hasil build, TIDAK di-commit (.gitignore)
```

## Menambah halaman

1. Tulis `content/judul.md` (Inggris) **dan** `content/judul.id.md` (Indonesia).
2. Tambahkan entri ke `nav:` di `mkdocs.yml`.
3. Build: `./deploy.sh --build`.

Nav hanya boleh memuat halaman yang sudah ada — target kosong menghasilkan
warning, dan warning diperlakukan sebagai bug di sini.

## Aturan isi

- **Dua bahasa harus benar-benar dua bahasa.** File `.md` berisi bahasa Inggris,
  `.id.md` berisi Indonesia. Kalau isinya sama, pencarian jadi ambigu: hasil
  pencarian versi Indonesia bisa melempar pembaca ke halaman Inggris.
- **Runbook tidak diduplikasi.** Halaman runbook cuma menyisipkan
  `docs/RUNBOOK-*.md` lewat `pymdownx.snippets`, jadi sumbernya tetap satu.
- **Arsip internal tidak dipublish.** `docs/plans/`, `docs/superpowers/`,
  `docs/prd-*.md`, `docs/plan-fase-2-*.md` sengaja di luar `nav`.

## Build & deploy

```bash
./deploy.sh --build   # build lokal saja
./deploy.sh           # build lalu kirim ke vps:/var/www/autore-docs
```

Venv: `~/.venvs/mkdocs-autore` (bisa diubah lewat `AUTORE_DOCS_VENV`).
VPS dan target bisa diubah lewat `AUTORE_DOCS_VPS` / `AUTORE_DOCS_TARGET`.

## Catatan nginx

Vhost ada di `vps:/etc/nginx/sites-available/autore-docs.conf`, root
`/var/www/autore-docs`, `try_files $uri $uri/ $uri/index.html =404`.
`navigation.instant` sengaja dimatikan karena tidak kompatibel dengan language
switcher milik `mkdocs-static-i18n`.
