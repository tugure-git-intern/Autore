# Autore

Autore is the internal DevSecOps platform: one CLI that generates the office
standard CI/CD pipeline for any application, then drives it through Jenkins until
a security-gated image reaches staging and production.

```text
dev laptop  →  GitHub  →  Jenkins (10 gates)  →  Nexus registry  →  staging → production
```

## Why it exists

Without Autore, every team writes its own Dockerfile and Jenkinsfile, and every
pipeline means something different by "passing". Autore removes that:

- **One gate definition.** Static guard, Gitleaks, Trivy, Clippy/SonarQube, web
  quality, E2E, SBOM, and digest verification — same order, same thresholds for
  every application.
- **Deploy by digest, not tag.** What gets promoted to production is the image
  that *already proved healthy in staging*, proven by the digest recorded in the
  ledger.
- **Evidence, not claims.** If a scanner did not actually run, the gate fails.
  There is no "assumed to pass".

## Where to start

<div class="grid cards" markdown>

- **First time here** → [Quickstart](get-started.md) — one application to a green
  pipeline, about 10 minutes.
- **Repo already exists** → [Connect an existing repo](howto/connect.md).
- **Working on an app today?** → [Daily workflow](howto/daily-workflow.md) — access, local checks, staging gates, QA handoff.
- **Need release proof?** → [Release evidence](concepts/release-evidence.md) — ledger, digest, approval, deployment, and audit sources.
- **Audit asking who may approve or promote?** → [Roles & permissions](concepts/separation-of-duties.md) — role order, the dual-power gap, and how to download the roles document (PDF or Word).
- **Something is broken** → [Troubleshooting](troubleshooting.md) or
  [Runbooks](runbooks/RUNBOOK-PROMOTE.md).
- **Need the command list** → [CLI commands](reference/cli.md).
- **Want the system map?** → [Architecture](concepts/architecture.md) — how dashboard, API, CLI, and release jobs fit together.

</div>

## Current coverage

| Part | Status |
|---|---|
| Tech stacks | Python, Node.js, Java, Go, .NET, PHP |
| Registry | Nexus (`:8081`, UI on `:8082`) |
| Deploy target | Staging + production Docker hosts on the office VPS |
| Dashboard | Next.js, port 9120 |
| API | Hono, port 9121 |
| Auth | GitHub OAuth + allowlist, roles `dev` < `qa` < `admin` |

Internal source archive documents are excluded from the published site. The canonical operational runbook sources `docs/RUNBOOK-*.md` are not archives: published pages include them as snippets where referenced. Other archives are not published.
