# Backup and restore runbook

> **Draft for live recovery.** Restore evidence covers only an isolated fixture; no live ledger or component restore has been verified. Obtain written approval from the data owner and infrastructure administrator before any live recovery action.

## Scope proven by source

`docs/RUNBOOK-BACKUP-RESTORE.md` is canonical. This English page gives the full equivalent; the Indonesian page includes that source as a snippet.

## Proven scope

`scripts/backup-ledger.py` archives every segment in `release-state/*.jsonl` into `release-state-YYYYMMDD.tar.gz` after validating each line, and still copies `release-state.json` when that legacy file exists. The script does not write to the source ledger. It also rotates `image-retention.log`; this is **not** a full backup or disaster-recovery solution.

The script does not back up `environments.json`, Jenkins/Jenkins home, Nexus, application databases, GitHub, the host, Docker volumes, or service configuration/secrets. Backups reside in the same workspace; loss of the workspace or host may therefore lose both source and copy.

## Location and retention

- Default workspace: `~/autore-workspace`; override: `AUTORE_WORKSPACE`.
- Default segments: `<workspace>/release-state/*.jsonl`; override: `AUTORE_SEGMEN_DIR`.
- Default legacy ledger: `<workspace>/release-state.json`; override: `AUTORE_LEDGER` (skipped when absent).
- Default backup: `<workspace>/backup/release-state-YYYYMMDD.tar.gz` (segments) and `release-state-YYYYMMDD.json` (legacy ledger); override: `AUTORE_BACKUP_DIR`.
- Default backup retention: 30 days (`AUTORE_BACKUP_DAYS`). The script removes older backups matching the date-based filename pattern.
- Default log: `<workspace>/image-retention.log`; override: `AUTORE_RETENTION_LOG`. Above 1 MiB, the script gzips the log, empties the active file, and prunes compressed logs older than 90 days (`AUTORE_LOG_KEEP_DAYS`).

The source describes daily backups, but the live timer/schedule and successful host execution are **unverified**. Live environment values, actual paths, access permissions, ACLs, encryption, off-host copies, and failure monitoring are also **unverified**. Do not assume defaults match active host configuration.

## Fixture drill evidence

From the repository root, run:

```bash
python3 docs/site/scripts/test-restore-drill.py
```

The drill creates a valid ledger and an `environments.json` fixture in a `TemporaryDirectory`, then runs `scripts/backup-ledger.py --apply` with `AUTORE_WORKSPACE`, `AUTORE_LEDGER`, `AUTORE_BACKUP_DIR`, and `AUTORE_RETENTION_LOG` pointed into that temporary directory. A second case covers a workspace with segments only: the `tar.gz` archive is created, extracted back into a restore target, and each segment is compared with its source. It verifies the source hash is unchanged after backup, corrupts the fixture ledger, restores the backup with `shutil.copy2` to a temporary target, then compares SHA-256 and parses the restored JSON. All tested paths remain in the temporary directory; the real workspace is not read or modified.

The drill's SHA-256 comparison proves equality between the fixture source and restored copy. The backup script does not create a checksum manifest; no trusted, verified checksum for a live copy is available.

## Live backup access and integrity are unverified

The script does not configure or verify filesystem ownership, mode bits, ACLs, encryption, or operator access. The backup is created in the configured backup directory with inherited filesystem behavior. The script does not create a checksum manifest; no independent live checksum or verified live backup integrity is available. Confirm access controls and integrity from the live host before an approved restore. The fixture drill proves neither.

## Live ledger restore — Draft; do not execute from this page

Live restore has not been tested. These are preparation gates only. Do not copy, overwrite, delete, or rename a live ledger, backup, or volume based on this runbook.

Before a live procedure can be approved, the data owner and infrastructure administrator must:

1. Confirm the host, workspace, ledger, backup directory, and applicable backup source from live configuration. Do not guess from defaults.
2. Define the incident and recovery target. Confirm the selected backup is complete, from an appropriate time, readable, and matches a trusted checksum. The script does not provide a live checksum.
3. Create and verify a safety copy of the current live ledger in a separate location before any change.
4. Approve a written plan, action owner, maintenance window, service impact, post-restore checks, and rollback plan.
5. Ensure the procedure does not delete the ledger, backups, Docker volumes, Jenkins home, or other data. If any step requires deletion, stop and obtain explicit approval and a specific plan.

Until every gate is verified, live ledger restore remains **Draft / unverified**.

## Jenkins, Nexus, application databases, and host — unverified

This runbook does not prove backup or restore for Jenkins/Jenkins home, Nexus, application databases, Docker volumes, or the host. Do not infer component recovery from the ledger fixture drill. Each component owner and infrastructure administrator must provide and test component-specific backup and restore procedures before status can move beyond **Draft**.

## If a backup is missing or invalid

Stop recovery. Do not create an empty ledger, modify or delete the ledger, delete backups, or delete volumes. Preserve available evidence; record host/path/time/error without secrets; and escalate to the data owner and infrastructure administrator to locate an approved snapshot or recovery source. Proceed only after the source, integrity, impact, and written approval are confirmed.
