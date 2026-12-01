# Operational incident runbook

> **Status: Draft for live steps.** Diagnosis on this page is read-only.
> Restart, rollback, and credential-rotation steps are marked **Draft**: their procedures
> have not been tested on a live host and may only be run by the host-owning admin. Do not
> run Draft steps without approval and without recording the build/release ID first.

This page is the English equivalent of the Indonesian canonical source
`docs/RUNBOOK-INCIDENT.md`; keep the two aligned. It is used when an Autore service is
unhealthy: dashboard/API down, Jenkins stuck, Nexus failing, scanner failing, production
health failing, watchdog active, or a credential leak. The goal is not the fastest repair,
but to stop the damage, collect enough evidence, then hand risky actions to an authorized
owner.

## Roles and action boundaries

| Role | May do | Must not do |
|---|---|---|
| Dashboard operator | Read status, record symptoms, build ID, time, and evidence links; run read-only diagnostic commands on permitted hosts | Restart services, roll back, rotate credentials, edit the ledger, delete containers/volumes |
| Release admin | Role `admin`: promote and roll back production through the UI/API. Role `qa`: roll back staging through the API. Verify results | Restart host units, change server configuration, delete data, or replace a rollback with manual `docker`/restart |
| Host admin (IT/infrastructure team) | Restart units/containers and recover host services; run approved Draft procedures | Trigger a release rollback (that is a release-admin action with role `admin`/`qa`), delete volumes, ledger, backups, or Jenkins history |
| IT/infrastructure team | Handle infrastructure failures, leaked credentials, and data-recovery decisions | Delete incident evidence before the incident is closed |

Credential owner and escalation contact: **IT/infrastructure team — contact not provided**.
Do not invent phone numbers, chat channels, or staff names.

## Required before any action

Fill this table into the incident ticket. Without this data, escalation will be guessing.

| Field | Content |
|---|---|
| Detection time | Date and time in WIB |
| Reporter | Name/channel, not a credential |
| Symptom | Exact error message, failing page/endpoint |
| Application and environment | App name, `staging` or `production` |
| Build ID | Jenkins build number and console link |
| Commit and image | Commit SHA and image digest if available |
| Release | Release ID and last status in the ledger |
| Last change | Deploy, restart, configuration change, or none |
| Action | Command/action, actor, time, result |
| Done | Time and last health evidence |

General rules:

1. Record the build/commit ID and time **before** running any action.
2. One action, one record. Do not run several restarts/rollbacks at once.
3. Do not copy tokens, passwords, session cookies, `.env` contents, or secret values into
   tickets, chat, commits, or logs. Write the credential name only.
4. Stop and escalate when the cause is unclear, when an action would touch data, or after
   one restart without recovery.
5. Do not close an incident just because the dashboard looks normal; verify health, build,
   and ledger.

## Hard prohibitions

Do not delete Docker volumes, the ledger, ledger backups, or Jenkins history during an
incident. Never:

- Delete Docker volumes, especially `jenkins_home`, `nexus_data`, `sonar_data`,
  `sonar_extensions`, or `sonar_logs`.
- Delete or overwrite `release-state.json` and the contents of `<workspace>/backup/`.
- Run `docker compose down -v`, `docker volume prune`,
  `docker system prune --volumes`, or `rm -rf` on data directories.
- Disable the watchdog timer or change watchdog mode to `off` during an incident.
- Cancel a running Jenkins deploy/publish stage without approval.
- Bypass a scanner gate or change the generated `Jenkinsfile`.
- Run two deploys/rollbacks for the same app at the same time.

Volumes and the ledger are the evidence source and the only release history. Deleting them
turns a recoverable incident into permanent data loss.

## Triage symptoms to evidence, safe action, and escalation

