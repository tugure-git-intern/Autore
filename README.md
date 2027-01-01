<p align="center">
  <img src="assets/banner.png" alt="Autore - Automation Tugure" width="100%">
</p>

<h1 align="center">Autore - Automation Tugure</h1>

<h3 align="center">Rust CLI · Hono API · Next.js Dashboard</h3>

<p align="center">
  <a href="https://github.com/tugure-git-intern/Autore/releases/latest"><img src="https://img.shields.io/github/v/release/tugure-git-intern/Autore?style=for-the-badge&label=Release&color=blue" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Language-Rust-orange?style=for-the-badge&logo=rust" alt="Rust">
  <img src="https://img.shields.io/badge/Security-Fail--Closed-red?style=for-the-badge&logo=shield" alt="Security">
  <img src="https://img.shields.io/badge/CI%2FCD-Jenkins%20Shared%20Library-blue?style=for-the-badge&logo=jenkins" alt="Jenkins">
  <img src="https://img.shields.io/badge/Quality-SonarQube-4B9CD3?style=for-the-badge&logo=sonarqube" alt="SonarQube">
  <img src="https://img.shields.io/badge/Registry-Nexus%20ALLOW__ONCE-blueviolet?style=for-the-badge&logo=sonatype" alt="Nexus">
  <img src="https://img.shields.io/badge/Scanners-Trivy%20%2B%20Gitleaks-brightgreen?style=for-the-badge" alt="Scanners">
</p>

<p align="center">
  <b>Standardized DevSecOps CI/CD Platform for PT Tugu Reasuransi Indonesia</b><br/>
  Rust CLI owns host operations and pipeline orchestration. Hono API enforces session roles, release approvals, and Jenkins job triggers. Next.js dashboard presents status and operator actions.
</p>

---

## Overview

Autore is an enterprise DevSecOps automation platform developed for PT Tugu Reasuransi Indonesia. Rust CLI handles project setup, security scans, deployment orchestration, and Jenkins integration. The Hono API handles authenticated actions and release workflow rules; its release handlers write approval events to the file-backed ledger and invoke the CLI for Jenkins jobs. Next.js provides the operator interface.

Operational state lives in files such as the workspace registry, dashboard status, and release ledger—not in process memory. Restarting the dashboard or API does not itself erase those files. See [ARCHITECTURE.md](ARCHITECTURE.md) for component boundaries and release data flow.

---

## Key Features

- **Real-Time Dashboard**: Features smart adaptive polling (5 seconds during active pipeline execution, 15 seconds during idle states) paired with a Page Visibility Guard that halts background network activity when tabs are minimized or hidden. Built-in API response caching (5-second TTL) shields local services from excessive polling.
- **1-Click Quick Start**: Complete application onboarding executed directly from the web interface. Generates standardized source code scaffolding, creates remote GitHub repositories, registers automated Jenkins multibranch jobs, and triggers the initial build in a single operation.
- **Multi-Language Support**: Production-ready scaffolding templates for **Python** (3.12-slim, non-root user), **Node.js** (20-alpine, unprivileged user), **Java** (Maven multi-stage build, Eclipse Temurin 21 JRE), **Go** (multi-stage build on Alpine, non-root user), **.NET** (ASP.NET runtime matching the project version, non-root user), and **PHP** (8.3 Apache, composer vendor stage, non-root `www-data`). Each template includes automated build tests and dedicated host port allocation to prevent deployment collisions.
- **SBOM Viewer**: Integrated Software Supply Chain Security dashboard rendering CycloneDX v1.5 JSON components directly from build artifacts, complete with package type classification, version tracking, license compliance inspection, and instant search filtering.
- **Audit Trail & Identity Propagation**: Immutable audit logging recorded in structured JSONL format (`~/.local/state/autore/audit.log`). Authenticated GitHub user sessions are propagated directly to CLI subprocess arguments, attributing Git commit author metadata (`user.name`, `user.email`) to the active developer rather than an untraceable bot.
- **Audit Log Viewer**: `/audit` renders the JSONL trail as a chronological timeline with a distinct icon per action (Deploy, Scan Keamanan, Quick-Start), free-text search across user, email, and application, plus action and status filters. The page reads the latest 100 entries from `GET /api/audit/log`; entries that carry no exit code are labelled `Tanpa status` instead of being assumed successful.
- **Fail-Closed Security Pipeline**: Strict fail-closed pipeline managed through an admin-governed Jenkins Trusted Shared Library (stages 1–10 plus the 1b application-version gate, the 4b application SAST gate, and the 5.5 E2E regression gate). Any scanner failure, misconfiguration, or unverified artifact immediately terminates the build with zero bypasses.
- **Dark Mode & Appearance Control**: Complete light / dark / system theming driven by a three-card appearance modal with live previews and a high-contrast switch. The choice is persisted in the `autore-theme` cookie and resolved during SSR, so route changes and hard refreshes never flash a white frame (FOUC-free).
- **Rate-Limited API Surface**: Every API call passes an in-memory sliding-window limiter keyed on the authenticated GitHub login, sized per traffic class instead of one global number: 10 write actions, 30 read requests, 5 scan dispatches, and 300 console fetches per 60 seconds. Reads that reach Jenkins, the ledger, or an app's repo copy are limited as well, so a dashboard tab left polling cannot hammer the CLI. Rejections return `429` with `Retry-After` and `X-RateLimit-*` headers, so an abusive client never reaches the CLI.
- **Shared Contract Validation**: `@autore/contracts` (`web/packages/contracts`) is the single source of truth for every API payload shape and its fail-closed runtime validators, imported by both the Hono API and the Next.js dashboard. A malformed payload is rejected at the boundary instead of rendered.
- **Release Workflow Board**: `/pipeline?app=<app>` renders the ledger-derived release state (from `draft` and `build_berjalan` through `menunggu_persetujuan`, `disetujui`, `aktif`, `ditolak`, and `rolled_back`) with role-gated approve, reject, promote, and rollback actions. Decisions append to the file-backed release ledger; the API enforces role, status, digest, and four-eyes rules before triggering Jenkins jobs.
- **Responsive Operational UI**: Interface optimized for desktop operations and mobile devices in either theme, featuring a mobile bottom navigation bar, live Lead Time analytics, stage matrix inspection, and real-time connection status indicators.
- **Collapsible Sidebar & Brand Identity**: The desktop sidebar opens and closes from a hamburger in the topbar; the main content tracks it with a 300 ms margin transition, and the closed panel is translated fully off-screen and marked `inert`, so keyboard focus never lands on hidden links. The sidebar brand block carries the product identity - `Autore` above the `Automation Tugure` tagline.

