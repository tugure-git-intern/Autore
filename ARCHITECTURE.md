# Autore Architecture Guide

This document describes the architectural principles, component responsibilities, data flow, and security boundaries of the Autore DevSecOps Platform.

---

## 1. Architectural Philosophy: Explicit Component Boundaries

Autore separates host operations, release workflow, and presentation:
- **Rust CLI (`autore`):** Owns host-oriented operations such as project scaffolding, scans, deployment orchestration, workspace state, and Jenkins integrations. The API invokes CLI commands for Jenkins job registration and triggers; credentials stay in the CLI.
- **Hono API (`web/apps/api`):** Authenticates sessions, reads current roles from the allowlist, rate-limits mutations, enforces approval/promote/rollback rules, appends approval events to the release ledger, and invokes the CLI for release jobs. This API layer therefore owns release-workflow rules; it is not a zero-side-effect proxy.
- **Next.js dashboard (`web/apps/dashboard`):** Presents status and actions, and calls the API. It does not directly manipulate Docker, Git repositories, or Jenkins.

Persistent operational state is file-backed in the workspace and is not held only in service memory. The API binds to loopback; the production dashboard runs `next start -H 0.0.0.0 -p 9120`, so host firewall and proxy rules are what keep it off untrusted networks.

```mermaid
flowchart TD
    subgraph Browser ["Web Browser (Tailnet User)"]
        UI["web/apps/dashboard (:9120)"]
    end

    subgraph Host ["Autore Server Host"]
        API["web/apps/api (:9121, 127.0.0.1)"]
        CLI["autore CLI (Core Rust Engine)"]
        WS["~/autore-workspace (State & Registry)"]
        AUDIT["~/.local/state/autore/audit.log"]
        WATCH["autore-watchdog@<app>.timer (60 s)"]
    end

    subgraph CI ["Enterprise CI/CD Infrastructure"]
        JENKINS["Jenkins Controller (:8080)"]
        AGENT["Jenkins Agent (jenkins-agent.service)"]
        SONAR["SonarQube (:9000)"]
        NEXUS["Nexus Registry (:8082 / :5000)"]
        DOCKER["Docker Engine"]
    end

    UI -->|"HTTP (fetch / polling)"| API
    API -->|"Spawn Subcommand (--json)"| CLI
    API -->|"Append approval events"| WS
    CLI -->|"Read / Write"| WS
    CLI -->|"Append Event"| AUDIT
    CLI -->|"API / CLI Trigger"| JENKINS
    CLI -->|"Image Build / Scan"| DOCKER
    WATCH -->|"Trigger rollback by digest"| CLI
    JENKINS -->|"Schedules every build (0 executors)"| AGENT
    JENKINS -->|"Quality Gate"| SONAR
    JENKINS -->|"Artifact Push"| NEXUS
```

---

## 2. Component Boundaries and Responsibilities

| Component | Technology | Network Binding | Primary Responsibilities |
|---|---|---|---|
| `cli/` | Rust (Edition 2021) | Native process | Authoritative orchestrator for project bootstrapping, pre-commit hook enforcement, port allocation, static security scanning, Jenkins job management, and workspace status reporting. |
| `web/packages/contracts` | TypeScript (source-only) | In-process | Single source of truth for contract types and fail-closed runtime payload validators (`parseApiResponse`, `validateSbomPayload`, `isDashboardStatus`, `validateDashboardStatus`, `validateRuns`, `validateActive`). |
| `web/apps/api` | Hono / Node.js `>=22.12.0` | `127.0.0.1:9121` | Authenticates sessions, reads the role allowlist, rate-limits actions, serves REST endpoints, enforces release approval/promote/rollback rules, appends approval events, and invokes CLI for host/Jenkins operations. |
| `web/apps/dashboard` | Next.js 15 / React 19 / Tailwind | `0.0.0.0:9120` (dev and production scripts) | Responsive operator UI. Calls `/api/*`, validates payloads with `@autore/contracts`, and renders status, pipelines, releases, SBOMs, and actions. |
| `web/apps/api/scripts/watchdog.ts` | Node.js + systemd timer (`deploy/systemd/autore-watchdog@.*`) | Host oneshot, every 60 s | Probes each app's active production health URL; after `AUTORE_WATCHDOG_AMBANG` consecutive failures (default 3) it triggers `<app>-rollback`. Dry-run unless `AUTORE_WATCHDOG_MODE=on`. |
| `vars/autorePipeline.groovy` | Jenkins Shared Library | Jenkins agent | Fail-closed CI/CD pipeline (stages 1–10 plus the 1b version gate, the 4b application SAST gate, and the 5.5 E2E gate) enforcing secret scanning, unit and browser tests, SonarQube quality gate, CVE scanning, CycloneDX SBOM generation, checksum verification, Nexus digest pinning, and deployment. |
| `scripts/` & `/usr/local/lib/autore-ci/` | POSIX Shell | Runner filesystem | Trusted out-of-repo execution gates for web quality checks, SonarQube scans, and digest verification. |

