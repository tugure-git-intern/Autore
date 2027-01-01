# Roll back a release

> **Draft — live procedure not verified. Do not execute a live rollback from this page.** This is an English translation of the Indonesian canonical runbook, not evidence of live testing. Infrastructure owners must validate and approve the procedure, target, change window, and recovery path before use.

## What rollback means

Rollback redeploys the last healthy deployment in that environment other than the active one, using the image digest recorded in the ledger. It does not rebuild or use a tag. Each rollback records a new event in `~/autore-workspace/release-state.json` and changes that environment's `active_deployment_id`.

The system selects the most recent healthy deployment in the environment whose ID is not the active deployment.

## Who may roll back

The server reads roles from `web/allowed-users.json`, not from the browser token.

| Action | Minimum role | Release status / condition |
|---|---|---|
| Approve / reject staging | `qa` | `menunggu_persetujuan` |
| Promote to production | `admin` | `disetujui` |
| Roll back production via UI or API | `admin` | Active release and healthy prior deployment required |
| Roll back staging via UI or API | `qa` | Release must hold the active staging deployment; status allows rollback and a healthy prior deployment exists |

Rejecting a release requires a reason.

## Route 1 — dashboard UI (staging or production)

1. Sign in to the dashboard.
2. Open `/pipeline?app=<app>`.
3. On the release card, select **Rollback Staging** (`qa` and above) for the release that currently holds the active staging deployment, or **Rollback Production** (`admin`) on the release that is **Aktif** in production.
4. Confirm. HTTP `202` means `<app>-rollback` was triggered, not that deployment finished. Monitor Jenkins and verify health and ledger evidence.

The dashboard is not an authorization boundary. The API enforces its own gate: `qa` for staging, `admin` for production. A release that is not the active staging deployment does not show **Rollback Staging** — there is nothing to roll back there.

## Route 2 — API (staging or production)

```bash
curl -sS -X POST "http://127.0.0.1:9121/api/releases/<release-id>/rollback" \
  -H 'content-type: application/json' \
  --data '{"environment":"staging"}' \
  -b <dashboard-session-cookie>
```

The request body must include `environment`, exactly `staging` or `production` in lowercase. `Production`, `prod`, an empty value, `null`, or extra keys are rejected with `400`. There is no default environment; rollback without it does not run.

| Response | Meaning |
|---|---|
| `202` | Job triggered; monitor Jenkins for the final result. |
| `400` | Invalid body or release ID. |
| `403` | Insufficient role; production requires `admin`. |
| `404` | Release not found. |
| `409` | Invalid state/target/environment, missing configuration, or another rollback is running. |
| `502` | CLI could not trigger Jenkins or an upstream failure occurred. |

## What runs behind the scenes

1. The API calls `autore release trigger-rollback` for Jenkins job `<app>-rollback` (`Jenkinsfile.rollback`), agent `vps-runner-1`. The CLI refreshes the job XML from Autore `main` (creating the job if absent) and triggers the rollback in the same request, with a signed `ROLLBACK_APPROVAL_TOKEN`.
2. Job stage 2 verifies that token through `autore release verify-rollback` (root helper `autore-verify-rollback`) before touching docker: the token binds release, actor, environment, deployment target, digest, port, and health path. Triggering the job directly without a token is rejected.
3. The job uses the canonical `/usr/local/lib/autore-ci/autore` binary and `ci-deploy-by-digest.sh` in rollback mode.
4. The script pulls by digest, replaces the container, and checks health.
5. The result is recorded as a `rollback` event with `outcome` `rolled_back` or `rollback_failed` and `health` `ok` or `gagal`.

There is one job per commit, no automatic retry, and no rollback chain.

## Verification after rollback

These are documented checks, not proof of a live run. Run them only under an infrastructure-approved procedure.

```bash
curl -s "http://127.0.0.1:9121/api/releases?app=<app>" | jq '.data.releases[0], .data.environments'
docker inspect -f '{{index .Config.Image}}' <app>-<environment>     # must be @sha256:...
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<health-port>/
```

Expected evidence:

- target release is `rolled_back`, with `health` equal to `ok`;
- `environments[].active_deployment_id` points to the target deployment;
- container image equals the target digest;
- health endpoint returns `200`.

The dashboard should show the **Rolled Back** badge on that release card.

## If rollback fails

1. Read the latest event's `health` and `outcome`. `rollback_failed` with `gagal` means the container was replaced but is unhealthy, or the image pull failed.
2. Inspect the last `<app>-rollback` Jenkins console output for the digest and error.
3. Do not repeat blindly. Fix the cause first (for example registry `429`, invalid digest, or port conflict).
4. Ledger correction is not an approved live procedure. Quiesce and coordinate all ledger writers before any live-file change. First validate a copied offline fixture, including format integrity and reading all events. Do not touch the live ledger unless writers are quiesced, the copy is validated, and infrastructure owners approve the change. One malformed event can make `/api/releases` fail with `502`. **No manual-edit command is provided.**

## Prohibitions

- Do not roll back using tags such as `:latest` or `build-N`; use a digest.
- Do not edit `release-state.json` without a backup, quiesced writers, offline validation, and infrastructure approval.
- Do not use a different production app as a rollback test.
- Do not run two rollbacks for the same app concurrently.