- **QA Queue & Work Recap**: `/antrean` is the read-only review queue for approvers (`qa` and up): it folds the release ledger and shows only what is actually sitting on staging, with an "opened" marker kept per GitHub account so one reviewer's reading never blanks another's. `/kerja` recaps what each developer landed by joining the ledger with Jenkins build history. Opening a detail drawer shows the commit's change content (`git show --patch` from that app's copy of the repository, truncated at a 200 kB line boundary and labelled when it is), readable by every role from `dev` up - including QA.
- **Notifications**: `/notifikasi` is a derived feed, not a new store: Jenkins build history, release events, and existing audit rows are merged into one list of what needs a human. When the CLI cannot answer, the last good data is served marked `stale`, and the endpoint never returns 5xx just because Jenkins is quiet.
- **Read-Only Console**: `/console` streams Jenkins build logs, application containers, service units, and host system logs through `autore console --json`. Sources are validated (app names against `registry.tsv`, units against a fixed list), secrets are masked and ANSI/`ESC[8m` blocks stripped before output, and `GET /api/console` requires `dev` and above with its own 300-requests-per-minute budget.
- **Release Evidence & Roles Document**: `/bukti-rilis` renders one release's evidence trail - deploy result, approver, promoter, rollback state, per-stage steps, the commit author, and a link to the Jenkins build - instead of a raw JSON blob. `/peran` derives a separation-of-duties document from the allowlist that is current right now plus the audit rows that already exist (nothing cached, no file written): who may approve, who may promote, who holds both powers, and the decision recap. It exports as `.docx` (`GET /api/peran.docx`).
- **Role Ladder & Staged Promotion**: roles are `dev < qa < admin`, re-read from the allowlist on every request rather than trusted from a session. A release reaches production only after it was approved while it was the active staging build, its digest still matches, a different person promotes it (four eyes), and the promoter presents a signed approval token - `autore release sign-approval` issues it, `Jenkinsfile.promote` verifies it, and a build without a valid token is refused. Rollback uses the same gate: `trigger-rollback` signs a `ROLLBACK_APPROVAL_TOKEN` (bound to release, actor, environment, deployment target, digest, port, and health path) and `Jenkinsfile.rollback` verifies it through `verify-rollback` before touching docker, so triggering the job directly in Jenkins is refused.
- **Version Gate (stage 1b)**: every build records the version it carries, read from the application's own version file (`package.json`, `pom.xml`, `pyproject.toml`, `Cargo.toml`, `*.csproj`, `VERSION`), so the release board and the evidence page say which version a build ships. An app without a version file is labelled `dilewati` (skipped), never reported as passed.

---

## Architecture

For full architecture diagrams and component data flow, see [ARCHITECTURE.md](ARCHITECTURE.md).
For local development, quality gates, and contribution guidelines, see [CONTRIBUTING.md](CONTRIBUTING.md).
For the vulnerability disclosure policy, reporting channel, and response targets, see [SECURITY.md](SECURITY.md).


```mermaid
flowchart LR
    U["User Browser (Desktop / Mobile)"] -->|"HTTP (tailnet):9120"| D["Frontend — Next.js 15<br/>(Auth.js GitHub OAuth + Whitelist)"]
    D -->|"Proxy /api/* to 127.0.0.1:9121"| A["API — Hono<br/>session roles + release workflow"]
    A -->|"Subprocess for host/Jenkins operations"| C["Core — Rust Binary autore"]
    A -->|"Approval events: append-only ledger"| WS["Workspace: ~/autore-workspace<br/>(registry.tsv + dashboard-status.json + release-state/*.jsonl)"]
    C -->|"Release facts / Jenkins triggers"| WS
    C --> J["Jenkins (Pipeline Orchestration)"]
    J --> S["SonarQube (Quality Gate)"]
    J --> N["Nexus (ALLOW_ONCE Registry)"]
    C --> AU["Audit Log: ~/.local/state/autore/audit.log"]
    K["@autore/contracts<br/>(shared types + fail-closed validators)"] -.->|"payload validation"| D
    K -.->|"payload validation"| A
```

### Architectural Layers

