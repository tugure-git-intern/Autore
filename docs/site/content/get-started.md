# Quickstart

One application from nothing to a green first pipeline. About 10 minutes once the
prerequisites are in place.

## Prerequisites

| Requirement | Notes |
|---|---|
| OS | Linux x86_64, Windows 10/11 x86_64, **or** macOS arm64 (Apple Silicon) — all three binaries ship in every release |
| Docker Engine | v24 or newer, daemon must be running. On Windows: Docker Desktop (WSL2 backend) or any reachable Docker CLI |
| Java | for the local Jenkins agent (`autore doctor` checks it); on Windows a JDK on `PATH` |
| Git | the repo needs an `origin` pointing at GitHub |
| Access | GitHub token + office Jenkins credentials |

No Jenkins access or GitHub token yet? Ask an admin first — `doctor` will fail at
the credential step, not this one.

## 1. Install the CLI

=== "Linux"

    ```bash
    curl -fsSL https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.sh | bash
    ```

=== "macOS (Apple Silicon)"

    ```bash
    curl -fsSL https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.sh | bash
    ```

=== "Windows (PowerShell)"

    ```powershell
    irm https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.ps1 | iex
    ```

    The installer puts `autore.exe` in `%USERPROFILE%\.autore\bin` and adds that
    folder to your **user** `PATH`. Open a new PowerShell window afterwards — the
    current one keeps the old `PATH`.

All installers download the release binary and its `SHA256SUMS`, and refuse to
install when the hash does not match. To use a specific release with the Windows
installer, set the version **before** running it:

```powershell
$env:AUTORE_VERSION = "v0.6.11"
irm https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.ps1 | iex
```

Linux and macOS `install.sh` always install the latest release; for a specific
version, download `autore-linux-x86_64-musl` or `autore-macos-aarch64` from the
release page, then `chmod +x` it and put it on your `PATH`.

Verify by hand on Windows (compare against `SHA256SUMS` on the release page):

```powershell
autore --version
Get-FileHash "$env:USERPROFILE\.autore\bin\autore.exe" -Algorithm SHA256
```

!!! warning "If Windows blocks the download"
    Release binaries are not code-signed yet. Do **not** turn off Smart App
    Control, WDAC or AppLocker for this — ask an admin, or build from source
    (`cargo build --release --manifest-path cli\Cargo.toml`).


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

`quick-start` does four things in order: writes the standard `Dockerfile` +
`Jenkinsfile`, creates the GitHub repo, pushes, then registers the project in
Jenkins. It stops there — **no build is triggered**. The first build runs
automatically after your next push (Jenkins polls the repo every minute),
or immediately when you run `autore deploy`.

That is deliberate: a freshly created application has no code of its own yet, so
it must not produce a release that asks for production approval. Even when
Jenkins polls the repository and finds the scaffold commit, the pipeline skips
the build entirely until a commit from a human exists.

### Flags you will actually use

| Flag | Meaning | Default |
|---|---|---|
| `--stack` | `python`, `nodejs`, `java`, `go`, `dotnet`, `php` | guessed from folder contents |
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

## 4. Push your code, then wait for green

After your first push, the build runs 10 gates in order — see [Pipeline stages](concepts/pipeline.md)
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
