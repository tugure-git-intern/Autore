# Health checks

The pipeline uses one health contract for every application. If it is not met, the
deploy stops at gate 10 — not "yellow, then skipped".

## The contract

| Item | Value |
|---|---|
| Path | `/health` |
| Method | `GET` |
| Body | JSON `{"status":"ok"}` |
| Status | `200` |
| Port | the stack's internal port (`--app-port`), not the host port |

```bash
curl -i http://127.0.0.1:8000/health
```

## When it is checked

Two places, and both must pass:

1. **Gate 10** — after the container comes up from the verified digest, the
   pipeline calls `/health` until it answers. If it never answers, the deploy fails
   and the container is cleaned up.
2. **Watchdog** — while production is live, the same probe repeats every minute.
   After `AUTORE_WATCHDOG_AMBANG` consecutive failures (default 3), the release is
   rolled back automatically to the last healthy deployment.

## If it does not exist yet

`autore init`, `dev`, `quickstart`, and `connect` detect this and print:

```text
PERINGATAN_HEALTH: Repo ini belum punya endpoint /health. Deploy akan gagal di
tahap 10 sampai aplikasi menjawab /health dengan JSON {"status":"ok"} di port
bawaan stack.
```

The dashboard shows it as a warning, not an error — the repo can still be
registered, it just cannot deploy yet.

!!! warning "Do not fake it"
    An endpoint that always answers `ok` without checking anything blinds the
    watchdog. If the application has mandatory dependencies (DB, cache), health must
    check them too — otherwise a container that is actually broken keeps looking
    healthy and traffic keeps being routed to it.

## Minimal example

```python
# Python (FastAPI)
@app.get("/health")
def health():
    return {"status": "ok"}
```

`autore init --kode contoh` generates a version that already satisfies this
contract for the chosen stack.
