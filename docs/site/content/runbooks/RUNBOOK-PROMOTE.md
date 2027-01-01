# Promote to production

> **Draft — live procedure not verified. Do not execute a live promotion from this page.** This is an English translation of the Indonesian canonical runbook, not evidence of live testing. Infrastructure owners must validate and approve the procedure, target, change window, and recovery path before use.

## What promotion means

Promotion deploys the image currently active in staging to the production port, using the ledger-recorded image digest. It does not rebuild or retag the image. Promotion is rejected if the digest differs from the active staging deployment.

Each promotion records a `deploy_result` event for `production` in `~/autore-workspace/release-state.json`. The promoted release becomes `aktif`; the previous active release is demoted, leaving one active release per app.

## Prerequisites

Confirm every condition before requesting promotion:

| Requirement | Reason |
|---|---|
| Release status is `disetujui` (approved) | A release awaiting approval cannot go to production. |
| Active staging deployment uses this release's digest | Production accepts only the image verified in staging. |
| No newer build has replaced this release in staging | A moved staging pointer makes this a stale release. |
| Promoter is not the approver | The four-eyes rule applies. |
| `environments.json` has `production.deploy_port` and `production.container_port` for the app | Ports are never guessed. |
| Digest is not already in production | Re-promoting the same digest is rejected. |

## Who may promote

The server reads roles from `web/allowed-users.json` on each request, not from the browser token. Promotion requires role `admin`; the approver cannot be the promoter under the four-eyes rule.

| Action | Minimum role | Release status |
|---|---|---|
| Approve / reject staging | `qa` | `menunggu_persetujuan`; approval needs the card opened + a note |
| Promote to production | `admin` | `disetujui` |
| Roll back production | `admin` | `aktif`, with a healthy prior deployment |

The four-eyes rule is enforced by both the API and Jenkins: the approver cannot promote the same release. The Jenkins job rechecks `autore release verify-approval` against the same ledger, so triggering the job directly does not bypass approval.

QA approval leaves a trail. `POST /api/releases/:id/approve` rejects a body without a
`catatan` note (400) and rejects accounts that never opened the release (409) - opening
the card in the Antrean page and reading the release evidence both count as opened. The
note is written to the `approved` event and shows up as the decision step note on the
Release Evidence page, so the reason is readable without opening the ledger.

## Route 1 — dashboard UI (production)

1. Sign in to the dashboard as an `admin`.
2. Open `/pipeline?app=<app>`.
3. On the approved release card, select **Promote to Production**.
4. HTTP `202` means `<app>-promote` was triggered, not that production has changed. Wait for the Jenkins build to finish, then reload the page.

The UI may hide the control for roles or states that do not qualify; the API enforces the actual authorization and state checks.

## Route 2 — API

```bash
curl -sS -X POST "http://127.0.0.1:9121/api/releases/<release-id>/promote" \
  -H 'content-type: application/json' \
  --data '{}' \
  -b <dashboard-session-cookie>
```

`<release-id>` has the form `app:commit:build`, for example `tes:be99a959…:5`. The body is unused; the server reads the digest, build, and ports from the ledger and `environments.json`.

| Response | Meaning |
|---|---|
| `202` | Promotion job triggered; response includes `job`, `release_id`, and `digest`. |
| `400` | Invalid release ID; expected `app:commit:build`. |
| `403` | Caller is not `admin`, or caller is the approver. |
| `404` | Release is absent from the ledger. |
| `409` | Not approved, replaced in staging, digest differs from active staging, environment/port missing, digest already in production, or another promotion is running. |
| `502` | CLI could not trigger Jenkins; check Autore and Jenkins configuration. |

Only one promotion per app can run at a time; a concurrent request can receive `409`.

## Route 3 — direct Jenkins (emergency)

The `<app>-promote` job uses `Jenkinsfile.promote`, agent `vps-runner-1`, a 15-minute timeout, and `disableConcurrentBuilds`.

