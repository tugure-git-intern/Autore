# CLI commands

Binary: `autore`. Every subcommand has `--help`.

## Setup & diagnostics

| Command | Purpose |
|---|---|
| `autore doctor` | check Runner, Docker, Java, Jenkins, and ports |
| `autore update` | upgrade to the latest stable GitHub release |
| `autore rilis` | publish a CLI release end to end: version, gates, build, upload, verify, install |
| `autore hook` | install/remove the git pre-commit hook |
| `autore doctor --bersihkan` | delete safe junk: old binary backups, old release assets, stale web cache, `/tmp` test leftovers, dangling Docker images |

The pre-commit hook runs the binary that installed it: `AUTORE_BIN` when set, then
a release build inside the repo, then the system install. A build left behind in
`cli/target/release` can be several versions old, so the installer's own binary wins.
When the chosen binary reports a different version than the one that wrote the hook,
the gate prints `PERINGATAN` and still scans — same policy as the Gitleaks version
warning. Reinstall the hook after upgrading so it records the new version — or let
`autore update` do it.

After the binary is replaced, `autore update` tidies its own derivatives: an Autore hook
already installed in the repo is reinstalled at the new version, and unit files under
`deploy/` are copied to `~/.config/systemd/user/` (the old ones are kept as
`.bak-<version>`). Both are best-effort — a failed step only prints `PERINGATAN` and the
binary update still succeeds. Repos without a hook are untouched, units absent from the
repo are not deleted, and the dashboard is not rebuilt yet. Set
`AUTORE_UPDATE_TANPA_RAPIK=1` to skip all of it.

### What `doctor` checks about ports

Three extra lines, all fixable without guessing:

| Line | Meaning when red |
|---|---|
| `Port Ledger` | one number is used by two apps, or a candidate port (`port + 100`) collides |
| `Port vs Jenkinsfile` | the app repo's `deployPort` differs from the ledger - the next `connect` reconciles it |
| `Port Nyata (Docker)` | a port recorded for app A is held by another container |

These lines only read; `doctor` never changes a port or a container.

### What `doctor` checks about cleanliness

Six `Kebersihan:` lines report junk that piles up on its own, with the size shown:
binary backups in `/usr/local/lib/autore-ci` (only the three newest are kept), release
assets in `~/autore-aset` for versions other than the installed one, stale web caches
(`.next-e2e`, `.next-lama`), leftover test folders in `/tmp`, `.bak` files tracked in
git, and dangling Docker images. The disk line fails at 90% used instead of always
passing.

`autore doctor --bersihkan` deletes only the whitelisted junk, and only when you ask:
release assets, stale web caches, `/tmp` test folders older than ten minutes, backup
binaries beyond the three newest, and dangling images (`docker image prune -f`).
Root-owned files fall back to `sudo -n` and print the manual command when that is not
available; tracked `.bak` files are only reported, because removing them needs a
`git rm` and a commit. Nothing is deleted automatically, and the ledger, containers
and volumes are never touched.

## Creating & connecting projects

```bash
autore init      [--app-name NAME] [--stack STACK] [--app-port PORT] [--deploy-port PORT] [--manual] [--force] [--kode contoh|kosong]
autore dev       [--app-name NAME] [--stack STACK] [--app-port PORT] [--port PORT] [--no-watch] [--health-path PATH]
autore quick-start --app-name NAME --stack STACK [--kode contoh|kosong] [--org ORG] [--health-path PATH]
autore connect   --repo OWNER/REPO [--branch BR] [--resume]
```

`init` writes `Dockerfile`, `Jenkinsfile`, `.dockerignore`, and `VERSION`: no
GitHub repo and no Jenkins job. `VERSION` holds the starting version (`0.1.0`) read
by the application version gate. Default mode does not ask: the app name comes from
the folder name, the stack is detected from project files, the app port is read from
an existing `Jenkinsfile`/`Dockerfile` then falls back to the stack port, and the
deploy port is reserved from the local ledger. An empty folder needs `--stack` in
automatic mode. `--manual` asks for name, stack, app port, deploy port, and overwrite
confirmation instead. Existing pipeline files are refused without `--force` in
automatic mode; manual mode asks before replacing `Dockerfile`/`Jenkinsfile`. When
launched from the interactive menu, `init` also runs `git init -b main` and installs
the pre-commit hook. `--kode contoh` writes a sample app whose `/health` route
already answers; `--kode kosong` skips it. Manual mode asks about sample code only
when the folder has no application code; automatic mode skips it unless `--kode
contoh` is given. `init` also prints one line when a newer Autore release is
available; offline checks stay silent.

