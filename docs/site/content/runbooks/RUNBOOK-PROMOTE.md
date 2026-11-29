# Promote to production

The promote runbook is maintained in Indonesian as a single source of truth at
`docs/RUNBOOK-PROMOTE.md` in the repo. It is not duplicated here, because two
copies of a runbook drift apart and the wrong one gets followed during an incident.

Read it in full: [Runbook Promosi Production](/id/runbooks/RUNBOOK-PROMOTE/).

## Summary of what it covers

- who is allowed to promote (role `admin` on production)
- three routes: dashboard UI, API, and direct Jenkins job for emergencies
- what runs behind the scenes (digest verification, ledger entry)
- verification steps after promotion
- what to do when promotion fails
- explicit prohibitions

The commands and decision points live in the Indonesian page — follow that one
during an incident, not this summary.