Required parameters: `PROMOTE_APP`, `PROMOTE_DIGEST` (`sha256:<64 hex>`), `PROMOTE_RELEASE_ID` (`app:commit:build`), `PROMOTE_BUILD` (number), `PROMOTE_ACTOR` (operator login), and `PROMOTE_APPROVAL_TOKEN` — mint it with `autore release sign-approval` over the same actor, digest, and ports (the actor must differ from the approver). For manual triggering, explicitly provide `PROMOTE_CONTAINER_PORT` and `PROMOTE_DEPLOY_PORT` from `environments.json`; Jenkinsfile defaults `8080`/`8154` are not app-specific values. A missing token fails stage 2, and changing any parameter invalidates the token.

This route still runs `release verify-approval`; approval and the four-eyes rule still apply.

## What runs behind the scenes

1. The API takes the per-app lock, reads the ledger, and checks the prerequisites above.
2. It calls `autore release trigger-promote`; the CLI refreshes the job from `Jenkinsfile.promote` in Autore `main` (creating it if absent), signs the approval token, then triggers it with the explicit digest and ports.
3. Jenkins validates parameters, runs `verify-approval`, then runs `/usr/local/lib/autore-ci/ci-deploy-by-digest.sh`:
   - starts candidate `<app>-production-candidate` on `deploy_port + 100`;
   - checks candidate health; on failure, leaves the old production container untouched and records `rolled_back` (`failed_no_active` if there was no old container);
   - replaces `<app>-production`, checks final health and digest, and restores the old image if this final check fails, recording `rolled_back`.
4. The job records a unique promotion ID with `autore release promote-id` and records the result with `autore release record --from-deploy-result … --environment production`.
5. `post { always }` sends a Telegram notification with result, app, release, digest, actor, port, and console URL.

Health contract: `/health` must return JSON with `status: "ok"`. Legacy apps without `/health` may use an agreed path that returns 2xx.

## Verification after promotion

These are documented checks, not proof of a live run. Run them only under an infrastructure-approved procedure.

```bash
curl -s "http://127.0.0.1:9121/api/releases?app=<app>" | jq '.data.releases[0], .data.environments'
docker inspect -f '{{index .Config.Image}}' <app>-production
curl -s http://127.0.0.1:<deploy_port>/health
```

Expected evidence:

- target release is `aktif`, and only one release for the app is `aktif`;
- production `active_deployment_id` points to deployment `…-production-<build>`;
- container image equals the release digest (`@sha256:…`, not a tag);
- `/health` returns `{"status":"ok"}`;
- prior release is no longer `aktif`.

## If promotion fails

1. `409`: read the response. Resolve approval, stale staging pointer, digest mismatch, missing port/environment, duplicate production digest, or concurrent promotion before retrying.
2. `403` with the different-approver message: ask a different admin to promote.
3. Job succeeded but dashboard did not change: inspect the latest production `deploy_result`; a job without `PROMOTE_ACTOR` or `RESULT_JSON` records no result.
4. Final health check failed: the script records restoration of the old container. Diagnose the cause (for example registry `429`, port conflict, or container crash) before an approved retry; do not repeat blindly.
5. Production becomes unhealthy after a successful promotion: stop and use an infrastructure-approved rollback procedure. The separate production watchdog may initiate rollback, but its installation and live recovery are also Draft and unverified.
6. Ledger correction is not an approved live procedure. Quiesce and coordinate all ledger writers before any live-file change. First validate a copied offline fixture, including format integrity and reading all events. Do not touch the live ledger unless writers are quiesced, the copy is validated, and infrastructure owners approve the change. One malformed event can make `/api/releases` fail with `502`. **No manual-edit command is provided.**

## Prohibitions

- Do not promote tags such as `:latest` or `build-N`; use a digest.
- Do not rebuild the production image; production uses the image already verified in staging.
- Do not approve and promote the same release as one person.
- Do not guess ports or omit explicit ports from `environments.json`.
- Do not promote a release replaced in staging.
- Do not run two promotions for the same app concurrently.
- Do not edit `release-state.json` without a backup, quiesced writers, offline validation, and infrastructure approval.
