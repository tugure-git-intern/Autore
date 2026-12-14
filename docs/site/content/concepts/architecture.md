# Architecture

Autore splits operator UI, release policy, host operations, and CI execution. The dashboard is not a privileged path to Jenkins or Docker: the API and CLI enforce the workflow before a job runs.

## System map

```text
Operator's browser
        │
        ▼
Next.js dashboard :9120 ── selected same-origin /api/* routes ──┐
  GitHub OAuth                                                   │
                                                                 ▼
                                                   Hono API :9121
                                                     127.0.0.1
                                                       │     │
                                      spawn `autore`  │     └── approval events
                                                       ▼             ▼
                                                   Rust CLI     Shared workspace
                                                       │        ~/autore-workspace
                                                       │        ├─ release-state.json
                                                       │        └─ environments.json
                                                       ▼
                                                   Jenkins
                                           trusted pipeline library
                                                │      │      │
                                                ▼      ▼      ▼
                                          SonarQube Nexus  Docker runner/hosts
                                                           staging / production
```

The dashboard binds `0.0.0.0:9120` on purpose: one process serves the office LAN and the tailnet, and the host firewall/proxy decides which of them can reach it. The API listens only on `127.0.0.1:9121`. The dashboard proxies its supported `/api/*` routes to the API; it does not call Jenkins, Nexus, or Docker directly.

## Component responsibilities

| Component | Owns |
|---|---|
| Next.js dashboard (`web/apps/dashboard`) | GitHub sign-in UI, status and release screens, operator actions; forwards supported API routes same-origin. |
| Hono API (`web/apps/api`) | Verifies the dashboard session, reads current allowlist roles, validates and rate-limits mutations, enforces release rules, appends approval decisions, and invokes the CLI. |
| Rust CLI (`cli/`) | Host operations, workspace state, and Jenkins registration/triggers. Jenkins credentials remain in CLI configuration. |
| `@autore/contracts` (`web/packages/contracts`) | Shared API and release-event types plus runtime validation used by API and dashboard. |
| Jenkins Shared Library and release jobs | Runs CI security/quality gates and the separate promote/rollback jobs on the trusted runner. |
| Shared workspace (`~/autore-workspace`) | File-backed operational state, including the release ledger, per-app environment configuration, and watchdog counters. |
| Watchdog timer (`web/apps/api/scripts/watchdog.ts`, `deploy/systemd/autore-watchdog@.*`) | Probes each app's active production health URL every 60 s and triggers `<app>-rollback` after 3 consecutive failures; dry-run unless `AUTORE_WATCHDOG_MODE=on`. |
| SonarQube, Nexus, Docker | Quality analysis, image registry, and container build/deployment infrastructure. |

The API is the policy boundary for dashboard actions. The CLI is the host/Jenkins integration boundary. Jenkins runs the pipeline; trusted gate scripts come from the runner's `/usr/local/lib/autore-ci/`, not from the application repository.

## Build and release flow

1. A developer connects or deploys an application. Autore registers or triggers its Jenkins job.
2. Jenkins runs the ordered gates in [Pipeline stages](pipeline.md). A failed gate stops the build; applicable web and E2E gates run only when the app has a frontend.
3. Jenkins builds and scans the image, generates its SBOM, pushes it to Nexus, verifies the remote digest, then deploys that digest to staging.
4. After staging health is recorded, the release waits for a QA decision. The API appends approval or rejection to `release-state.json`; rejection requires a reason.
5. A different `admin` promotes an approved release. The API checks that the release is still the active staging build, that its digest matches staging, and that its version differs from the one active in production, then asks the CLI to trigger the separate Jenkins promote job. Jenkins rechecks approval and deploys the same digest to production; it does not rebuild the image.
6. Rollback selects the latest healthy non-active deployment in the requested environment and deploys its recorded digest through a separate Jenkins job. The same path runs unattended: a per-app watchdog timer probes production every minute and requests that rollback after 3 consecutive health failures. See the [promote](../runbooks/RUNBOOK-PROMOTE.md) and [rollback](../runbooks/RUNBOOK-ROLLBACK.md) runbooks.

## Roles and release permissions

Roles are ordered `dev` < `qa` < `admin`; higher roles inherit lower-role permissions.

| Capability | `dev` | `qa` | `admin` |
|---|:---:|:---:|:---:|
| Connect, scan, and deploy applications; view SBOM and audit | Yes | Yes | Yes |
| Approve or reject a staging release | — | Yes | Yes |
| Roll back staging | — | Yes | Yes |
| Promote an approved release to production | — | — | Yes |
| Roll back production, manage users/roles, or remove an app | — | — | Yes |

The API derives roles from the server allowlist on every request, not from role data in the browser token. Dashboard controls are convenience only; API checks are authoritative. The dashboard hides admin-only controls (Delete, Promote to production, Rollback production) from roles below `admin`, so a `dev` or `qa` user is never invited to confirm an action the API will refuse. Production promotion also enforces separation of duties: promoter must differ from approver, and the Jenkins job verifies approval again. Rejection requires a reason.

## State and security boundaries

- Release decisions and deployment outcomes share the file-backed `release-state.json` ledger. Restarting the dashboard or API does not replace that persistent state.
- The API binds to loopback; the dashboard listens on all interfaces so the office LAN and the tailnet both work, and host network policy decides which of them can reach it.
- API responses are checked against shared runtime contracts before dashboard data is accepted.
- Production promotion and rollback use recorded image digests, not mutable tags; promotion reuses the image proven in staging.
- Do not treat a hidden UI button as authorization. The server-side API role and state checks decide whether a mutation is allowed.
