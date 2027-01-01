# Roles & permissions

Who is allowed to do what in Autore, and how to produce the written evidence for
an audit. Use this page when an audit, an onboarding, or a review asks "who can
approve, who can promote, and can one person do both?".

## The three roles

Roles come from the allowlist file (`web/allowed-users.json` on the API host) and
are ordered:

| Role | May deploy to staging | May approve / reject a release | May promote to production | May change users, roles, and environments |
|---|---|---|---|---|
| `dev` | yes | no | no | no |
| `qa` | yes | yes | no | no |
| `admin` | yes | yes | yes | yes |

The order is `dev` < `qa` < `admin` and every check is "at least this role"
(`roleAtLeast`). Read it as: a role inherits everything the roles below it may
do. The allowlist is read again on **every** request, so a role change takes
effect on the next click — there is no session copy to expire.

## Which route needs which role

| Route | Minimum role |
|---|---|
| `/api/runs`, `/api/active`, `/api/releases`, `/api/status`, `/api/version`, `/api/actions/*`, `/api/cabang/:app`, `/api/kerja`, `/api/kerja/isi`, `/api/console`, `/api/sbom/:app`, `/api/audit/log`, `/api/notifikasi`, `/api/notifikasi/dibaca`, `/api/peran`, `/api/peran.docx`, `/api/releases/:id/bukti` | `dev` |
| `/api/releases/:id/approve`, `/api/releases/:id/reject`, `/api/releases/:id/rollback` (staging), `/api/antrean`, `/api/antrean/:id/dibuka` | `qa` |
| `/api/releases/:id/promote`, `/api/releases/:id/rollback` (production), `/api/actions/remove`, `/api/settings/users`, `/api/settings/environments` | `admin` |

Everything except `GET /` requires a session: no cookie means `401`, a logged-in
account that is not in the allowlist means `403`.

## Separation of duties at promotion

Because `admin` is "at least `qa`", an `admin` account *can* approve a release. It
cannot then promote that same release: `POST /api/releases/:id/promote` compares
`approved_by` with the acting login and answers `403`
(`web/apps/api/src/release-promote.ts`), and Jenkins re-verifies the signed approval
token with `autore release verify-approval` before it deploys anything
(`Jenkinsfile.promote`).

Rollback runs through its own signed token: `trigger-rollback` signs one over the release,
actor, environment, deployment target, digest, port, and health path, and
`Jenkinsfile.rollback` verifies it with `autore release verify-rollback` before deploying.
A promotion token cannot be reused for a rollback.

The roles document still marks accounts that hold both capabilities (`kuasa ganda`),
because the capability itself is real — what is enforced is that one person cannot
approve and promote the same release.

## Producing the document

1. Open the dashboard and go to **Audit**.
2. Click **Dokumen peran (cetak)** (Roles document (print)). That opens `/peran`.
3. Either **Cetak** and save as PDF from the browser, or **Unduh Word** to get a
   real `.docx` file (`GET /api/peran.docx`).

Both come from the same data, so the Word file and the printed PDF cannot say
different things. The file is built when you ask for it — nothing is stored on
the server and no audit line is written by opening this page.

## What the document contains

| Section | Content |
|---|---|
| Accounts & roles | Every allowlist account with its role, whether it may approve, whether it may promote, and whether it holds both powers |
| Decision summary | Count of `approve`, `reject`, `promote`, and `rollback` in the window |
| Decision trail | One row per release decision: time (WIB), actor, action, target app, environment, exit code — including failed decisions |
| Account & role changes | Rows from the user/role settings action (who changed whose role) |
| Notes | The dual-power finding, the window boundaries, any truncation, and the reminder that the table shows today's roles while the trail shows the actor exactly as recorded |

Window: the last **90 days** of the audit log, up to the newest **500** rows read.
Older rows are dropped, and the document says so rather than quietly showing a
partial picture. Anonymous actions appear as "not recorded" instead of being
attributed to someone.

## What this document is not

It is a statement of the current configuration and the recorded trail — not proof
that approval was meaningful. It cannot show intent, it does not cover actions
taken directly on the Jenkins UI or by hand on the host, and its trail depends on
the audit log being present (the release ledger stays the primary evidence for
release decisions; see [Release evidence](release-evidence.md)).
