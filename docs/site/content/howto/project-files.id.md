# Berkas proyek dan mana yang boleh diubah

`autore init` menulis empat berkas pipeline ke dalam proyekmu. Dengan `--kode contoh`
(atau saat mode manual mengisi folder kosong) ia juga menambahkan aplikasi contoh,
tesnya, dan `.gitignore` — tujuh berkas untuk contoh Python. **Dua milikmu** (aplikasi
dan tesnya); **lima milik pipeline** — itulah yang membuat aplikasinya bisa dipasang,
dan Jenkins membacanya di setiap build.

## Petanya

| Berkas | Milik | Boleh dihapus? | Akibatnya |
| --- | --- | --- | --- |
| `app.py` (`main.py`, `run.py`, `manage.py`) | kamu | **ganti bebas** | Container menjalankan berkas ini. Semua yang dilihat pengguna ada di sini |
| `test_app.py` | kamu | **boleh, kalau kamu punya tes sendiri** | Build lalu hanya memastikan kodenya bisa dikompilasi |
| `Dockerfile` | pipeline | **jangan** | Resep yang membungkus aplikasi. Tanpanya build berhenti di langkah pertama |
| `Jenkinsfile` | pipeline | **jangan** | Menyimpan nama aplikasi, port, dan `healthPath`. Jenkins membacanya untuk menjalankan gate |
| `.dockerignore` | pipeline | **jangan** | Menahan `.env`, kunci, dan sampah build agar tidak masuk ke image |
| `VERSION` | pipeline | **jangan** | Versi aplikasi yang dibaca gerbang sebelum promosi production |
| `.gitignore` | pipeline | **jangan** | Menahan sampah dan credential agar tidak masuk ke git |

!!! tip "Pegangan sederhana"
    Kalau bukan kamu yang menulisnya, jangan dihapus. Ubah `app.py` dan `test_app.py`;
    biarkan lima berkas pipeline apa adanya sampai kamu tahu persis akibat perubahannya.

## Autore memindai dulu sebelum menulis

`init` membaca folder Anda lebih dulu lalu mencetak temuannya: berkas pipeline apa
yang sudah ada beserta port di dalamnya (`Dockerfile` -> `EXPOSE`, `Jenkinsfile`
-> `deployPort`), stack yang terdeteksi, dan berkas versi yang akan dibaca gerbang
versi. Berkas pipeline yang sudah ada tidak ditimpa diam-diam: tanpa `--force`, mode
otomatis berhenti dan menyebut berkasnya, sedangkan `--manual` bertanya dulu sebelum
mengganti `Dockerfile`/`Jenkinsfile`. Kalau `Jenkinsfile` itu memakai `deployPort`
berbeda dari yang dipesan server, laporannya menyebutkan hal itu alih-alih
mengubahnya.

Repositori yang sudah punya `Dockerfile`/`Jenkinsfile` sendiri lebih baik
**disambungkan** daripada di-`init` ulang: `autore connect --repo <owner>/<repo>`
mempertahankan berkas Anda dan hanya menambah yang belum ada — lihat
[Sambungkan repo yang sudah ada](connect.id.md).

## Di dalam `app.py`: tiga zona

Kode contoh disusun dalam tiga zona. Dua wajib tinggal; satu milikmu.

- **Kerangka server** — `import`, kelas `Handler`, `_send`, `make_server`, dan blok
  `if __name__ == "__main__":`. Ini mesin yang membuat prosesnya mendengarkan port.
  Kalau dihapus, container menyala, tidak menemukan apa pun untuk dijalankan, lalu mati.
- **Pintu health** — cabang yang menjawab path health dengan `{"status": "ok"}`. Gate
  deploy mengetuk di sini sebelum memasang aplikasi; tanpa jawaban, deploy ditolak.
  Kontraknya ada di [Health check](../concepts/health.md).
- **Aplikasimu** — logika, halaman, alamat tambahan. Ganti semuanya sesuka hati.

Ketiga zona itu ditandai langsung di dalam berkasnya: `ZONA 1 — KERANGKA SERVER` dan
`ZONA 2 — PINTU HEALTH` bertanda **JANGAN DIHAPUS**, sedangkan `ZONA 3 — ISIMU` bertanda
**BOLEH DIGANTI / DIHAPUS**. Kamu tidak perlu menghafal daftar di atas.

```python
"""Aplikasimu — kerangka pipeline dari Autore, isi dari kamu."""

# zona 1: kerangka server — biarkan
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

# zona 3: aplikasimu — ganti dengan apa pun
def hitung(a, b, op):
    ...


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":  # zona 2: pintu health — wajib
            self._send(200, "application/json", json.dumps({"status": "ok"}))
        elif self.path == "/":  # zona 3: aplikasimu — ganti
            self._send(200, "text/html; charset=utf-8", halaman())
        else:
            self._send(404, "text/plain; charset=utf-8", "Not Found")

    def _send(self, status, content_type, body):  # zona 1 — biarkan
        ...


def make_server(host, port):  # zona 1 — biarkan
    return HTTPServer((host, port), Handler)


if __name__ == "__main__":  # zona 1 — biarkan
    make_server("0.0.0.0", 8000).serve_forever()
```

## Dua syarat yang tidak bisa ditawar

Apa pun isinya, pertahankan dua hal ini:

1. **Mendengarkan di port yang dipilih `init`** — 8000 untuk Python, 3000 untuk Node,
   8080 untuk Java, Go, ASP.NET, dan PHP.
2. **Menjawab path health** dengan JSON yang `status`-nya `ok` (atau `UP` milik Spring).

Sisanya — alamat, HTML, library, susunan folder — milikmu. Mengganti nama path health juga
boleh, tapi beri tahu Autore: `autore init --health-path /sehat`, atau set `healthPath` di
`Jenkinsfile`. Kalau tidak, gate tetap mengetuk path lama, mendapat 404, dan deploy berhenti.

## Menambah berkas

- `requirements.txt` — dependensi Python tambahan; Dockerfile hasil generate memasangnya
  otomatis begitu berkasnya ada.
- `package.json`, `pom.xml`, `go.mod`, `*.csproj`, `composer.json` — cara yang sama untuk
  stack lain. Untuk .NET, Dockerfile hasil generate membangun `.csproj` dan gerbang
  versi membaca `<Version>` di berkas itu. Untuk PHP, Dockerfile menjalankan `composer install`
  bila `composer.json` ada.
- Modul, template, dan folder statis baru — bebas. Dockerfile menyalin seluruh folder proyek
  (`COPY . .`), jadi berkas baru ikut terbawa ke image.

## Contoh nyata: mengganti kode contoh dengan aplikasimu

1. Buka `app.py`, ganti isinya, pertahankan tiga zona di atas.
2. Pertahankan port dan pintu health.
3. Jalankan `autore dev`, buka URL yang dicetak, dan ketuk `/health` sekali di browser.
4. Push. Pipeline memeriksa kontrak yang sama — yang lulus di laptopmu lulus di sana.

Menghapus `test_app.py` aman: build lalu hanya memastikan kodenya bisa dikompilasi
(lihat [Perintah CLI](../reference/cli.id.md)). Menghapus `Dockerfile` atau `Jenkinsfile`
tidak aman — dua berkas itu *adalah* pipeline-nya.

## Terkait

- [Health check](../concepts/health.id.md) — apa yang sebenarnya diperiksa gate.
- [Perintah CLI](../reference/cli.id.md) — semua flag `init`, termasuk `--kode` dan `--health-path`.
- [Mulai cepat](../get-started.id.md) — alur pertama kali dari awal.
