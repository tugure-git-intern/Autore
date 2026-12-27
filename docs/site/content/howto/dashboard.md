# Dashboard and API

The dashboard is the web face of the same gates the CLI runs: applications,
pipeline progress, run history, release evidence, and the SBOM. The API behind it
is what the pages call.

It is an **internal** service. The office instance listens on
`http://192.168.0.89:9120` and is reached over the office LAN; the API listens on
`127.0.0.1:9121` and is proxied by the dashboard, so you rarely call it directly.

## Signing in

Login is GitHub OAuth. There is no password, no user database, and no separate
account: the GitHub username is the identity.

Who may enter is an allowlist, `web/allowed-users.json`, mapping `login` to a role
(`dev` < `qa` < `admin`). `AUTORE_ALLOWED_USERS` in `web/.env` overrides the file
when set. A valid GitHub login outside the list lands on `/403`; an unknown one
lands on `/login`.

The session is a signed cookie valid for 8 hours. The API re-reads the allowlist on
every request, so removing an account or changing its role takes effect on that
account's next request — no restart needed.

## What the pages are for

| Page | Used for |
|---|---|
| Applications | per-app status, last pipeline, quick actions |
| Runs | build history of the last 7 days |
| Release evidence | ledger of promoted digests, approvals, deployments |
| Work recap | builds per commit author, plus open pull requests per app: what is being worked on and where |
| Notifications | events needing attention: failed or running builds, version changes, promotions; routine activity grouped per app and type |
| SBOM | dependencies of a built image |
| Settings → Users & Roles | allowlist and roles, admin only; the same page carries a read-only infrastructure status row (Jenkins, Nexus, SonarQube, Jenkins agent) fed by the status polling already running, so no extra request is made |

## Open pull requests on the Work recap page

The Work recap page also lists open pull requests per app, so QA can see what a
developer is working on before any build exists. The app is known from the
repository URL the release ledger already records, so there is no second mapping
to maintain. Data comes from the GitHub API, cached for one minute; it needs a
read-only token in `~/.config/autore/github.token` (mode `0600`), not in
`web/.env` — the repository tree is scanned for secrets before every commit.
`GITHUB_TOKEN` in the service environment overrides the file. Without a token the
block says it is not connected; if GitHub cannot be read, the page says so instead
of showing an empty list. This is visibility only: a pull request never triggers a
build.

## The Sync button

The topbar button re-pulls **whatever is currently open**: system status, build
history, active pipelines, and that page's own data (e.g. the Audit table or the
SBOM list). The icon spins while it runs and the button is locked so it cannot be
double-clicked; the result appears as a small success or failure notification.

A **failure** notification does not disappear on its own: it stays until you
close it with the cross button or the Escape key, so a long message (e.g. why
GitHub rejected the push, plus the fix) can be read in full. Success
notifications still vanish on their own after 4 seconds.

The dashboard also refreshes itself: every 5 seconds while a pipeline runs, every
15 seconds when idle, and it stops entirely while the browser tab is hidden. A
failed pull never replaces what is on screen; the last good data stays visible and
the failure is reported.

## Notifications

The bell in the topbar (right group, left of Sync) opens **Notifications**: an inbox
for events that need your attention — failed or running builds, version changes,
and promotions. Routine successful builds and deploys are grouped per app and type;
click a group to expand its details. Full search and filters remain in **Audit Log**.

The badge counts attention events newer than the last time you opened the page. The
read mark is stored on the server per account, not in the browser, so it is
consistent across devices and survives clearing site data.

The feed is built from the ledger and the audit log that already exist — no extra
database and no extra pipeline stage. The API caches its answer for 30 seconds, so
the bell and the page can refresh often without hammering Jenkins.

## Release evidence document

Every release row in **Pipeline → app detail** carries an **Evidence** button that opens
`/bukti-rilis?app=...&release=...`: a one-page document for that single release, ready to
print or save as PDF straight from the browser (Ctrl+P). The sidebar, topbar and mobile
bottom bar are hidden on paper, so only the document is printed.

The document holds the release identity (app, version, release id, status, environment),
commit and build (SHA, subject, branch, build number, image digest, repository), the
four-eyes decisions (approval, rejection, promotion, rollback with actor and time), the
deployment (id, result, health check, digest) and the full event timeline of that release.

Actors are read from the ledger first; the audit log is only used when the ledger left
`actor` empty, matched by action, environment and a ten-minute window. When neither records
one, the document writes "tidak tercatat" instead of guessing. Notes at the bottom mark
truncated timelines, missing deploy events and undecided actors.

The page is read-only: it stores no file on the server, writes no audit line, and has no
cache — the printed timestamp is the moment you opened it.

## Appearance

The navigation follows the Google Cloud Console pattern: the selected item is a
full-width band that reaches both edges of the sidebar, not a floating chip with
margins, and it carries a 4 px accent strip on its left edge. Text colour alone
never marks the active page.

| Part | Light | Dark |
|---|---|---|
| Panel and topbar background | `#F0F5FE` | `#282c32` |
| Selected row and hover | `#DBEDFC` | `#2A3F5E` |
| Sidebar text and icons, including the active row | `#2E406B` | `#DDE0E5` |
| Accent strip on the active row | `#2E406B` | `#DDE0E5` |
| Content card | `#FFFFFF` | `#353b43` |

The mobile bottom bar uses the same palette, so a page looks the same whichever
navigation is on screen. Contrast is measured, not eyeballed: text on the selected
row is 8.5:1 in light and 8.0:1 in dark, both above the WCAG AA threshold of 4.5:1
for normal text.

## Roles

`dev` can build, scan, and deploy to staging. Promotion to production needs `admin`:
`qa` approves or rejects, it does not promote. The promoter must also be a different
account from the approver — the API answers `403` on self-promotion. The button is
visible to every role and the server rejects what the role may not do, with a message
naming your role. A `403` means "logged in, not allowed"; a `401` means "session gone"
and sends you to `/login`.

## Editing the allowlist

Only `admin` sees Settings. Saving writes the same JSON file atomically, keeps a
`allowed-users.json.bak-<timestamp>` next to it, and refuses a save based on a stale
revision so two admins cannot silently overwrite each other. The file must always
keep at least one admin.

## API authentication

Every `/api/*` route needs a dashboard session cookie, including the read routes
(`/api/status`, `/api/runs`, `/api/active`, `/api/releases`, `/api/version`). Without
one the API answers `401` with JSON instead of data, so `curl` cannot read build
history or status anonymously. The only endpoint that answers without a session is
`GET /healthz`, used by the health check.

A `401` means the session is gone: the browser is sent to `/login` once. On `/login`
and `/403` themselves nothing is fetched and no redirect is repeated, so an expired
session cannot trap the tab in a reload loop.

The full route list, environment variables, and the 503 behaviour when
`AUTH_SECRET` is missing live in `web/README.md`.

## Starting and stopping

`autore start`, `autore stop`, `autore restart`, `autore logs` drive the two systemd
services. They are user units, so run them as the owning user, not through `sudo`.