| Layer | Technology | Operational Responsibility |
|---|---|---|
| **Frontend** | Next.js 15 (App Router), React 19, Tailwind CSS, Lucide | Operational dashboard, pipeline visualization, SBOM catalog, audit timeline, release board, Lead Time metric cards, and authenticated action dispatching. Light and dark theme tokens with complete mobile responsiveness. |
| **API** | Hono (Node.js), Auth.js (NextAuth v5 JWT) | GitHub OAuth authentication, case-insensitive whitelist authorization, current server-side role, per-class sliding-window rate limiting (10 writes, 30 reads, 5 scans, and 300 console fetches per minute per login), action argument validation, subprocess invocation, JSONL audit trail logging, release ledger folding, and approval/promote/rollback rules. Bound to loopback `127.0.0.1:9121`. |
| **Shared Contracts** | `@autore/contracts` (TypeScript, source-only, `web/packages/contracts`) | Single source of truth for API payload types and their fail-closed runtime validators (`parseApiResponse`, `validateDashboardStatus`, `validateSbomPayload`, `validateRuns`, `validateActive`). Imported by both the API and the dashboard, so a drifted payload fails loudly instead of rendering. |
| **Core** | Rust (2021 Edition, musl static binary) | Owner of host operations: scaffolding (`init`, `quick-start`), artifact scanning (`scan`, `scan-image`), deployment orchestration (`deploy`), health inspections (`doctor`), release job triggering (`release trigger-*`), and systemd unit supervision. |
| **Integrations** | Jenkins Trusted Shared Library, Nexus OSS 3, SonarQube, Trivy, Gitleaks | Authoritative pipeline execution, immutable artifact storage, SAST quality gates, secret leak prevention, and vulnerability analysis. |
| **State** | `~/.config/autore/`, `~/.local/state/autore/`, `~/autore-workspace/` | File-backed operational state including the release ledger. Eliminates in-memory session loss upon process restarts. |

### Architectural Invariants

1. **Dashboard delegates operations**: The web dashboard does not invoke Docker, Git, or Jenkins directly. Host and pipeline operations translate into CLI subcommands; authenticated release decisions and their ledger writes are owned by the Hono API.
2. **Dashboard Access**: The Hono API listens exclusively on `127.0.0.1:9121`. The dashboard listens on `0.0.0.0:9120` so it can serve both office-LAN and Tailscale users; host firewall/proxy policy controls which networks can reach it. Dashboard actions still require GitHub OAuth and API authorization.
3. **File-backed State**: Workspace registry, dashboard status, and release ledger live on disk; services hold no unique operational state in process memory.
4. **Fail-Closed Execution**: Security scanners and gates never fail silently. Missing tools, network timeouts, or non-zero scanner exit codes halt the pipeline immediately.

---

## Fail-Closed Security Pipeline

The authoritative CI/CD pipeline definition is maintained in the administrative repository (`vars/autorePipeline.groovy`). Application repositories cannot weaken or alter gate thresholds.

