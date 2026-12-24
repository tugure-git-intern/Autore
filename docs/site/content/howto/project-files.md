# Project files and what to edit

`autore init` writes the four pipeline files into your project. With `--kode contoh`
(or when manual mode fills an empty folder) it also adds the sample app, its test,
and `.gitignore` — seven files for the Python sample. **Two are yours** (the app and
its test); **five belong to the pipeline** — they are what makes the app deployable,
and Jenkins reads them on every build.

## The map

| File | Whose | Delete it? | What happens |
| --- | --- | --- | --- |
| `app.py` (`main.py`, `run.py`, `manage.py`) | yours | **replace freely** | The container runs this file. Everything your users see lives here |
| `test_app.py` | yours | **yes, if you write your own tests** | The build then only checks that the code compiles |
| `Dockerfile` | pipeline | **no** | The recipe that wraps the app. Without it the build stops at the first step |
| `Jenkinsfile` | pipeline | **no** | Holds the app name, the ports and `healthPath`. Jenkins reads it to run the gates |
| `.dockerignore` | pipeline | **no** | Keeps `.env`, keys and build junk out of the image |
| `VERSION` | pipeline | **no** | The app version the gate reads before a production promotion |
| `.gitignore` | pipeline | **no** | Keeps junk and credentials out of git |

!!! tip "Rule of thumb"
    If you did not write it, do not delete it. Edit `app.py` and `test_app.py`;
    leave the five pipeline files alone until you know exactly what a change costs.

## Autore scans before it writes

`init` reads your folder first and prints what it found: which pipeline files
already exist and the ports inside them (`Dockerfile` -> `EXPOSE`, `Jenkinsfile`
-> `deployPort`), the stack it detected, and the version file the version gate
will read. Existing pipeline files are not silently overwritten: without `--force`,
automatic mode stops and names the file, while `--manual` asks before replacing
`Dockerfile`/`Jenkinsfile`. When that `Jenkinsfile` carries a `deployPort` different
from the one this server reserved, the report says so instead of changing it.

A repository that already has its own `Dockerfile`/`Jenkinsfile` is better
**connected** than re-initialised: `autore connect --repo <owner>/<repo>` keeps
your files and only adds what is missing — see
[Connect an existing repo](connect.md).

## Inside `app.py`: three zones

The sample is organised in three zones. Two must survive; one is yours.

- **Server skeleton** — the imports, the `Handler` class, `_send`, `make_server`, and the
  `if __name__ == "__main__":` block. This is the machinery that makes the process listen
  on a port. Delete it and the container starts, finds nothing to run, and exits.
- **Health door** — the branch answering the health path with `{"status": "ok"}`. The
  deploy gate knocks here before installing the app; with no answer the deploy is
  rejected. The contract is in [Health checks](../concepts/health.md).
- **Your application** — the logic, the pages, the extra routes. Replace all of it.

All three zones are marked inside the files themselves: `ZONA 1 — KERANGKA SERVER` and
`ZONA 2 — PINTU HEALTH` carry **JANGAN DIHAPUS** (do not delete), while `ZONA 3 — ISIMU`
carries **BOLEH DIGANTI / DIHAPUS** (safe to replace or delete). No need to memorise the
list above.

```python
"""Your app — pipeline skeleton from Autore, content from you."""

# zone 1: server skeleton — keep
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

# zone 3: your application — replace with anything
def hitung(a, b, op):
    ...


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":  # zone 2: health door — keep
            self._send(200, "application/json", json.dumps({"status": "ok"}))
        elif self.path == "/":  # zone 3: your application — replace
            self._send(200, "text/html; charset=utf-8", halaman())
        else:
            self._send(404, "text/plain; charset=utf-8", "Not Found")

    def _send(self, status, content_type, body):  # zone 1 — keep
        ...


def make_server(host, port):  # zone 1 — keep
    return HTTPServer((host, port), Handler)


if __name__ == "__main__":  # zone 1 — keep
    make_server("0.0.0.0", 8000).serve_forever()
```

## Two hard requirements

Whatever you write, keep these:

1. **Listen on the port `init` chose** — 8000 for Python, 3000 for Node, 8080 for Java, Go, ASP.NET and PHP.
2. **Answer the health path** with JSON whose `status` is `ok` (or Spring's `UP`).

Everything else — routes, HTML, libraries, file layout — is yours. A rename of the health
path is allowed too, but tell Autore: `autore init --health-path /sehat`, or set
`healthPath` in the `Jenkinsfile`. Otherwise the gate knocks on the old path, gets a 404,
and the deploy stops.

## Adding files

- `requirements.txt` — extra Python dependencies; the generated Dockerfile installs it
  automatically when the file exists.
- `package.json`, `pom.xml`, `go.mod`, `*.csproj`, `composer.json` — the same idea for
  the other stacks. For .NET the generated Dockerfile builds the `.csproj` and the version
  gate reads `<Version>` from it. For PHP it runs `composer install` when `composer.json` exists.
- New modules, templates and static folders — free. The Dockerfile copies the whole project
  directory (`COPY . .`), so new files travel with the image.

## Worked example: replace the sample with your own app

1. Open `app.py` and replace the content, keeping the three zones above.
2. Keep the port and the health door.
3. Run `autore dev` and open the URL it prints; tap `/health` once in the browser.
4. Push. The pipeline re-checks the same contract — what passed on your laptop passes there.

Deleting `test_app.py` is safe: the build then only verifies that the code compiles
(see [CLI commands](../reference/cli.md)). Deleting `Dockerfile` or `Jenkinsfile` is not —
those two *are* the pipeline.

## Related

- [Health checks](../concepts/health.md) — what the gate actually checks.
- [CLI commands](../reference/cli.md) — every `init` flag, including `--kode` and `--health-path`.
- [Quickstart](../get-started.md) — the full first-run path.