The sample also writes `test_app.py`. It starts `python app.py` and taps `/health`
over HTTP instead of importing the app's internals, so it keeps passing after you
rewrite the application — it checks the same contract the deploy gate checks. Delete
it if you prefer your own tests: the build then only verifies that the code compiles.

`--no-watch` skips Compose Watch and its 2.23.0 version check: plain build + `up`,
no hot reload. A non-zero Compose exit prints the exit code and the local test command;
Autore does not run `down`, so check `docker ps` before assuming the app stopped.

If Compose Watch dies on its own (exit code 0 without Ctrl+C — on Windows Docker
Desktop often answers `context canceled` after `app-1 exited with code 137`), `dev`
says so and continues **once** without the watcher instead of leaving you with a dead
container. That `137` is the old container being killed for a restart, not your
application crashing. Start the next session with `--no-watch`.

Once the container is up, `dev` probes the health endpoint and prints **one**
line: pass, wrong body, or no answer. The path comes from `healthPath` in your
`Jenkinsfile` first, then detection from the code, then `/health`; `--health-path`
overrides all three. The rule is the deploy gate's rule — `2xx` with a body that is
not JSON `status: ok`/`UP` counts as **not healthy** — so a green line in `dev`
means the same thing as a green gate in Jenkins. The probe never fails the run and
never stops the container.

All of the above accept `--deploy-port`, `--kunci ringan|penuh`, and
`--wajib-review N`. `init` adds `--output-dir`, `--force`, and `--manual`; `init`,
`dev`, and `quick-start` add `--health-path` (default: detected from code, fallback
`/health`).

| Command | What it touches |
|---|---|
| `init` | local files (`Dockerfile`, `Jenkinsfile`, `.dockerignore`, `VERSION`), local port ledger; from the interactive menu also `git init` + pre-commit hook |
| `dev` | local + container on your laptop; GitHub & Jenkins stay manual |
| `quick-start` | files, GitHub repo, push, Jenkins job (no build until you push) |
| `connect` | clones an existing repo, then the same as `quick-start` |

`connect` also reconciles ports: if the repo's `Jenkinsfile` carries a
`deployPort` from the machine where `init` ran (its own ledger), connect rewrites
that one number to the staging port reserved on this server and says so — the
container, the ledger, and the repo always agree.

## Security

```bash
autore scan                    # Static Guard + Gitleaks + Trivy (Docker)
autore scan --severity HIGH,CRITICAL
autore scan --no-docker        # NON-AUTHORITATIVE, local pre-commit only
autore scan-image --image REF  # non-root UID + Trivy image + CycloneDX SBOM
autore sbom --app APP_ID       # dependencies from the built SBOM
```

`scan --no-docker` and `scan-image --mode-lunak` are deliberately marked
non-authoritative: never acceptable as CI gate evidence.

`scan` options:

| Flag | Effect |
|---|---|
| `--path DIR` | directory to scan (default: current directory) |
| `--severity LIST` | Trivy severities that block (default `HIGH,CRITICAL`) |
| `--no-docker` | static guard only, non-authoritative |
| `--include-build-dirs` | also scan generated folders, see below |

The static guard skips generated artifacts: `build`, `dist`, `target`,
`node_modules`, `.next*`, caches. Bundles inside them contain `exec(` strings that
are output, not hand-written source. Pass `--include-build-dirs` to scan
everything, including those folders.

## Deploy & release

```bash
autore deploy --path DIR [--repo URL] [--author-name NAME --author-email EMAIL]
autore release ...
```

`deploy` registers the project in Jenkins and immediately triggers a build.
It is not a routine, side-effect-free command. Before running it, inspect
`git status --short` and `git diff` and confirm only reviewed changes are present.
`deploy` may stage and commit project files, push `main` (retrying with a
force-push if the normal push fails), then trigger Jenkins. Do not use it for
diagnostics or credential rotation; follow the credential runbook instead.
`--author-name` fills the commit identity when the action comes from a dashboard
session (audit trail); without it the `Autore CLI` bot identity is used.

### Publishing a release

```bash
autore rilis
```

