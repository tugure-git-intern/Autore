# Quickstart

One application from nothing to a green first pipeline. About 10 minutes once the
prerequisites are in place.

## Prerequisites

| Requirement | Notes |
|---|---|
| OS | Linux x86_64 — the installer only supports this |
| Docker Engine | v24 or newer, daemon must be running |
| Java | for the local Jenkins agent (`autore doctor` checks it) |
| Git | the repo needs an `origin` pointing at GitHub |
| Access | GitHub token + office Jenkins credentials |

No Jenkins access or GitHub token yet? Ask an admin first — `doctor` will fail at
the credential step, not this one.

## 1. Install the CLI

```bash
curl -fsSL https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.sh | bash
```

The installer downloads the static musl binary, verifies it against
`SHA256SUMS`, and puts it on `PATH`.

## 2. Check the machine

```bash
autore doctor
```

This checks Runner, Docker, Java, and Jenkins. Fix anything red before moving on —
the remaining steps depend on all four.

## 3. Create the application

For a folder that already contains code:

```bash
cd ~/my-project
autore quick-start --stack python --app-port 8000
```

For an empty folder that should be filled with sample code:

```bash
autore quick-start --app-name demo-api --stack python --kode contoh
```

`quick-start` does five things in order: writes the standard `Dockerfile` +
`Jenkinsfile`, creates the GitHub repo, pushes, registers the project in Jenkins,
then triggers the first build.

### Flags you will actually use

| Flag | Meaning | Default |
|---|---|---|
| `--stack` | `python`, `nodejs`, `java`, `go` | guessed from folder contents |
| `--app-port` | application port **inside** the container | the stack's standard port |
| `--deploy-port` | host port for the deployed container | first free port from 8081 |
| `--kode` | `contoh` or `kosong` | `kosong` |
| `--org` | target GitHub organisation | the token owner's account |
| `--kunci` | `ringan` (anti force-push) or `penuh` (PRs required) | from `~/.config/autore/kebijakan.conf` |
| `--wajib-review` | required reviews in `penuh` mode, 0–6 | from policy, usually 1 |

!!! tip "Office repo vs personal repo"
    Without `--kunci`, policy decides: repos in the office organisation get
    `penuh`, personal repos get `ringan`. Do not downgrade an office repo's lock
    just to speed up one PR.

## 4. Wait for green

The first build runs 10 gates in order — see [Pipeline stages](concepts/pipeline.md)
for what each one proves. The first build is usually the slowest because base
images are not cached in the registry yet.

If a gate is red, do not patch the pipeline. Almost every first failure comes from
one of these:

- wrong application port (`--app-port` does not match what listens in the container)
- no health endpoint — see [Health checks](concepts/health.md)
- files that should never be committed (`.env`, keys) caught by Gitleaks

## 5. Look at the result

```bash
autore status        # summary of registered apps
autore runs          # build history
autore logs --lines 100
```

Dashboard: `autore start`, then open `http://<host>:9120`.

## Next steps

- Repo already existed? Use [Connect an existing repo](howto/connect.md).
- Green in staging and ready to ship? [Promote to production](runbooks/RUNBOOK-PROMOTE.md).
- Build is red and the cause is unclear? [Troubleshooting](troubleshooting.md).
