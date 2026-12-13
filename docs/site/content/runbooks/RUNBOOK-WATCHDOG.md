# Production watchdog

> **Draft — installation and live testing not verified.** Do not install or run the watchdog in production based on this document. Infrastructure owners must inspect the actual host configuration, unit files, environment, app target, and approved recovery path before any procedure is used.

## Behavior recorded in source

- The production watchdog script defaults to `dry-run` when `AUTORE_WATCHDOG_MODE` is unset. Dry-run logs `akan_rollback`, says rollback was not run, then exits with status 0. It records a plan only; it is not evidence that rollback or recovery succeeded.
- Mode `on` can trigger `<app>-rollback` after the health-check threshold is reached. The default threshold of 3 and the systemd template configuration are repository-source facts, not verification that those units or settings are installed on a live host.
- The health URL comes from the active production deployment in the ledger unless overridden by `AUTORE_WATCHDOG_URL`. `/etc/autore/watchdog-<app>.env` can override the global environment. The actual location, owner, contents, permissions, and use of these files on a live host have not been verified.

## Safety boundary — before any installation or test

All installation and live-testing procedures remain Draft. Do not test by stopping a production container or service, triggering a production rollback, repeating service starts to cross the threshold, or overwriting an existing environment file. Never put token or secret values in documents, command history, logs, or tickets.

Testing may use an **isolated non-production test app only**, with infrastructure-owner approval and an approved recovery path that is available and usable. Inspect and back up the existing per-app environment file before any change; do not replace it without reviewing its contents, owner, permissions, and existing configuration. No overwrite or failure-simulation command is provided here. If no safe non-production target, reviewable backup, or approved recovery path is available, **do not run any test**.

Dry-run does not prove recovery. Before removing Draft status, the owner must validate the procedure against an isolated non-production target, record evidence that the recovery action actually ran, and define how to stop and safely recover the test. This document makes no claim of live testing.

## Files and environment (repo locations, not verified on a host)

| Item | Location |
|---|---|
| Unit | `/etc/systemd/system/autore-watchdog@.service`, `autore-watchdog@.timer` |
| Global env | `/etc/autore/watchdog.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) |
| Per-app env | `/etc/autore/watchdog-<app>.env` (optional, overrides global) |
| State | `$AUTORE_WORKSPACE/watchdog-<app>.json` (`gagal_beruntun`) |
| Journal | `journalctl -u autore-watchdog@<app>.service` |

Variables read by the script: `AUTORE_WATCHDOG_APP` (required), `AUTORE_WATCHDOG_MODE`, `AUTORE_WATCHDOG_AMBANG`, `AUTORE_WATCHDOG_TIMEOUT_MS`, `AUTORE_WATCHDOG_URL` (overrides the ledger URL), `AUTORE_NOTIFY_BIN`.

## Installation (Draft — not verified)

The steps below come from the unit files in the repo and were not tested on a live host. Run them only as the host owner, after inspecting the units, environment, app target, and recovery path:

1. Back up the existing units and environment; do not overwrite them without reviewing their contents.
2. Install the unit and timer from `deploy/systemd/`, run `systemctl daemon-reload`, then enable the timer for the approved app.
3. Check the journal and state file after one interval; stop if the unit fails or the target is wrong.
4. The old `autore-watchdog.service` (single hardcoded app) is replaced by the `@` template; keep a copy in `/etc/autore/units-backup/` before removing it.

## Limits recorded in source

- One port per container (multiport applications are not supported).
- Staging rollback does not send a port (`bacaLingkungan` does not read the `staging` entry in `environments.json`); manual staging rollback is unaffected.
- With no previous healthy deployment, the watchdog only notifies Telegram and exits 1 — production needs manual action.

## Infrastructure watchdog

`watchdog-infra.sh` is a separate mechanism for sandbox Nexus, SonarQube, and Jenkins services. In source, a container with health `unhealthy` or that stopped counts as a failure (`starting` and `none` do not trigger a restart); after 3 failed checks for Nexus/Jenkins or 5 for SonarQube it runs one restart and sends a Telegram notice, capped at 2 restarts per container, with state in `$AUTORE_WORKSPACE/watchdog-infra.json`. The same script also checks disk usage on `/` each run: above 85% it sends one Telegram notice (not a repeat every minute), and it counts as recovered once usage drops below 80%; a full disk fails builds outright, so this notice is the signal to clean up Nexus/workspace.

Its thresholds, restarts, units, host, and live configuration are not verified by this page. Do not treat sandbox behavior as a production procedure. A test using stubs or fixtures (`bash scripts/test-watchdog-infra.sh`) is not evidence that live installation or recovery works.

## Image retention and log rotation

Two things grow without bound on the host: build images in the runner's Docker daemon and
Autore's own log files. Both now have a scheduled owner.

| What | Where | Behaviour |
|---|---|---|
| Image retention | `autore-retensi-image.timer` (Monday 03:30 WIB, `Persistent=true`) runs `scripts/retensi-image.py` as user `tugure` (docker group) | keeps the last 10 builds per app (`AUTORE_KEEP_BUILDS`), never removes a build referenced by `approved`/`rejected` events or by the last successful staging/production deploy, and touches only the local Docker daemon — the Nexus registry, the ledger, and Jenkins logs are not touched. Without `--apply` it only prints candidates |
| Log rotation | `/etc/logrotate.d/autore` | weekly rotation of `~/.local/state/autore/audit.log` and `$AUTORE_WORKSPACE/image-retention.log`, 8 files kept, `copytruncate` so the writer does not have to reopen the file |

Both are installed from the repo (`runner/autore-retensi-image.{service,timer}`,
`runner/autore-logrotate.conf`) by `runner/setup-agent.sh`, so a new agent gets them
without manual steps.

Limits: pruning local images does **not** free the Nexus registry, and it is not meant to.
The Nexus volume is the largest disk consumer on the sandbox host; deleting registry tags
can break digest-based rollback, so that stays a manual, deliberate action rather than
automatic retention. The infrastructure watchdog only notifies about disk usage — it never
cleans anything.
