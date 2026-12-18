# Daily workflow

The normal path from "I have access" to "my change is verified in staging and
ready for the release decision". Follow the steps in order; stop at the first red
result instead of pushing past it.

This page covers daily development and QA work. Incident and release procedures
live in the runbooks and are linked, not copied, below.

## 1. Get access through an admin

Ask an admin for:

- access to the office GitHub organisation and the repository you work on;
- office credentials (Jenkins and related services) through the channel your
  admin specifies;
- the dashboard role that matches your job: `dev`, `qa`, or `admin`.

Never ask for or paste credentials in a public chat channel. If a credential
leaks, treat it as compromised and escalate to the infrastructure admin instead
of deleting the message and moving on.

## 2. Check the machine and set up the app

```bash
autore doctor
```

**Before any `autore deploy` command:** inspect `git status --short` and `git diff`; run only after reviewing all changes and confirming `git diff` is clean. `autore deploy` may stage and commit project changes, push `main` (retrying with force-push if normal push fails), then trigger Jenkins. Never use it for diagnostics or credential rotation; follow the credential runbook instead.

Fix anything red before continuing. Then set up the application that matches
your situation:

- **New application** — see [Quickstart](../get-started.md):
  `autore quick-start --app-name <app> --stack <stack>`. This registers the
  Jenkins job but builds nothing: the first build runs after your next push.
- **Existing repository** — see [Connect an existing repo](connect.md):
  `autore connect --repo <owner>/<repo>`

Check `autore <command> --help` or the [CLI reference](../reference/cli.md)
before adding flags you have not used.

## 3. Understand the environments

| Environment | What it is for |
|---|---|
| staging | Verification: the pipeline proves the image healthy here before anyone may promote it. |
| production | User-facing: changes here affect real users, so promotion is a separate, approved step. |

The application must answer `GET /health` with `{"status":"ok"}` on its internal
port. The deploy gate fails without it — see
[Health checks](../concepts/health.md).

## 4. Run the relevant local checks first

Run the checks that match your change before triggering a deploy, for example:

```bash
autore scan
```

`autore scan --no-docker` is a local pre-commit convenience only. It is
**non-authoritative** and is never acceptable as CI gate evidence: the pipeline
runs its own scanners and fails when a scanner could not run. A green local scan
does not replace any pipeline gate — see [Pipeline stages](../concepts/pipeline.md).

## 5. Trigger the deploy and watch the gates

```bash
autore deploy --path <dir>
```

Review the preflight warning in step 2 first: this command can stage and commit
project files, push `main` (retrying with force-push), then trigger Jenkins.

`deploy` registers the project in Jenkins and **immediately triggers a build**.
Triggering is not deploying:

- an HTTP `202` response (from the dashboard or API) means the Jenkins job was
  **queued/triggered**, not that the deployment finished or is healthy;
- the job is done only when the Jenkins build completes and the staging gates
  are green, including the health-verified deploy by digest.

Track the run instead of assuming the result:

```bash
autore status    # registered apps and last pipeline
autore runs      # build history
```

If a gate is red, read the failing stage in Jenkins and fix the cause. Do not
re-trigger repeatedly to "see if it passes".

## Working in branches

`main` is the branch the pipeline watches. With the `penuh` lock a direct push to
it is rejected by GitHub: the change must arrive through a pull request with at
least the required number of reviews (`autore kunci-repo` sets this per repo; the
flags are in [Connect an existing repo](connect.md)). The habit is one task per
branch — push the branch, open the pull request, take the review, merge into
`main`. The Jenkins job polls that branch every minute, so the merge itself
starts the build; no manual trigger needed. A version bump still lands in staging
first — production is a separate, approved promotion.

To see exactly what changed, open the build in Jenkins from the application page
in the dashboard ("Buka log build #n") and read the **Changes** tab: every commit
with its files. The same commit, branch and build number are recorded on the
release evidence page for the audit trail.

## 6. Hand off to QA and the release runbooks

With staging green, the release waits for a QA decision. The daily workflow ends
here; the next steps have their own procedures:

- **Release decision and promotion** — follow the
  [Promote runbook](../runbooks/RUNBOOK-PROMOTE.md).
- **Staging or production failure** — follow the
  [Rollback runbook](../runbooks/RUNBOOK-ROLLBACK.md). Do not improvise restarts
  or copy rollback steps into your daily routine.
- **What to record as proof** — see [Release evidence](../concepts/release-evidence.md).

## QA: the release decision

QA reviews a release while it is `menunggu_persetujuan` (awaiting approval).
Before deciding, check:

1. the gate results in Jenkins — every required gate actually ran and passed;
2. staging health — the active staging deployment is healthy;
3. the image digest on the release card matches the verified staging deployment;
4. the release history — who created it, earlier rejections, and whether a newer
   build has already replaced it in staging.

Then use the release decision controls on the release card in the dashboard:

- **Approve** — records an `approved` event with your login in the
  release ledger. Approve only when the checks above hold. You cannot approve a
  release you created yourself.
- **Reject** — requires a reason. Write an actionable reason (what fails
  and what must change); it is stored on the `rejected` event in the ledger and
  shown on the release card. A rejected release needs a developer revision and a
  new build, not a second click on Approve.

The **Promote to Production** button has a separate gate: only `admin`, only after approval, and it triggers the promote job (`202` means job triggered). Role gates enforced by the API:

| Action | Minimum role | Notes |
|---|---|---|
| Approve / Reject | `qa` | |
| Promote to production | `admin` | |
| Rollback staging via UI or API | `qa` | Release must hold the active staging deployment; status must allow rollback; healthy prior deployment required. |
| Rollback production via API | `admin` | Active release and healthy prior deployment required. |

The **Rollback Production** button is hidden for every role below `admin`, and the API rejects those roles with HTTP `403` as well. The **Rollback Staging** button is shown to `qa` and above on the release card that currently holds the active staging deployment. Do not use a production button for testing; rollback testing goes through the staging button or the API only with admin approval and an approved isolated non-production test app.

The API also enforces a two-person rule: the account that approved the release
cannot trigger its promotion — the request is rejected with `403`. A different
admin must run the promote step, so two people have seen the release before
production changes. The API also rejects the promotion with `409` when the
release version equals the version currently active in production: the same
number means nothing changed for the user, so raise the version first. Apps
without a version file, and productions that never received a versioned release,
are not blocked by this gate. Follow
the [Promote runbook](../runbooks/RUNBOOK-PROMOTE.md) for the actual procedure
and its preconditions; this page does not replace it.
