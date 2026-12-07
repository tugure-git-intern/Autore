# Autore upgrade runbook

> **Status: Draft for every live upgrade, rollback, and backup restore.** This is a
> repo-based review/preflight sequence, not authorization for a production change. Live
> procedures, owners, schedules, host capacity, access, and recovery are not verified.
> The infrastructure team must approve the steps and the change window before execution.
> No deploy/restart was run while writing this document.

This page is the English equivalent of the Indonesian canonical source
`docs/RUNBOOK-UPGRADE.md`; keep the two aligned.

## Change principles

1. Upgrade one component at a time: CLI, web, Jenkins Shared Library, or runner.
2. Do not combine an upgrade, data migration, credential rotation, deploy, and cleanup into
   one command or one unstoppable change.
3. Every write step needs prerequisites, an owner, evidence, stop conditions, and an
   approved recovery plan.
4. Do not delete Docker volumes, the ledger, ledger backups, or Jenkins history. An upgrade
   does not require deleting this data.
5. Do not upgrade during an incident, a watchdog rollback/restart, or while a deploy/publish
   build is running.

## Preflight — required before every component

### Approval and scope

- [ ] There is a change record with the technical owner, approver, window, component,
  source/target version, affected app and environment.
- [ ] No incident, deploy, promote, rollback, or backup is running.
- [ ] The target version's changelog/release notes have been read; incompatibilities,
  migrations, config/data changes, and support limits are recorded.
- [ ] An admin verifies the live configuration. Unit names in the repo are not proof those
  units are installed on the server.
- [ ] Success criteria, observation, and stop points are approved before the change.

### Source status and versions

On the checkout prepared for the upgrade, read status before touching files:

```sh
git status --short --branch
git rev-parse HEAD
git diff --check
```

The working tree must be clean to run `scripts/deploy-web.sh`. The script only checks
`git diff --quiet --ignore-submodules`; that check is not a substitute for `git status` and
does not guarantee the index or untracked files are clean. Check both yourself before
running. The script then runs `git pull --ff-only`, builds the dashboard, swaps the `.next`
directory, and restarts the dashboard unit. Do not run it before verifying the owner,
branch, host, remote, and script version. The deploy script was not run while writing this
document.

Record in the change record before the upgrade:

- full commit SHA and branch;
- CLI version from `cli/Cargo.toml` and the host binary version (if readable without
  changing it);
- active and target image versions and digests;
- web version from the relevant package metadata/lockfile;
- Jenkins Shared Library controller revision;
- Java, Node, Docker/Compose, Playwright, and runner-agent versions;
- build artifact checksum or image digest and retrieval time.

Repo versions are **target sources**, not a guarantee of the live version. Live
versions/digests are not verified; do not assume `main` equals production.

### Ledger and data backup

`release-state.json` is the only release history. Before any change that can affect an app,
a release, or the ledger:

1. Confirm the locations of `AUTORE_WORKSPACE`, `AUTORE_LEDGER`, and `AUTORE_BACKUP_DIR` on
   the approved host. The default script uses `~/autore-workspace`; the live value is not
   verified.
2. Confirm the backup media, access, timestamp, space, and retention are known. The
   production volume snapshot/restore procedure is not verified.
3. Check the ledger is valid JSON with an `events` array; do not repair or overwrite the
   ledger while backing it up.
4. Check the backup plan with the default **dry-run** mode. A real backup uses `--apply`
   only by an admin under a verified live procedure.
5. Verify the read-only copy, size, and SHA-256, and record the evidence. Do not rely on the
   `salin ok` message alone.
6. Do not upgrade if the ledger is missing/invalid, the backup failed, or its recovery is
   not approved and verified.

`scripts/backup-ledger.py` only copies a valid ledger; the default is dry-run, `--apply`
writes, and the script prunes backups according to retention. Check the retention impact
before `--apply`. Backup restore is **Draft**: there is no verified ledger/volume restore
step for live. Do not restore, overwrite the ledger, delete backups, or delete volumes
without a written recovery plan, a second backup, data-owner approval, and an integrity
check.

### Disk and capacity

- [ ] The host admin checks free filesystem space for source, temporary builds, logs, and
  service data using read-only tools approved for the host.
- [ ] There is enough space to keep previous artifacts/versions and backups during
  observation.
- [ ] If capacity, mounts, or volume locations are unknown, record **not verified** and stop
  the change until an admin confirms.
- [ ] Do not free space by deleting Docker volumes, the ledger, backups, or Jenkins home.
  Avoid `docker system prune --volumes` and `docker compose down -v`.

### Local/CI build and test

- [ ] Checkout the recorded commit; make sure the tree is clean again before building.
- [ ] Follow the project build/test and CI pipeline. For `web/`, `web/README.md` documents
  `npm test`; Jenkins runs the web quality gate when `web/package.json` exists. Do not skip
  a security gate or a failing test.
- [ ] Record logs, commit, artifacts, checksum/digest, and the results of every gate.
- [ ] Make sure the promoted artifact is identical to the one that passed the gates; a
  digest mismatch stops the change.
- [ ] If build/test fails, do not deploy; keep the evidence and escalate.

## Component upgrade sequence

All procedures below are **Draft for live** until the host owner checks the actual
configuration and approves the change. Upgrade one component, verify, then start the next.

### Rust CLI

1. Confirm `cli/Cargo.toml`, the Cargo lockfile, target platform, live binary version, and
   the processes that invoke the CLI on the host.
2. Build and test the artifact on an approved runner/build host; record the binary SHA-256
   and commit. The build must not change the live ledger/config.
3. Compare the CLI/API contract used by web and Jenkins. Ledger format changes or CLI option
   changes require an approved compatibility/recovery plan.
