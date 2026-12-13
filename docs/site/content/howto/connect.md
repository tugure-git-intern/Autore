# Connect an existing repo

For a GitHub repo that already contains code and has commit history. If the repo
does not exist at all, use [Quickstart](../get-started.md).

## What `connect` does

Five steps, in order, stopping at the first failure:

1. `clone` the repo into the chosen parent directory
2. add `Dockerfile` + `Jenkinsfile` **only if missing** (existing files are never
   overwritten)
3. `push` the pipeline commit
4. register the project in Jenkins
5. trigger the first build

!!! note "Ports are reconciled, not copied blindly"
    A `Jenkinsfile` written by `autore init` on another machine carries that
    machine's `deployPort`. If it differs from the staging port this server
    reserved, `connect` rewrites that one number and says so — the container, the
    ledger, and the repo always agree.

!!! warning "No `/health` yet? Add it before the first build"
    `connect` still registers the repo, but the pipeline stops at the deploy stage
    (gate 10) until the app answers `GET /health` with JSON `{"status":"ok"}` on
    its internal port. Copy the snippet for your stack first —
    [Health checks](../concepts/health.md#add-it-to-an-existing-repo).

## Command

```bash
autore connect --repo tugure-reasuransi/some-repo
```

Accepted `--repo` forms: `<owner>/<repo>`, `github.com/<owner>/<repo>`, or a full URL.

### Important flags

| Flag | Meaning | Default |
|---|---|---|
| `--repo` | source repo | required |
| `--path` | parent directory to clone into | current directory |
| `--app-name` | application name on the server | repo name |
| `--stack` | `python`, `nodejs`, `java`, `go`, `dotnet`, `php` | guessed from repo contents |
| `--app-port` | application port inside the container | the stack's standard port |
| `--deploy-port` | host port | first free port |
| `--branch` | branch the pipeline runs on | the repo's default branch |
| `--kunci` | `ringan` or `penuh` | from `~/.config/autore/kebijakan.conf` |
| `--wajib-review` | required reviews in `penuh` (0–6) | from policy, 1 |
| `--resume` | continue a pushed checkout matching repo/branch | off |

## If the clone already exists

`connect` makes its own checkout. If the target directory already exists and its
contents match, `--resume` continues from the push instead of starting over at the
clone — useful when step 4 or 5 failed and you do not want to redo everything.

From the dashboard you do not have to choose anything: if the folder is left over
from a failed attempt on the same repo, Autore resumes it on its own. A folder
holding a different repo is never overwritten — Autore asks for another
application name.

## One application, one process

`connect` and `deploy` lock the application name through `.kunci/<name>.lock` in
the workspace. Every process reads that lock, so an `autore` command in a
terminal and a button in the dashboard cannot work on the same application at the
same time. If you see "sedang diproses oleh ..." (already being processed), wait
for that action to finish. A lock left behind by a dead process (e.g. the VPS
rebooted) is taken over automatically after two hours, or you can delete
`.kunci/<name>.lock` yourself.

## If the push is rejected with `403` (bot not a collaborator yet)

`connect` pushes to your repo as the bot account. While that account is not
invited, GitHub rejects the `kirim` (push) step and the message names the account
to invite:

```
Push ditolak GitHub (403): akun `tugure-git-intern` tidak punya izin tulis ke
https://github.com/<owner>/<repo>. Perbaikan: buka <repo>/settings/access, ...
lalu jalankan ulang dengan --resume supaya tidak clone dari nol.
```

1. Open `https://github.com/<owner>/<repo>/settings/access`.
2. Add the bot account with **Write** access.
3. Accept the invitation from that bot account.
4. Retry `autore connect --repo <owner>/<repo> --resume`.

An attempt that fails at the `kirim` step leaves no application in the dashboard
list; the folder stays so it can be resumed.

## If the repo already has its own Dockerfile

Your file is kept. The consequence: the pipeline gates the image your Dockerfile
produces, so make sure that

- the process runs as non-root (the post-build gate checks the UID)
- the application listens on the `--app-port` you passed
- there is a `/health` answering `{"status":"ok"}` — see
  [Health checks](../concepts/health.md)

## If `connect` stops at the Jenkins step (`401`)

The usual cause is an expired Jenkins API token, not a wrong username. Create a
new token at `<jenkins-url>/user/<your-user>/configure`, then save it again: run
`autore` (menu) and refill the Jenkins access, or replace the `token=` line in
`~/.config/autore/jenkins.conf`. The error message names both paths.

## If you only want to lock the repo

No `connect` needed. Use `autore kunci-repo` — no clone, no Jenkins:

```bash
autore kunci-repo --repo tugure-reasuransi/some-repo --kunci penuh --wajib-review 1
```