One command publishes the CLI. It picks the version number itself — a patch bump when the
`v<version>` tag for `cli/Cargo.toml` is already published **and** installed — then runs the
gates (`cargo test`, `clippy --locked -D warnings`, `check-content.py`), writes the version to
`cli/Cargo.toml` + `Cargo.lock`, commits and pushes `main`, builds Linux musl + Windows into
`~/autore-aset/v<version>/` (the macOS arm64 binary is built on a Mac with
`scripts/build-macos-release.sh` and placed there first), uploads the assets and `SHA256SUMS`
to GitHub Releases, verifies them from the outside (all three platform binaries plus
`SHA256SUMS` present, tag pointing at a commit whose `cli/Cargo.toml` carries that version),
fills the release notes from `git log`, and finally installs here:
`autore update`, the CI copy at `/usr/local/lib/autore-ci/autore` (the previous one kept as
`.bak-<stamp>`), and the repo pre-commit hook.

Build output sits outside the repo on purpose: the pre-commit gate scans the whole working
tree, and release binaries trip its dangerous-code rules, which would block your next commit.
The dashboard version follows `/api/version` (read from the installed binary), so it is only
rebuilt when the release touches `web/`.

Rerunning is safe: steps whose work is already done are skipped, and the number only bumps
once the previous release is both published and installed. A failing step stops the run and
prints the exact command to repeat. `autore rilis` does not touch the release ledger, Jenkins
jobs, or staging/production promotion.

### Port guard

```bash
autore port check --app NAME --port 8305 [--port 8405] [--env staging]
```

Run automatically by the deploy script **before** Docker is touched, so a port
clash stops early with a message naming the owner. Three layers are checked:
`environments.json` + `registry.tsv`, containers currently holding that port on
the server, and the candidate port (`port + 100`) used for the health check.

Exit codes: `0` safe (an unrecorded port only warns), `1` the port belongs to
another app, `2` the ledger is unreadable so the port cannot be verified.

Rollback mode is not checked: restoring an app to a previous version must never
be blocked by port bookkeeping. In an emergency, `AUTORE_PORT_GUARD=off` skips
the check — and always announces it in the log.

## Status & data (used by the dashboard)

| Command | Output |
|---|---|
| `autore status [--json]` | system status, infrastructure health (Jenkins controller, Jenkins agent, Nexus, SonarQube), & last pipeline |
| `autore active [--json]` | pipelines currently running or queued |
| `autore runs [--json] [--hari N] [--limit N]` | build history, last 7 days |
| `autore sbom --app ID [--json]` | app dependencies |
| `autore kemampuan` | machine capabilities as data |
| `autore env` | prepare `environments.json` (staging + production) |
| `autore console <build:<app>\|app:<app>\|layanan:<unit>\|sistem> [--follow] [--lines N] [--json]` | read-only console over build, container, service, and system logs |

`--json` prints one object matching the `/api/*` contract — consumed by the
dashboard, not meant for human reading.

## Dashboard services

```bash
autore start | stop | restart
autore logs [--lines N] [--no-follow]
```

`start` brings up `autore-web-api` and `autore-web-dashboard` (systemd). `logs`
follows `journalctl -f` unless `--no-follow` is given.

`console` is the dashboard's read-only log view (`GET /api/console`, admin only).
It never takes a command from the caller: the source is one of `build:<app>`,
`app:<app>`, `layanan:<unit>`, or `sistem`, where app names must exist in
`registry.tsv` and units come from a fixed list. Build logs use Jenkins
`progressiveText` with `--mulai <offset>` to continue from where the previous
call stopped; other sources return the latest tail. `--follow` streams to a
terminal, which the HTTP route does not use.

## Administration

```bash
autore kunci-repo   --repo OWNER/REPO [--branch BR] [--kunci ringan|penuh]
autore hapus-app    --app APP [--konfirmasi APP]
autore delete-project
autore pipeline record ...
```

`hapus-app` removes the container, Jenkins job, registry image, environments, and
app folder — confirmation requires retyping the app name. `kunci-repo` does not
clone and does not touch Jenkins.

`delete-project` deletes only the **local project folder** you are in, after
refusing anything that is not an Autore project. It asks before deleting, moves
the shell to the parent folder, and leaves GitHub, Jenkins, and the registry
untouched — use `hapus-app` when the remote side must go too.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | success |
| `1` | failure, including "a scanner did not actually run" |

The pipeline treats anything other than `0` as a red gate.