---

## 3. Data Flow Architecture

### 3.1 Read Flow (`GET /api/*`)

1. Dashboard requests status, history, active builds, SBOM, and releases from Hono API.
2. API invokes the Rust CLI for host/Jenkins-backed data such as dashboard status, run history, active builds, and SBOM artifacts.
3. `GET /api/releases?app=<app>` reads the append-only ledger segments `release-state/YYYY-MM.jsonl` (plus the legacy `release-state.json` if it still exists), folds release events using `@autore/contracts`, and returns the derived release/deployment/environment view. A missing `app` is `400`; a ledger read/fold error is `502`.
4. Dashboard validates payloads with fail-closed validators from `@autore/contracts` before updating UI state.

### 3.2 Standard Action Flow (`POST /api/actions/*`)

1. Dashboard submits a deploy, scan, or quick-start action with explicit inputs.
2. Hono verifies session and current allowlist role, validates the request, rate-limits it, and records audit context.
3. API runs the corresponding Rust CLI command with `AUTORE_PROGRESS=json` and reads the CLI's JSON lines as it works. The CLI performs host operations and Jenkins interactions; credentials remain in CLI configuration.
4. The API returns the final result for that request. The dashboard does not hold an event stream open; it polls (5 s while a pipeline is active, 15 s when idle) and stops polling when the tab is hidden. The active-pipeline card polls its own endpoint every 10 s.

### 3.3 Release Workflow (`POST /api/releases/*`)

1. `approve` and `reject` require role `qa`; rejection requires non-empty `alasan`. API appends decision events to the ledger (`release-state/YYYY-MM.jsonl`). Endpoints are `POST /api/releases/:id/approve`, `/reject`, `/promote`, and `/rollback`, and each handler re-reads the caller's role from the allowlist.
2. `promote` requires role `admin`, release status `disetujui`, staging's active deployment digest to match the release, and a different promoter from approver. API asks CLI to trigger `<app>-promote`; job deploys by digest without rebuilding.
3. `rollback` requires an explicit `environment`. Staging requires role `qa`; production requires `admin`. API selects latest healthy non-active deployment, then asks CLI to trigger `<app>-rollback` by digest.
4. CLI owns Jenkins credentials and job triggers. Jenkins promote/rollback jobs use canonical Jenkinsfiles from Autore `main`; the release ledger records deployment outcomes.

### 3.4 Automatic Rollback (`autore-watchdog@<app>.timer`)

1. Every 60 s the timer runs `web/apps/api/scripts/watchdog.ts` for one app, which probes the active production deployment's `health_check_url`.
2. `putuskanWatchdog` (`web/apps/api/src/release-watchdog.ts`) counts consecutive failures and requests a rollback exactly once per streak, when the count reaches the threshold; a healthy probe resets the count.
3. The rollback uses the same `<app>-rollback` job path as an operator rollback, so the ledger records a normal `deploy_result` event. Per-app state lives in `$AUTORE_WORKSPACE/watchdog-<app>.json`.

## 4. Security Invariants and Network Isolation

1. **Loopback API Binding:** `web/apps/api` binds exclusively to `127.0.0.1:9121`.
2. **Dashboard Binding:** Both `dev` and `start` in `web/apps/dashboard/package.json` pass `-H 0.0.0.0`, deliberately: one process serves the office LAN and the tailnet. Which of those reaches it is enforced by the host firewall/proxy, not the bind address. Do not narrow it to the tailnet IP unless local access is no longer wanted — `cli/src/launcher.rs` probes the bound host, so the two values must change together.
3. **Fail-Closed Type Contracts:** `@autore/contracts` rejects malformed, unknown, or truncated payloads. Dashboard components never cast API responses blindly.
4. **Trusted Runner Execution:** The Jenkins pipeline (`vars/autorePipeline.groovy`) executes security gates from trusted system paths (`/usr/local/lib/autore-ci/`).
5. **Static Byte Guard & Native Gitleaks:** The pre-commit hook (`cli/src/hooks.rs`) executes byte-level regex inspection and native `gitleaks git --staged` (gitleaks v8.21; `protect` is the pre-v8.19 command name) before any commit is accepted into version control.
