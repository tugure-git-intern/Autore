# Credential and secret rotation

> **Draft — not tested live; infrastructure admins must review before execution**

The credential rotation runbook is maintained in Indonesian as a single source of truth at
`docs/RUNBOOK-CREDENTIALS.md` in the repo. It is not duplicated here, because two copies of a
runbook drift apart and the wrong one gets followed during an incident.

Read it in full: [Runbook credential dan secret](/id/runbooks/RUNBOOK-CREDENTIALS/).

## Summary of what it covers

- the credential and environment names actually used by the repository, with no secret values
- the normal rotation order: identify credential and owner, create a replacement, test it in non-production, update the authoritative secret store, restart only affected services, verify health plus a safe Jenkins action, then revoke the old credential
- recording the release/build ID and verification time, never secret values or user emails

No secret values belong in this page, tickets, chat, shell history, logs, or commits. No
credentials were changed while writing this documentation. Treat the procedure as Draft until an
infrastructure admin confirms the live secret store mapping and completes a reviewed test.
