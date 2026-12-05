# Dashboard and API

The dashboard is the web face of the same gates the CLI runs: applications,
pipeline progress, run history, release evidence, and the SBOM. The API behind it
is what the pages call.

It is an **internal** service. The office instance listens on
`http://100.80.3.14:9120` and is only reachable over Tailscale; the API listens on
`127.0.0.1:9121` and is proxied by the dashboard, so you rarely call it directly.

## Signing in

Login is GitHub OAuth. There is no password, no user database, and no separate
account: the GitHub username is the identity.

Who may enter is an allowlist, `web/allowed-users.json`, mapping `login` to a role
(`dev` < `qa` < `admin`). `AUTORE_ALLOWED_USERS` in `web/.env` overrides the file
when set. A valid GitHub login outside the list lands on `/403`; an unknown one
lands on `/login`.

The session is a signed cookie valid for 8 hours. Revoking someone takes effect
after the service restarts, so pair a removal with `autore restart`.

## What the pages are for

| Page | Used for |
|---|---|
| Applications | per-app status, last pipeline, quick actions |
| Runs | build history of the last 7 days |
| Release evidence | ledger of promoted digests, approvals, deployments |
| SBOM | dependencies of a built image |
| Settings → Users & Roles | allowlist and roles, admin only |

## The Sync button

The topbar button re-pulls **whatever is currently open**: system status, build
history, active pipelines, and that page's own data (e.g. the Audit table or the
SBOM list). The icon spins while it runs and the button is locked so it cannot be
double-clicked; the result appears as a small success or failure notification.

Next to it is the time of the last successful pull, e.g. `Updated 14:07` (24-hour
format). If it looks old, press Sync instead of waiting.

The dashboard also refreshes itself: every 5 seconds while a pipeline runs, every
15 seconds when idle, and it stops entirely while the browser tab is hidden. A
failed pull never replaces what is on screen; the last good data stays visible and
the failure is reported.

## Roles

`dev` can build, scan, and deploy to staging. Promotion to production needs `qa` or
`admin` — the button is visible to every role and the server rejects what the role
may not do, with a message naming your role. A `403` means "logged in, not allowed";
a `401` means "session gone" and sends you to `/login`.

## Editing the allowlist

Only `admin` sees Settings. Saving writes the same JSON file atomically, keeps a
`allowed-users.json.bak-<timestamp>` next to it, and refuses a save based on a stale
revision so two admins cannot silently overwrite each other. The file must always
keep at least one admin.

## Read-only API

`GET /healthz`, `/api/status`, `/api/runs` answer without a session, and the action
routes (`POST /api/actions/deploy`, `/api/actions/scan`) answer `401` without one.
The full route list, environment variables, and the 503 behaviour when
`AUTH_SECRET` is missing live in `web/README.md`.

## Starting and stopping

`autore start`, `autore stop`, `autore restart`, `autore logs` drive the two systemd
services. They are user units, so run them as the owning user, not through `sudo`.
