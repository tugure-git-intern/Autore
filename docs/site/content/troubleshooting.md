# Troubleshooting

Order that always works: `autore doctor` first, then look at which gate is red.
Patching the Jenkinsfile usually makes it worse — that file is generated.

## `doctor` is red

| Red item | Fix |
|---|---|
| Docker | daemon must be running: `systemctl status docker`. Scanners run in containers, so no daemon means gates fail. |
| Java | install the required JDK; the local Jenkins agent needs Java. |
| Jenkins | `autore deploy` is not a credential-rotation command: it reuses saved credentials by default, may commit project changes, pushes `main` (with a force-push retry if the normal push fails), then triggers Jenkins. Do not run it as a diagnostic or solely to change credentials. Follow the [credential runbook](runbooks/RUNBOOK-CREDENTIALS.md) with an infrastructure admin; `--reconfigure` still continues into the deploy flow. |
| Runner | the Autore binary is not on `PATH` or is not executable. |

## Gate 2 — Gitleaks caught something

What it catches is usually not a real key but a file that should never have been
committed. Remove it from history, not just from the latest commit — a value that
was ever pushed is considered leaked and must be rotated at the source.

`AUTORE_HOOK_SKIP=1 git commit` is for local emergencies only. The Gitleaks gate in
Jenkins still runs and will still reject.

## Gate 3 / 7 — Trivy found CVEs

Bump the dependency or the base image. Narrowing severity with
`--severity CRITICAL` only narrows the official gate; if an exception is genuinely
needed, that is an admin decision and must be recorded — not a flag glued onto one
app's pipeline.

## Gate 4 — Clippy / SonarQube

Clippy: run `cargo clippy --fix` locally first. SonarQube: look at findings marked
`BLOCKER`/`CRITICAL`; the gate threshold is not negotiated per app.

## Gate 5 / 5.5 — web & E2E

`vitest`, `tsc`, and `build` must be green locally before pushing. E2E failing
because of its environment (missing browser, wrong base URL) is not a reason to
skip the gate — fix the setup.

## Gate 9 — Nexus push / digest mismatch

The image built but is not in the registry, or the digest read back differs from
the recorded one. Common causes: expired Nexus credentials, the tag overwritten by
another process, or a truncated push. Do not retry blindly — a different digest
means a different artifact, and gate 10 refuses to use anything unverified.

## Gate 10 — deploy failed

Almost always the health check. Check in order:

```bash
curl -i http://127.0.0.1:<app-port>/health     # must be {"status":"ok"} 200
docker ps --filter name=<app>                  # container alive?
docker logs <container> --tail 50              # is the app listening on the right port?
```

If `/health` does not exist at all, the pipeline already warned at
`init`/`connect` time: see [Health checks](concepts/health.md).

## Deploy stopped: "Port bentrok"

The port guard refuses before any container is created. Its message names the
owner, for example `port 8305 milik 'tes-initt' (staging), bukan 'other-app'`.
The old app keeps running; nothing is broken.

Options:

1. **Move the number** (recommended): `autore connect --resume --app-name NAME`,
   then rebuild. A free number is chosen and written back to the `Jenkinsfile`.
2. **The bookkeeping is wrong**: fix `environments.json`/`registry.tsv` so it
   matches reality, then rebuild.
3. **Emergency**: `AUTORE_PORT_GUARD=off` for that build. The log records that
   the guard was disabled.

A message like `port N sedang dipakai container lain: X` means the port is
actually held by a container the ledger does not know — stop or rename container
`X` first.

## `autore update` fails with 403 from the GitHub API

GitHub allows 60 unauthenticated API requests per hour **per IP address**. An office
usually shares one public IP, so a few `autore update` runs by a few people can
exhaust the quota for everyone:

```text
ERROR: Gagal menghubungi GitHub Releases (...): curl: (22) ... 403
```

The updater now falls back to reading the latest tag from the
`github.com/<repo>/releases/latest` redirect, which does not consume API quota, so
updates keep working when the quota is gone. To raise the limit from 60 to 5,000
requests per hour, export a token:

```bash
export GITHUB_TOKEN="$(gh auth token)"   # or set GH_TOKEN
```

Put that line in `~/.bashrc` to make it permanent. Only the API path uses the token;
the downloaded binary is still verified against `SHA256SUMS`.

## `autore update` fails with 404 on `SHA256SUMS`

The release exists but one of its assets is missing, so the updater has nothing to
verify against. Check the release from the outside:

```bash
bash scripts/cek-rilis.sh v<version>
```

It reports which asset is missing and whether the hashes match the files that are
actually published. CI never writes release assets — publishing happens on the release
host, and the normal way is one command:

```bash
autore rilis
```

It picks the version, runs the gates, builds, uploads, verifies from the outside and
installs the result, stopping at the first failure. The manual equivalent, in the same
order:

```bash
bash scripts/build-musl-release.sh
bash scripts/publish-release.sh dist
bash scripts/cek-rilis.sh v<version>   # must pass before telling anyone it is released
```

If an asset is already gone, re-upload `SHA256SUMS` computed from the **remote**
binaries (not from `dist/`, which may be a different build):

```bash
python3 - <<'PY'
# download each asset with the browser_download_url, sha256 it, upload the result
PY
```

`publish-release.sh` now restores the previous asset when a replacement upload
fails, and `ci-nexus-publish.sh` only *checks* completeness — it does not publish.

## `connect` stops: push rejected with `403`

Autore pushes to your repo as the bot account. If that account is not a
collaborator yet, GitHub rejects the `kirim` (push) stage:

```
Push ditolak GitHub (403): akun `tugure-git-intern` tidak punya izin tulis ke
https://github.com/<owner>/<repo>.
```

Fix it once per repo:

1. Open `https://github.com/<owner>/<repo>/settings/access`.
2. Add the bot account as a collaborator with **Write** access.
3. Accept the invitation from that bot account (it is not accepted automatically).
4. Retry with `--resume` so the clone is not repeated:
   `autore connect --repo <owner>/<repo> --resume`.

In the dashboard the failure shows an invite link and a **Resume Previous
Attempt** button. A failed attempt no longer leaves a ghost application in the
application list.

## The first build is slow

Expected. Base images are not cached in the registry yet and 10 gates run in
sequence. Later builds are much faster.

## The dashboard does not open

```bash
autore status
autore logs --lines 100
```

Dashboard port is 9120, API is 9121. If `start` succeeds but the page is empty,
check the API first — the dashboard reads from `/api/status`.

## Still stuck

For a production incident, stop before restarting, retrying a push, or changing a gate. Record the build ID, stage, commit, release and time; use [Incident response](runbooks/RUNBOOK-INCIDENT.md) for read-only triage and escalation. Upgrade work belongs in [Upgrade Autore](runbooks/RUNBOOK-UPGRADE.md).

Collect three things before asking an admin: the output of `autore doctor`, the
number of the red gate, and the last 50 log lines of that build. Without all three
the diagnosis will be guesswork.
