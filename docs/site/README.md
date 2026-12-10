# Situs dokumentasi Autore

Situs statis (tema shadcn di atas ProperDocs) yang disajikan nginx di VPS kantor:
**http://192.168.0.89/** — versi Indonesia di `/id/`.

## Struktur

```text
docs/site/
├── properdocs.yml      # tema, plugin i18n, nav
├── requirements.txt    # versi paket yang dipin
├── deploy.sh           # build + kirim ke VPS
├── scripts/            # check-content.py (gate isi) + test-check-content.py
├── overrides/          # template yang ditimpa: header + pemilih bahasa
├── content/            # halaman; tiap halaman punya pasangan .md dan .id.md
└── build/              # hasil build, TIDAK di-commit (.gitignore)
```

## Menambah halaman

1. Tulis `content/judul.md` (Inggris) **dan** `content/judul.id.md` (Indonesia).
2. Tambahkan entri ke `nav:` di `properdocs.yml`.
3. Build: `bash ./deploy.sh --build`.

Nav hanya boleh memuat halaman yang sudah ada — target kosong menghasilkan
warning, dan warning diperlakukan sebagai bug di sini.

## Aturan isi

- **Dua bahasa harus benar-benar dua bahasa.** File `.md` berisi bahasa Inggris,
  `.id.md` berisi Indonesia. Kalau isinya sama, pencarian jadi ambigu: hasil
  pencarian versi Indonesia bisa melempar pembaca ke halaman Inggris.
- **Runbooks are not duplicated across languages.** Indonesian pages include the canonical `docs/RUNBOOK-*.md` sources as snippets. English pages are translated equivalents; keep them aligned with those sources and label any page that remains summary-only or unverified.
- **Runbook sources are not excluded archives.** Canonical `docs/RUNBOOK-*.md` sources are included as snippets on the published pages that reference them. Other internal archive documents are excluded from the published site entirely; the published nav never links them.

## Build & deploy

`scripts/check-content.py` (stdlib, tanpa dependency) wajib lulus sebelum build
dan deploy; `deploy.sh` menjalankannya otomatis. Checker memeriksa pasangan
`.md`/`.id.md`, target link relatif, route root-relative (`/foo/` dan `/id/foo/`),
target snippet `--8<--`, dan keberadaan file nav. URL `http(s)://`, `mailto:`,
dan anchor dalam halaman yang sama diabaikan. Testnya:
`python3 docs/site/scripts/test-check-content.py` (fixture `TemporaryDirectory`,
bukan sumber repo).

```bash
bash ./deploy.sh --build   # checker + strict build lokal saja
# Publikasi mengirim hasil build ke VPS kantor; jalankan hanya setelah izin eksplisit.
bash ./deploy.sh
```

`deploy.sh` tidak executable di git, jadi panggil lewat `bash`. Jangan jalankan
baris publikasi untuk validasi lokal atau tanpa persetujuan pemilik layanan.

Build punya dua jalur dan `deploy.sh` memilihnya sendiri. Kalau venv ada
(`~/.venvs/mkdocs-autore`, bisa diubah lewat `AUTORE_DOCS_VENV`), properdocs dipanggil
langsung. Kalau venv belum ada tapi Docker hidup, build dijalankan di container
`python:3.12` (ubah lewat `AUTORE_DOCS_IMAGE` / `AUTORE_DOCS_DOCKER`) dengan
seluruh repo di-mount ke `/work` — tidak ada paket sistem yang perlu dipasang.
Image non-slim dipakai karena tema shadcn memanggil git saat build; git tidak
ada di image `-slim`.
Kalau keduanya tidak ada, skrip berhenti dan mencetak dua cara memperbaikinya.

Tesnya: `bash scripts/test-deploy-docs.sh` (venv dan docker palsu, tidak
menyentuh Docker sungguhan).

VPS dan target bisa diubah lewat `AUTORE_DOCS_VPS` / `AUTORE_DOCS_TARGET`.

## Catatan nginx

Vhost ada di `vps:/etc/nginx/sites-available/autore-docs.conf`, root
`/var/www/autore-docs`, `try_files $uri $uri/ $uri/index.html =404`.
Pemilih bahasa EN/ID bukan bawaan tema: shadcn tidak punya, jadi ditambahkan
lewat `overrides/templates/header.html` (tautan antar-locale memakai variabel
`i18n_config` dari `mkdocs-static-i18n`).