| Stage | Gate Name | Security Checks & Enforcement |
|---|---|---|
| 1 | **Checkout & Audit Metadata** | Verifies full 40-character hexadecimal commit SHA (rejects mutable tags or short SHAs); initializes audit metadata. |
| 1b | **Application Version Gate** | Reads the version from the application's own version file and records it against the last successful build of the same app, so every later page can name the version a build carries. Skipped and labelled when the app has no version file - the summary says `dilewati`, never `passed`. |
| 2 | **Static Guard & Gitleaks** | Native byte guard checks forbidden patterns; Gitleaks scans entire commit history for credentials and secrets. |
| 3 | **Trivy Source & Config Scan** | Software Composition Analysis (SCA) for dependencies and Dockerfile misconfigurations; blocks HIGH and CRITICAL vulnerabilities. |
| 4 | **Clippy & SonarQube SAST** | Enforces static code quality and SAST standards via SonarQube Quality Gate (this repository's Rust CLI). |
| 4b | **Application SAST (SonarQube)** | Runs the quality gate on the application's own source, the mirror of Stage 4. Skipped with a written reason when the stack has no analyser yet, and the build summary says `dilewati` rather than claiming SonarQube passed. |
| 5 | **Web Quality Gate** | Runs the web workspace gates: full vitest suite, `tsc --noEmit` for both `web/apps/api` and `web/apps/dashboard`, and the production dashboard build. Skipped (with an explicit log line) for repositories without `web/package.json`. |
| 5.5 | **E2E Regression Gate (Playwright)** | Runs the Playwright suite via `/usr/local/lib/autore-ci/ci-web-e2e.sh` and archives traces, screenshots, and reports even when it fails. Skipped when `web/apps/dashboard/package.json` is absent. |
| 6 | **Image & Musl Binary Build** | Generates reproducible container image with immutable tags and compiles standalone static musl binaries. |
| 7 | **Trivy Image Scan & SBOM** | Enforces non-root container UID policies; scans final container filesystem for CVEs; exports CycloneDX SBOM JSON. |
| 8 | **Verify Checksums** | Validates SHA-256 cryptographic signatures against release artifacts. |
| 9 | **Push to Nexus & Verify Remote Digest** | Uploads the image to the private Nexus repository under the `ALLOW_ONCE` immutability policy (tag overwrite refused), then verifies the digest that actually landed remotely and records it in `.verified-image-digest`. |
| 10 | **Deploy by Verified Digest** | Deploys containers strictly referencing `@sha256:<digest>` verified in Stage 9, preventing image spoofing. |

### The health requirement (Stage 10)

Stage 10 starts the new container and probes the app's health endpoint before switching traffic to it. The endpoint must answer HTTP 200 with the JSON body `{"status":"ok"}`; a 200 with any other body is rejected. The port is the stack default (Python 8000, Node.js 3000, Java 8080, Go 8080, .NET 8080, PHP 8080).

**The path is configurable per app.** `init`, `quick-start`, `connect`, and `dev` detect it from the code — `/actuator/health`, `/healthz`, `/health`, `/ping`, in that priority — and write `healthPath` into the generated `Jenkinsfile`; `--health-path` overrides the detection on `init`, `quick-start`, and `dev` (`connect` always uses the detected path). Default is `/health`. A Spring Boot app that already exposes `/actuator/health` therefore needs no extra code, and the deploy gate checks the same path the CLI found (no more "warning passed, deploy failed").

If the app has no health route yet, add one — three lines in most frameworks:

```js
// Node.js / Express
app.get("/health", (_req, res) => res.json({ status: "ok" }));
```

```python
# Python / FastAPI
@app.get("/health")
def health():
    return {"status": "ok"}
```

```java
// Java / Spring Boot
@GetMapping("/health")
Map<String, String> health() { return Map.of("status", "ok"); }
```

```go
// Go (net/http)
http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
    w.Header().Set("Content-Type", "application/json")
    io.WriteString(w, `{"status":"ok"}`)
})
```

The sample app (`--kode contoh`) already answers `/health`. When no health route is found, `init`/`quick-start`/`connect` print a warning up front, so the failure is known before the build runs. To check an app manually: `curl -i http://127.0.0.1:<port>/health`.

---

## Tech Stack

- **Core CLI**: Rust (2021 edition), Musl static binary target, zero runtime dependencies.
- **Web Frontend**: Next.js 15 (App Router), React 19, Tailwind CSS, Lucide React icons.
- **API**: Hono, Auth.js v5 (NextAuth), Node.js `>=22.12.0`.
- **Continuous Integration**: Jenkins LTS with Trusted Shared Library.
- **Shared Contracts**: `@autore/contracts` (TypeScript, source-only) with fail-closed runtime payload validators consumed by both the API and the dashboard.
- **Test & Quality Gates**: `cargo test` and `cargo clippy -D warnings` for the Rust CLI, Vitest 3.2.7 for unit and contract tests, Playwright for browser E2E and mobile contracts, `@axe-core/playwright` for WCAG 2.1 AA accessibility, `tsc --noEmit` across all three packages, and the production Next.js build.
- **Artifact & Container Registry**: Sonatype Nexus OSS 3 (`ALLOW_ONCE` immutable policy).
- **Security & Quality**: Trivy (SCA, Container, Config), Gitleaks, SonarQube Community Edition.
- **Standards & Specifications**: CycloneDX v1.5 JSON (SBOM), SPDX licenses, JSONL (Audit logging).
- **Service Supervision**: systemd user services (`autore-web-api.service`, `autore-web-dashboard.service`).

---

## Quick Start

### Prerequisites

- Rust toolchain (Cargo 1.85+)
- Node.js `>=22.12.0` and npm (declared in `web/package.json` `engines`)
- Docker Engine (v24.0 or higher)
- Git

### 1. Installation

#### Automated One-Line Installer (Linux / macOS Apple Silicon)

```bash
curl -fsSL https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.sh | bash
```

*Windows PowerShell:*
```powershell
irm https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.ps1 | iex
```
All installers verify `SHA256SUMS` and refuse a mismatch. On Windows the binary lands in
`%USERPROFILE%\.autore\bin` (added to the user `PATH`; open a new PowerShell window afterwards).
On macOS the installer supports Apple Silicon (arm64) and installs to `/usr/local/bin` or
`~/.local/bin`.

#### Manual Build from Source

```bash
git clone https://github.com/tugure-git-intern/Autore.git
cd Autore

# Build Core Rust CLI
cargo build --release --manifest-path cli/Cargo.toml
install -m755 cli/target/release/autore ~/.local/bin/autore

# Install Web Dashboard & API Dependencies
cd web
cp .env.example .env
npm install
```

### 2. Configure Environment

Configure OAuth credentials and operator access controls in `web/.env`:

- `GITHUB_ID`: GitHub OAuth Application Client ID
- `GITHUB_SECRET`: GitHub OAuth Application Client Secret
- `NEXTAUTH_SECRET`: Cryptographic secret key used for session encryption
- `NEXTAUTH_URL`: Canonical dashboard address (e.g., http://localhost:9120)
- `AUTORE_ALLOWED_USERS`: Comma-separated list of authorized GitHub logins (e.g., user1,user2)

*Note: GitHub logins are evaluated case-insensitively. Authorized access can alternatively be configured via `web/allowed-users.json`.*

### 3. Launch Services

Start the background operational services:

```bash
autore start
```

Or run interactively via the CLI launcher:

```bash
autore
```

The interactive menu enables service status checks, log streaming, and diagnostic inspection:

```text
Select task:
  [1] Web Dashboard   - Start services, verify health, print URL
  [2] TUI Legacy      - Fullscreen terminal user interface
  [3] Exit
  [4] Admin           - Service controls (Start / Stop / Restart / Logs)
```

Access the dashboard at `http://localhost:9120` (or through your assigned host/Tailscale IP).

---

## CLI Command Reference

| Command | Alias | Description |
|---|---|---|
| `autore` | — | Interactive launcher menu (Web Dashboard / TUI / Admin). In non-TTY environments, prints quick help. |
| `autore status` | `st` | Prints live system status, infrastructure health, and latest pipeline record. Infrastructure health covers the four things a build actually depends on: the Jenkins controller, its build agent (`jenkins-agent.service`, separate because the controller runs with zero executors), Nexus, and SonarQube. `unknown` means the check itself could not run (Docker for the containers, `systemctl` for the agent) — it never means "dead". |
| `autore runs` | — | Retrieves 7-day Jenkins pipeline run history. |
| `autore active` | — | Lists actively running or queued pipeline jobs. |
| `autore deploy` | `dep` | Registers application project to Jenkins CI/CD and triggers automated build. |
| `autore quick-start` | `qs` | 1-Click workflow: scaffolds code, creates GitHub repository, configures Jenkins, runs the build, then locks the branch. Repository creation is idempotent: an existing repository is detected with a `GET` before any `POST`, so re-running a finished quick-start never attempts to create it twice. When GitHub does refuse, the message distinguishes a *secondary rate limit* from a genuine token permission problem. `--org <name>` creates the repository inside a GitHub organization (`POST /orgs/{org}/repos`); without it the repo lands in the token owner's account, unless `org_default` in `~/.config/autore/kebijakan.conf` names one for office accounts. Flags: `--kunci <ringan\|penuh>`, `--wajib-review <0-6>`, `--health-path <path>` (default: detected from code, fallback `/health`). |
| `autore connect` | `sambung` | Onboards an existing GitHub repository: clones it, adds `Dockerfile`/`Jenkinsfile` only when missing (existing ones are kept), commits and pushes, registers the Jenkins job, triggers the first build, then locks the branch. Flags: `--repo` (required; `owner/repo`, `github.com/owner/repo`, or the full URL), `--branch` (default `main`), `--app-name` (default: repo name), `--stack` (default: detected from repo contents), `--app-port`, `--deploy-port`, `--path`, `--kunci`, `--wajib-review`, `--resume` (reuse an existing checkout only when its `origin` and branch match the request — for reruns after a push where Jenkins failed). The health path is detected from the cloned repo, so existing `/actuator/health` apps need no change. |
| `autore kunci-repo` | `kunci` | Locks an existing repository without cloning, pushing or building: resolves the token owner, reads the default branch from GitHub when `--branch` is omitted, then applies branch protection + secret scanning. Only ever tightens — a repo already in `penuh` is never downgraded to `ringan`. Flags: `--repo` (required), `--branch`, `--kunci`, `--wajib-review`. |
| `autore hapus-app` | — | Removes an application from the server: its container, Jenkins jobs (`<app>`, `<app>-rollback`, `<app>-promote`), `registry.tsv` row, `environments.json` entry, and app folder. Requires `--konfirmasi <nama>` typed exactly like the app name. The GitHub repository is **not** touched, but the Jenkins build history is lost together with the job. |
| `autore init` | `in` | Generates standardized `Dockerfile`, `Jenkinsfile`, `.dockerignore`, and `VERSION` for python, nodejs, java, go, dotnet, or php. Default mode is fully automatic and asks nothing: app name defaults to the folder name, stack is detected from project files, app port is read from an existing `Jenkinsfile`/`Dockerfile` then falls back to the stack port, and deploy port is reserved from the local ledger. `--manual` asks for name, stack, ports, and overwrite confirmation instead. Existing pipeline files are refused without `--force` in automatic mode (manual mode asks first). When launched from the interactive menu it also runs `git init -b main` and installs the pre-commit hook. An empty folder needs `--stack` in automatic mode. Prints a one-line update notice when a newer release exists; offline checks stay silent. `--health-path` overrides the auto-detected health route (default `/health`). |
| `autore dev` | — | Runs the current folder locally without GitHub or Jenkins: watches project changes with Docker Compose 2.23.0+. Python/Node ordinary edits sync and restart without rebuilding; dependency/Dockerfile changes rebuild; Java/Go changes rebuild the project. The first image build may take minutes. `Ctrl+C` stops this run and removes its Compose resources. Leftover `autore-dev-<app>-<pid>` projects from this folder whose PID is already dead (terminal closed by force) are removed before starting; projects of live runs are left alone. Writes `Dockerfile`/`.dockerignore` only when missing. On a non-zero Compose exit, prints the exit code and the local test command to check; it does not run `docker compose down`, so check `docker ps` before assuming the app stopped. Flags: `--app-name` (default: folder name), `--project-name` (default: `autore-dev-<app-name>-<pid>`; shown in startup output), `--stack` (default: detected from folder contents), `--app-port` (default: stack port), `--port` (default: first free port in 8300-8400), `--no-watch` (skip Compose Watch and its 2.23.0 version check; plain build + `up`, no hot reload). |
| `autore doctor` | `doc` | Diagnoses health of Runner, Docker daemon, Java runtime, and Jenkins connection. `--bersihkan` also removes only safe garbage: stale binary backups, release asset directories for other versions, old web cache, leftover `/tmp` test folders, and dangling Docker images. |
| `autore scan` | — | Pre-build security scan: Static Byte Guard + Gitleaks + Trivy. Supports `--no-docker` fast mode. |
| `autore scan-image` | — | Post-build container scan: verifies non-root execution, scans CVEs, and exports CycloneDX SBOM. |
| `autore hook install` | — | Installs the local Git pre-commit gate: static guard + native Gitleaks on staged files (no Docker). An existing user hook is backed up and chained. |
| `autore hook status` | — | Reports whether the Autore-managed pre-commit hook is installed and executable in the current repository. |
| `autore hook uninstall` | — | Removes the managed hook and restores the previous user hook from `pre-commit.user-backup`. |
| `autore sbom` | — | Inspects software supply chain dependencies from build CycloneDX SBOM artifacts. |
| `autore pipeline` | — | Records pipeline stage progress into the status store (called by the Jenkins pipeline, not by humans). |
| `autore env init` | — | Adds a staging and a production entry (target + deploy port) for every app in `registry.tsv` to `environments.json`; Settings → Lingkungan edits the same file. |
| `autore port check` | — | Port guard called by the pipeline: proves the deploy port belongs to this app before a container claims it, so two apps cannot fight over one port. |
| `autore jenkins cabang` | — | Creates or updates the multibranch branch-build job for one application (used for pull-request branches). |
| `autore cabang daftar` | — | Lists an app's branch (pull-request) builds, kept apart from the release track. |
| `autore release status [--json]` | — | Prints the raw release ledger events and the append lock state. |
| `autore release record` | — | Appends a raw deploy or pipeline-failure event to the release ledger (called by the Jenkins pipeline, not by humans). |
| `autore release trigger-rollback` | — | Triggers the `<app>-rollback` Jenkins job by digest (called by the Hono API; Jenkins credentials stay in the CLI). Refreshes the job XML from `Jenkinsfile.rollback` on every trigger (creating the job if absent) so the declared parameters never go stale, and signs the `ROLLBACK_APPROVAL_TOKEN` that binds release, actor, environment, deployment target, digest, port, and health path. |
| `autore release trigger-promote` | — | Triggers the `<app>-promote` Jenkins job by digest (called by the Hono API) after the API has enforced the role, status and four-eyes rules. |
| `autore release rollback-id` / `promote-id` | — | Prints the next ledger event id for a build so the caller can record the outcome. |
| `autore release sign-approval` | — | Mints a standalone HMAC approval token (`v1:<expiry>:<mac>`) with the same helper `trigger-promote` uses internally; in normal promotion the API-invoked `trigger-promote` does the signing. Key comes from `--secret-file`, else `AUTORE_APPROVAL_SECRET_FILE`, else `/etc/autore/approval.key`. Used by `scripts/test-promote-four-eyes.sh` and manual verification — the pipeline itself never calls it. |
| `autore release verify-approval` | — | Gerbang empat mata promosi production (called by `Jenkinsfile.promote`, not by humans): menolak bila release belum disetujui, keputusan terakhirnya `rejected`, atau pelaku = penyetuju. Pelaku diambil dari token bertanda tangan, jadi mengganti `PROMOTE_ACTOR` di Jenkins membatalkan token. |
| `autore release sign-rollback` | — | Same as `sign-approval` but for the rollback path: mints a token over `rollback`, release, actor, environment, deployment target, digest, port, and health path. Used by `trigger-rollback` and `scripts/test-promote-four-eyes.sh`; a promotion token is not accepted as a rollback token (and vice versa). |
| `autore release verify-rollback` | — | Rollback gate (called by `Jenkinsfile.rollback` through the root helper `autore-verify-rollback`, not by humans): refuses a missing, expired, or mismatched token before the deploy script runs. |
| `autore ledger <periksa\|ekspor\|migrasi\|riwayat\|cari\|bersihkan>` | — | Release ledger maintenance: health report (events, segments, corrupt lines, date range), JSON export, copying events from the old single-file ledger into monthly segments (`migrasi`, a dry run unless `--terapkan` is given), per-app history, search by actor login, and the only deletion path — it archives the affected events to `<workspace>/arsip/` first and refuses to run unless you type `hapus`. Nothing trims the ledger automatically. |
| `autore kemampuan` | — | Prints this host's capabilities as machine-readable data (consumed by the dashboard to decide which stacks are available). |
| `autore start / stop / restart` | — | Controls background services via systemd user manager. |
| `autore logs` | — | Streams real-time operational logs from dashboard and API services (`--lines N`, `--no-follow`). |
| `autore console` | — | Read-only console for what Autore runs on the server: `build:<app>`, `app:<app>`, `layanan:<unit>`, or `sistem` (`--build N`, `--mulai N`, `--follow`, `--lines N`, `--json`). App names are checked against `registry.tsv` and units against a fixed list, so no caller-supplied command is ever executed. Secrets are masked and ANSI/`ESC[8m` blocks stripped before output. The dashboard consumes `--json` through `GET /api/console` (admin only). |
| `autore rilis` | — | Publishes a new CLI release from the release host in one run: picks the version number (patch bump when the tag for `cli/Cargo.toml` is already published and installed), runs the gates (tests, clippy, check-content), writes the version, commits and pushes `main`, builds Linux musl + Windows into `~/autore-aset/v<version>/` (the macOS arm64 binary is built on a Mac via `scripts/build-macos-release.sh` and placed there first), uploads the assets and `SHA256SUMS` to GitHub Releases, verifies them from the outside, fills the release notes, then installs the binary, the CI copy at `/usr/local/lib/autore-ci/autore` and the repo hook here. Rerunning resumes what is left; a failing step stops the run. |
| `autore update` | — | Downloads and atomicity verifies the latest binary release from GitHub Releases. It replaces the CLI binary only; the dashboard is a separate Next.js build, so its sidebar version stays stale until the web app is rebuilt |

Branch locking has its own page: [`BRANCH-PROTECTION.md`](BRANCH-PROTECTION.md) — the two tiers, the `kebijakan.conf` rules, and what each GitHub error means.

`autore rilis` is the producer side: it publishes the assets `autore update` then consumes.

`autore update` does not rebuild the dashboard. On a host that serves it, run `scripts/deploy-web.sh` (installed as `~/bin/autore-deploy-web`) after updating: it pulls, builds into `.next-baru`, swaps, restarts the unit, and rolls back to `.next-lama` if the new build does not answer. Run it as the repo owner, never as root.

```bash
# Example usages
autore st
autore init --app-name claims-service --stack python --app-port 8000 --deploy-port 8083
autore scan --no-docker --path .
autore scan-image --image 127.0.0.1:5000/claims-service:build-10 --severity HIGH,CRITICAL --sbom-output dist/sbom.cdx.json
autore logs --lines 50 --no-follow
```

### Pre-commit security gate

`autore hook install` writes `.git/hooks/pre-commit` with two layers that run before every commit:

| Layer | Tool | Scope | Typical cost |
|---|---|---|---|
| Static guard | `autore scan --no-docker` | whole working tree | ~40 ms |
| Secret detection | native `gitleaks` (`git --staged`) | staged files only | ~20 ms |

`autore hook status` reports whether the managed hook is active, and `autore hook uninstall` removes it
and restores a previous hook from `.git/hooks/pre-commit.user-backup` (an existing non-Autore hook is
backed up and chained automatically, never overwritten). Set `AUTORE_HOOK_DOCKER=1` to run the static
guard through Docker instead of the `--no-docker` fast path.

The gate is fail-closed: if `gitleaks` is missing from the machine or exits with any non-zero code,
the commit is blocked and the install command for the pinned version (v8.21.2, same as the CI image)
is printed. Container CVE scanning (Trivy) stays in Jenkins, where the vulnerability database is
always fresh; running it per commit would add more than a minute to every commit.

### Repository ruleset configuration (`.gitleaks.toml`)

A `.gitleaks.toml` in the repository is picked up automatically, by the hook **and** by the
authoritative CI scan. Two keys are mandatory, and both fail silently when missing:

```toml
[extend]
useDefault = true          # without this the file REPLACES the default ruleset

[allowlist]
regexTarget = "line"       # default target is the matched secret, not the whole line
regexes = ['''dummy-value''']
```

Without `useDefault = true` gitleaks loads only the contents of the file, so the entire default
ruleset is switched off and every scan reports "no leaks found" for any secret. Without
`regexTarget = "line"` the allowlist entries never match. Both mistakes produce a green scan,
never an error, which is why the pre-commit gate blocks commits when `.gitleaks.toml` exists
without `useDefault`.

Emergency bypass (single commit, never as a habit):

```bash
AUTORE_HOOK_SKIP=1 git commit -m "hotfix"
```

Install the native scanner once per developer machine:

```bash
curl -sSfL https://github.com/gitleaks/gitleaks/releases/download/v8.21.2/gitleaks_8.21.2_linux_x64.tar.gz \
  | tar -xz -C "$HOME/.local/bin" gitleaks
```

---

## Verification & Testing

Both the core binary and the web monorepo maintain rigorous test suites:

```bash
# Core Rust CLI (from cli/) - 782 tests total (697 unit/binary + 83 integration, 2 ignored)
cargo test                       # 780 passed; 2 ignored
cargo test --bin autore          # 697 passed
cargo test --test admin_cli      # 7 passed
cargo test --test launcher_cli   # 5 passed

# Web unit and contract tests (from web/) - 1616 tests across 163 files
npx vitest run                   # contracts + api + dashboard

# Web typechecks and production build (from web/)
( cd packages/contracts && npx tsc --noEmit )
( cd apps/api && npx tsc --noEmit )
( cd apps/dashboard && npx tsc --noEmit )
npm run build:dashboard

# Browser E2E, mobile contract, and accessibility (from web/) - 85 tests across 13 spec files
npm run test:e2e                 # Playwright: a11y, audit, beranda-tampilan, dashboard, fase2a, hapus-app, layout-wide, mobile, quick-start-e2e, role-ui, sbom-e2e, settings, sidebar-toggle
npm run test:e2e -- e2e/a11y.spec.ts   # axe-core, WCAG 2.1 AA on 6 routes + dark-mode toast
```

Playwright reads `AUTH_SECRET` / `NEXTAUTH_SECRET` from `web/.env`, so run it through the
`npm run test:e2e` wrapper (dotenv-cli); a bare `npx playwright test` fails at global setup.

CI scope note: Stage 5 of the Jenkins pipeline (`scripts/ci-web-tests.sh`) runs `npm ci`,
`npx vitest run`, `tsc --noEmit` for the three packages, and `npm run build:dashboard`.
Stage 5.5 (`scripts/ci-web-e2e.sh`) runs the Playwright suites, including the axe-core
accessibility pass, and archives its artifacts. A green pipeline does not prove locally
flaky browser contracts: reproduce failures from the archived report and fix the root cause.

---

## Repository Structure

```text
Autore/
├── install.sh / install.ps1      # Automated single-command platform installers
├── cli/                          # Core: Rust binary (host operations, scans, deploys, release jobs)
│   ├── src/                      # main.rs, admin.rs, active.rs, launcher.rs, templates.rs, scanner.rs,
│   │                             # external.rs, hooks.rs, github.rs, jenkins.rs, workspace.rs, status.rs,
│   │                             # runs.rs, pipeline_record.rs, progress.rs, sbom.rs, doctor.rs, tui.rs, updater.rs,
│   │                             # release.rs, rilis.rs, ledger.rs, tandatangan.rs, kunci_kerja.rs, kebijakan.rs,
│   │                             # lingkungan.rs, cabang.rs, connect.rs, dev.rs, console.rs, hapus.rs, pindai.rs,
│   │                             # pipeline_identity.rs, port.rs, rahasia.rs
│   ├── tests/                    # Integration suite: active, admin, cabang, connect, deploy, dev, init, launcher,
│   │                             # lingkungan, pipeline_record, pipeline_scaffold, repository_health, runs, sbom,
│   │                             # scan, versi_dashboard
│   └── Cargo.toml
├── web/                          # Interface: npm monorepo workspaces
│   ├── packages/contracts/       # @autore/contracts: shared payload types + fail-closed validators
│   ├── apps/dashboard/           # Next.js 15 App Router: /, /pipeline, /applications, /applications/sbom,
│   │                             # /kerja, /antrean, /notifikasi, /console, /bukti-rilis, /peran,
│   │                             # /audit, /security, /settings, /settings/lingkungan, /login, /403
│   │   └── e2e/                  # 13 Playwright suites (a11y, audit, beranda-tampilan, dashboard, fase2a, hapus-app, layout-wide, mobile, quick-start-e2e, role-ui, sbom-e2e, settings, sidebar-toggle)
│   ├── apps/api/                 # Hono API (auth, roles, rate limiter, audit trail, release workflow, CLI bridge)
│   ├── allowed-users.json        # Primary GitHub user whitelist
│   └── .env                      # Environment secrets (OAuth keys, secrets, session configurations)
├── deploy/                       # systemd user service definitions (autore-web-api, autore-web-dashboard)
├── vars/autorePipeline.groovy    # Jenkins Trusted Shared Library (authoritative fail-closed pipeline)
├── scripts/                      # Release, SonarQube, Nexus, and Telegram notification utility scripts
├── runner/                       # Jenkins agent provisioning and service configuration
├── sandbox/                      # Testbed environments (SonarQube, Nexus, local Docker registry)
├── docs/                         # RUNBOOK-{ACCESS,BACKUP-RESTORE,CREDENTIALS,INCIDENT,PROMOTE,ROLLBACK,UPGRADE,WATCHDOG}.md,
│                                 # PRODUCTION-ISOLATION-DESIGN.md, TUI-WINDOWS.md, prd-dev-staging-production.md, plan-fase-2-staging.md
├── assets/banner.png             # Official project banner asset
└── Jenkinsfile                   # Self-hosting CI/CD pipeline for the Autore repository
```

---

## Security Advisory & Invariants (C-1, C-2, H-6)

> [!WARNING]
> The current sandbox configuration is designed for controlled evaluation environments:
> 1. **C-1: Docker Group Membership**: The runner user belongs to the local `docker` group (equivalent to root privileges). Do not store production secrets or execute pull requests from untrusted external contributors. Production environments must transition to ephemeral rootless container runners as outlined in [`docs/PRODUCTION-ISOLATION-DESIGN.md`](docs/PRODUCTION-ISOLATION-DESIGN.md).
> 2. **C-2: Authoritative Pipeline**: Build steps must always be enforced through the admin-controlled Jenkins Trusted Shared Library (`vars/autorePipeline.groovy`). Application repositories are treated as untrusted inputs.
> 3. **H-6: Network Perimeter**: The dashboard (`:9120`) binds all host interfaces on purpose; Jenkins (`:8080`), Nexus (`:8082`), and SonarQube (`:9000`) bind three explicit addresses instead — host loopback, the office LAN IP, and the tailnet IP, as configured in the `sandbox/` compose files — so operators and the IT team reach them from their laptops. Exposure control is the host firewall/proxy, not the bind address. The API (`:9121`) and the Docker registry (`:5000`) stay loopback-only. See [Network Surface](#network-surface).

---

## Network Surface

The dashboard binds `0.0.0.0` on purpose. Jenkins, Nexus, and SonarQube bind only the three
addresses an operator actually uses (loopback, office LAN IP, tailnet IP) so the team can work from
their laptops without publishing to every interface. The API and the Docker registry are
loopback-only; a new service that binds `0.0.0.0` is a defect unless this table and its firewall
rule say so.

| Service | Address | Command |
|---|---|---|
| Web dashboard (Next.js) | `0.0.0.0:9120` (LAN + tailnet) | `npm run start:dashboard` |
| Web API (Hono) | `127.0.0.1:9121` | `npm run start:api` |
| Docker registry | `127.0.0.1:5000` | `sandbox/` stack |
| Jenkins | `127.0.0.1:8080` + LAN IP + tailnet IP | `sandbox/` stack |
| Nexus | `127.0.0.1:8082` + LAN IP + tailnet IP | `sandbox/` stack |
| SonarQube | `127.0.0.1:9000` + LAN IP + tailnet IP | `sandbox/` stack |

The dashboard address is set in `web/apps/dashboard/package.json` (`next start -H <address>`).
Changing it requires updating the same value in `cli/src/launcher.rs` (`susun_url`, and the port
probe that uses the bound host rather than `localhost`); otherwise `autore` prints a dead URL and
reports the dashboard as unreachable.

Verification after any change to the binding:

```bash
ss -lntp | grep 9120              # must show 0.0.0.0:9120 (deliberate) or the chosen single address
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:9120/     # from the host
curl -s -o /dev/null -w '%{http_code}\n' http://<tailscale-ip>:9120/ # from another tailnet node
```