| Symptom | Read-only evidence | Safe action | Escalation and stop criteria |
|---|---|---|---|
| Dashboard will not open or API does not answer | The following commands match the repo definitions `web/deploy/autore-web-api.service` and `autore-web-dashboard.service` (**user** systemd units; health probe/port in `web/README.md`). They do not prove the units or bind addresses on the live host: production runtime is **not verified**. Run only on an approved host/service account: `systemctl --user status autore-web-api.service autore-web-dashboard.service`<br>`curl -fsS http://127.0.0.1:9121/healthz`<br>`curl -fsS http://127.0.0.1:9121/api/status`<br>`ss -ltnH 'sport = :9120'`<br>`journalctl --user -u autore-web-api.service -n 80 --no-pager`<br>`journalctl --user -u autore-web-dashboard.service -n 80 --no-pager` | Record whether the failure appeared after a web deploy. The dashboard `Requires=autore-web-api.service`, so recover the API first. **Draft:** the host admin may restart the API once, verify `/healthz`, then restart the dashboard. Do not rebuild to fix a dead service. | Stop after one restart without recovery, if `.next` is missing/corrupt, or if `.env`/auth is suspect. Escalate to IT/infrastructure — contact not provided. If it appeared after a deploy, see the [Rollback runbook](RUNBOOK-ROLLBACK.md) and record the deploy log. |
| Jenkins build stuck or waiting for an executor | Record the build ID, console, last stage, and time. `jenkins-agent.service` is the unit name from `runner/jenkins-agent.service`; live installation status is **not verified**. For runners using the repo unit, probe read-only: `systemctl status jenkins-agent.service --no-pager` and `journalctl -u jenkins-agent.service -n 80 --no-pager`. The production controller has no verified unit/container name in this repo; `autore-jenkins`, `127.0.0.1:8080`, and volume `jenkins_home` come from `sandbox/jenkins/docker-compose.yml` and are **for the sandbox only**. | Confirm the stall is in the queue/agent, not a deploy stage that is still writing. Do not delete `jenkins_home` or cancel a running deploy/publish stage. **Draft:** restart the agent only by the host admin after the owner verifies the live unit and approves the action; do not restart the controller based on a sandbox name. | Stop if the build is in a deploy/publish stage, the controller is unhealthy, or the live unit owner is unknown. Escalate to IT/infrastructure with the build ID and last stage. |
| Nexus failing, image push failing, or digest mismatch | Record the `9. Push to Nexus & Verify Remote Digest` stage console, build ID, commit, digest, and time. `autore-nexus`, endpoint `8082`, and registry `5000` exist in `sandbox/services/docker-compose.yml` (**sandbox only; not a production endpoint**). Run the following read-only probes only after the host is confirmed as sandbox: `docker inspect --format '{{.State.Health.Status}}' autore-nexus`; `docker logs --tail 80 autore-nexus`; `curl -fsS http://127.0.0.1:8082/service/rest/v1/status`; `curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:5000/v2/`. Production Nexus service/port names are **not verified**. | Do not promote or retry the push blindly; a differing digest means the artifact is not verified. The 3-failure threshold and maximum 2 restarts per container described in `docs/RUNBOOK-WATCHDOG.md` apply to the infrastructure watchdog for sandbox services; the production Nexus watchdog is **not verified**. Do not delete the `nexus_data` volume (that is the sandbox volume name; the production volume is **not verified**). **Draft:** manual recovery actions only after the host admin verifies the target and approves one step. | Stop if the digest differs, storage/volume is suspect, or the production endpoint is unknown. Escalate to IT/infrastructure; do not promote until the digest is verified. |
| Scanner or security gate failing | Record the build ID and `FAILED_STAGE` from the console. The `Security Gate` stage uses a root-owned `/usr/local/bin/autore` (defined by the pipeline; live runner not verified). Stages `3. Trivy Source & Config Scan`, `4. Clippy & SonarQube SAST Gate`, and `5. Web Quality Gate` come from the Shared Library. `autore-sonarqube`, port `9000`, and endpoint `127.0.0.1:9000` exist only in `sandbox/services/docker-compose.yml` (**sandbox only**); probe only after confirming a sandbox host. Production SonarQube/URL/port are **not verified**. | The gate stays fail-closed. Do not bypass the gate, change the `Jenkinsfile`, or use a scanner script from the repo. **Draft:** reinstalling the trusted binary on the runner and repeating the build require runner-admin approval; do not install or replace the binary yourself. | Stop if the binary is missing/untrusted, the scanner service is unreachable, or the gate rejects real findings. Escalate to IT/infrastructure; policy exceptions must be decided by an admin and recorded. |
| Production health failing after a deploy | `health_check_url` on the active production deployment in the ledger is the probe target the watchdog uses; the live URL, status, and authentication context are **not verified**. Use the exact URL from the active deployment only if the operator has approved access. Documented state: `$AUTORE_WORKSPACE/watchdog-<app>.json`; log: `journalctl -u autore-watchdog@<app>.service -n 80 --no-pager`. `autore-watchdog@<app>.service` is a repo template; live installation is not verified. Production container names, health port, and volumes are **not verified**; do not guess `<app>-production`. | The production watchdog reads the health URL from the active deployment and, in mode `on`, requests a rollback after consecutive failures (repo unit default 3). Live status/mode/threshold are not verified; see the [Watchdog runbook](RUNBOOK-WATCHDOG.md). Do not stack new deploys or restart containers. **Draft:** a manual rollback is performed by the release admin with role `admin` through the UI/API per the [Rollback runbook](RUNBOOK-ROLLBACK.md); `202` means the job was triggered, not finished. Monitor the build and verify health/ledger; do not ask the host admin to trigger a rollback outside the API. | Stop if state/URL/target do not match, there is no healthy prior deployment, the watchdog failed, or the rollback is unhealthy. Escalate to IT/infrastructure. Do not delete containers/volumes or the ledger. |
| Watchdog active or repeating | For production: per-app state `$AUTORE_WORKSPACE/watchdog-<app>.json`, journal `journalctl -u autore-watchdog@<app>.service -n 80 --no-pager`, timer `systemctl list-timers 'autore-watchdog@<app>.timer' --no-pager`. The paths come from `docs/RUNBOOK-WATCHDOG.md`; `AUTORE_WORKSPACE` and the presence of the units/timer on the live host are **not verified**. For the infrastructure watchdog: `watchdog-infra.json` / `autore-watchdog-infra.service` and the 2-restart quota are recorded for **sandbox** services only; they are not evidence or a procedure for the production watchdog. | Do not disable the timer or change `AUTORE_WATCHDOG_MODE`. Match per-app state, logs, active deployment, and health URL. The repo production unit sets `MODE=on`, threshold 3, a one-minute timer; override configuration and live installation are **not verified**. Infrastructure watchdog: Nexus/Jenkins threshold 3, SonarQube 5, max 2 restarts per container, sandbox only per the [Watchdog runbook](RUNBOOK-WATCHDOG.md). **Draft:** no manual restart before the IT/infrastructure team verifies the target and approves one action. | Stop if rollbacks repeat, there is no healthy target, state does not match, or the watchdog itself fails. Escalate to IT/infrastructure and include the JSON state, journal, build/release IDs, and time. Do not delete volumes or the ledger. |
| Credential or secret leaked | Commit SHA, path, line, and the scanner rule that flagged it; repo visibility; discovery time. Do **not** print the secret value, `git show` the file contents, or `cat` `.env`. | Treat it as leaked even if it exists only in a local commit. Revoke/rotate the credential at its source first following the [Credential runbook](RUNBOOK-CREDENTIALS.md); rewrite history only after rotation. **Draft:** rotation steps have not been tested live. | Escalate immediately to IT/infrastructure — contact not provided. If it is a production credential, stop deploys/promotions. Do not treat deleting the commit as a fix. |

## After an action

1. Verify health from the same endpoint the pipeline uses, not just the dashboard view.
2. Record the final result: successful/failed build, active digest, release status, and time.
3. If a rollback happened, confirm the `rolled_back` event with `health` `ok` exists in the
   ledger; do not edit the ledger to "tidy up" the result.
4. If the incident involved a credential, do not close the ticket before the old credential
   is revoked and the replacement is tested.
5. Keep the watchdog state, journal, and build console as ticket attachments. Do not delete
   containers/volumes to "clean up" evidence.

## Related runbooks

- [Rollback runbook](RUNBOOK-ROLLBACK.md) — application release rollback using a digest.
- [Watchdog runbook](RUNBOOK-WATCHDOG.md) — thresholds, modes, and watchdog limits.
- [Credential runbook](RUNBOOK-CREDENTIALS.md) — credential and secret rotation.