4. Deploy the binary only through a host mechanism verified by an admin. On the release
   host, `autore rilis` is that mechanism: it publishes the release and installs the
   binary, the CI copy and the repo hook, and it stops at the first failing step. Version
   rollback is still not verified by this runbook (**Draft**).
5. Verify the binary version from approved metadata; if running `autore doctor`, treat its
   output as operational information and make sure the command does not print secrets. Test
   non-production flows only; do not trigger a production deploy to test the binary.

### Web (API and dashboard)

The web app consists of the Hono API and the Next.js dashboard; the repo defines the API on
`127.0.0.1:9121` and the dashboard on `0.0.0.0:9120`, and the dashboard requires the API.
This is repo configuration, not confirmation of live ports/routes.

1. Build and run all web tests and CI gates before deploying.
2. Read `scripts/deploy-web.sh` from the approved commit. The script runs without arguments
   as the tree owner (not root/jenkins), checks the working diff
   (`git diff --quiet --ignore-submodules`), builds a `.next-baru` directory, swaps `.next`,
   and restarts the dashboard unit. Check `git status` for staged/untracked files; the
   script's own check does not cover those. The script runs `git pull --ff-only`; verify the
   branch/remote first so the installed commit does not change unintentionally.
3. Use the script only if an admin confirms `AUTORE_REPO`, tree owner, unit, ports, systemd
   user rights, disk space, API/dashboard state, backout procedure, and maintenance window.
   Do not run it from the wrong workstation or checkout.
4. After the deploy is approved, check API `/healthz` and `/api/status`, dashboard `/`, logs,
   unit status, and a safe API action. Record the commit, version, checksum/digest, and time.
5. If health fails, stop other upgrades. The script attempts to return to `.next-lama`, but
   live rollback, loss of `.next-lama`, API rollout, migrations, and version backout are
   **not verified (Draft)**. Do not clean directories or restart again without host-admin
   approval.

### Jenkins Shared Library

The Shared Library uses the global step `autorePipeline()` in `vars/autorePipeline.groovy`;
the repo calls the library named `autore`. The live revision and controller configuration
are unknown.

1. Record the library revision on the controller and the commit of `vars/`, `resources/`,
   and the target configuration.
2. Run the available tests and review every changed stage/gate; check the trusted scripts
   under `/usr/local/lib/autore-ci` that the pipeline needs.
3. Review compatibility with the CLI, Jenkins plugins/controller, credential IDs, and ledger.
   Do not change or print secrets.
4. How to pin a revision, refresh the library cache, and roll back controller configuration
   is **not verified (Draft)**. The Jenkins admin must confirm the non-production procedure
   and recovery before the upgrade.
5. Test a non-production job without deploying to production. Record the build ID, library
   revision, stage, gate, commit, and digest.

### Jenkins runner

The repo setup installs Java 21, Docker/Compose v2, Node.js minimum 22, and Playwright
Chromium. `runner/install-agent-service.sh` installs `jenkins-agent.service`; the agent runs
as user `jenkins`, using Java, `agent.jar`, `/etc/jenkins-agent/agent.env`, and a secret
file. This is repo configuration only; live versions/runtime are not verified.

1. Record the Java, Node, npm, Docker/Compose, Playwright/browser, agent jar, CLI,
   `/usr/local/lib/autore-ci` scripts, and `/usr/local/bin/autore` versions on the runner.
2. Compare the target with `runner/setup-agent.sh`, `runner/install-agent-service.sh`,
   `.nvmrc`, and the Jenkins gate. Check Node/Playwright compatibility together.
3. Plan the runner drain/offline. **Draft:** drain, live installation order, downtime, and
   recovery are not verified; the Jenkins/host admin must approve the change procedure.
4. Test one runner and a non-production build: checkout, trusted scanner, web test, publish
   to an approved sandbox, and agent connectivity.
5. Do not delete `/home/jenkins/agent`, Jenkins volumes, or caches/artifacts in use. Do not
   reinstall the agent or rotate secrets without a separately approved change.

## Observation, stop, recovery

- Observe one component after one change. The live observation duration/threshold is **not
  verified**; set it with the owner before execution.
- Stop if health drops, a gate fails, a digest mismatches, the ledger changes outside
  expected events, the watchdog activates, disk is critical, or evidence of the target
  version is missing.
- Do not start the next component until the owner reviews the evidence and allows it.
- Rollback of binary, image, web/API, Shared Library, runner, and backup restore are
  **Draft/not verified for live**. Choose a plan that fits the component with separate
  approval; do not use bulk commands to stop/delete services or data.
- No one-line rollback command is provided in this runbook. Do not overwrite the ledger as a
  substitute for an application rollback. For a rollback through the release mechanism, read
  the [Rollback runbook](RUNBOOK-ROLLBACK.md) and follow its role/approval rules.

## Change closure evidence

The change is closed after the owner keeps the initial/final status, commit SHA, source/target
versions, checksum/digest, build ID, gate results, time/actor/approver, backup and integrity
evidence, health/component test results, backout decision, and risks/follow-ups.

## Repository sources

- `scripts/deploy-web.sh` — dashboard deploy limits and steps.
- `scripts/backup-ledger.py` — dry-run, ledger backup, retention, and `--apply`.
- `web/README.md` and `web/deploy/*.service` — web layout, probes, units, and repo ports.
- `runner/setup-agent.sh`, `runner/install-agent-service.sh`, `runner/jenkins-agent.service` —
  runner dependencies and agent.
- `vars/autorePipeline.groovy` — Jenkins Shared Library gate order.
- `docs/RUNBOOK-ROLLBACK.md`, `docs/RUNBOOK-WATCHDOG.md`, `docs/RUNBOOK-CREDENTIALS.md` —
  release rollback, watchdog, and secrets.
