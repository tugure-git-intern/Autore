# Rollback a release

The rollback runbook is maintained in Indonesian as a single source of truth at
`docs/RUNBOOK-ROLLBACK.md` in the repo. It is not duplicated here, because two
copies of a runbook drift apart and the wrong one gets followed during an incident.

Read it in full: [Runbook Rollback Release](/id/runbooks/RUNBOOK-ROLLBACK/).

## Summary of what it covers

- who is allowed to roll back (staging: `qa` or `admin`; production: `admin`)
- two routes: dashboard UI, and API for staging or production
- what runs behind the scenes (target deployment, digest, ledger entry)
- verification steps after rollback
- what to do when rollback itself fails
- explicit prohibitions
