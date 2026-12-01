# Release evidence

Where each piece of release proof lives and how to read it. Use this page when a
review, an incident, or an audit asks "show me the evidence" — collect it from
the sources below instead of relying on memory or screenshots of chats.

## Evidence map

| Evidence | Primary source | Also visible in |
|---|---|---|
| Gate results (the 10 pipeline gates) | Jenkins build console for the app job | Dashboard release card status |
| Release ID `<app>:<commit>:<build>` | Release ledger `release-state.json` | Dashboard release card |
| Image digest (`sha256:…`) | Release ledger event `digest` field | Dashboard release card, Nexus registry |
| Approval (`approved`) with approver login | Release ledger `approved` event (`actor`, `ts`) | Dashboard release card ("disetujui …") |
| Rejection (`rejected`) with reason | Release ledger `rejected` event (`error` = reason) | Dashboard release card ("Alasan penolakan") |
| Deployment result per environment | Release ledger `deploy_result` event (`outcome`, `health`, `deployment_id`) | Dashboard environment board |
| Rollback | Release ledger `rollback` event (`outcome`, `health`) | Jenkins `<app>-rollback` console |
| Dashboard and API actions | Dashboard **Audit Log** page | API audit records |
| Build failures | Release ledger `build_failed` event | Jenkins console |

## The release ledger

`release-state.json` lives in the Autore workspace
(`~/autore-workspace/release-state.json` by default). It is an **append-only
event history** in a single JSON document (`version: 1`, `events: [...]`):

- new facts are appended as events; the CLI and API never rewrite history in
  place, and a repeated event ID is written only once (idempotent);
- writes are atomic (temporary file + rename) so readers never see a
  half-written ledger;
- history is **capped at 500 events** — the oldest events are dropped, so the
  ledger is not a long-term archive. Copy the release/build IDs, digests, and
  timestamps you need into your review or incident record while they exist.

A release ID is `<app>:<commit>:<build>`. That triple ties the ledger events,
the Jenkins build, and the dashboard card together; always quote it when asking
for help or filing a finding.

## What the ledger is not

The ledger is an operational record, **not tamper-proof storage**. A host admin
(or anyone with write access to the workspace) can edit or delete the file, and
local journals can be changed the same way. Do not claim append-only means
unmodifiable:

- never edit the ledger without a backup — a single malformed event makes the
  release API fail to read the whole history;
- treat the ledger as one source among several: cross-check against Jenkins
  console logs, the registry digest, and the Audit Log before concluding that
  something did or did not happen;
- for anything that must survive host loss or disputes, keep the extracted
  evidence (IDs, digests, timestamps, console output) in the team's incident or
  review records.

## Reading it during a review

A typical evidence check for one release, in order:

1. Open the release card in the dashboard: note the release ID, creator,
   approver, and digest.
2. In Jenkins, open the matching build and confirm each required gate ran and
   passed — a green card alone is not proof a scanner executed.
3. Confirm the digest on the card equals the active staging deployment's image
   (gate 9/10 evidence), not a tag.
4. For approvals and rejections, read the `approved`/`rejected` events: the
   `actor` is the decider, `ts` the decision time, and a rejection's `error`
   field holds the required reason.
5. For production changes, use the `deploy_result` event for environment
   `production` and the promote job console; for rollbacks, the `rollback`
   event and `<app>-rollback` console.

Procedures for acting on a release (approve → promote, or rollback) are in the
[Promote runbook](../runbooks/RUNBOOK-PROMOTE.md) and
[Rollback runbook](../runbooks/RUNBOOK-ROLLBACK.md). The daily path that leads
to this evidence is in [Daily workflow](../howto/daily-workflow.md).
