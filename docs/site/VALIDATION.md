# Validation record — Autore operations docs

Date: 2026-12-01 (WIB)
Docs commit: `b0b3f649d41ee5f9d718fa755aabf2cf79bd143b`
Working tree also contains uncommitted corrections across the runbook pages, `reference/cli.md`/`.id.md`, `howto/daily-workflow.md`/`.id.md`, `README.md`, `troubleshooting.md`/`.id.md`, `scripts/test-check-content.py`, this validation record, and an untracked internal plan; none is included in that commit.

## Checks run

| Check | Result |
|---|---|
| `python3 docs/site/scripts/test-restore-drill.py` | PASS — 1 fixture-only restore test; `TemporaryDirectory`, no real workspace |
| `python3 docs/site/scripts/test-check-content.py` | PASS — 21 tests |
| `python3 docs/site/scripts/check-content.py docs/site` | PASS — `check-content: OK` |
| `MKDOCS_STRICT=1 bash ./deploy.sh --build` from `docs/site` | PASS — strict English/Indonesian build |
| Built-page inventory | PASS — 18/18 English and 18/18 Indonesian Markdown pages in navigation; 36 locale `index.html` pages |
| Local nav URL check | PASS — 19 English and 19 Indonesian URLs returned HTTP 200 from a temporary static server bound only to `127.0.0.1`; server stopped after check |
| Dashboard E2E inventory | PASS — `npx playwright test --list` via `npm --workspace @autore/dashboard run test:e2e -- --list`; 98 tests in 12 files discovered |
| Isolated dashboard E2E | PASS — Node `v26.12.1`; `quick-start-e2e.spec.ts`, `role-ui.spec.ts`, `settings.spec.ts`; 10/10 tests. Full checkout and dependencies lived under `/home/mectov/.hermes/cache/scratch/autore-task6-e2e/full/repo`; hermetic Playwright config used temporary workspace/audit paths and fixture auth. |
| Release board UI unit tests | PASS — 29 tests across `release-environment-board.test.tsx` and `release-environment-board.bahasa.test.tsx`, including QA approval/rejection controls, required rejection reason, admin promotion, QA rollback UI, developer restrictions, and bilingual labels. |
| `git diff --check` | PASS — no whitespace errors |

Playwright `test:e2e` npm script does not accept `--list` as intended at the root workspace; listing was run through the dashboard workspace directly. The targeted E2E suite verifies developer quick-start, role restrictions, and non-admin settings. Dashboard Playwright coverage does not exercise QA approval/rejection reason or admin promote/rollback flows; those controls were verified with the isolated component unit tests above, not a browser E2E journey.

Tanggal pemeriksaan ulang: 2026-12-01 (WIB)

| Masukan | Temuan | Tindakan |
|---|---|---|
| Review keamanan/usability independen, hanya-baca | `autore deploy` keliru disarankan untuk mengubah credential; perintah memakai credential tersimpan, bisa commit perubahan, push `main` dengan retry force-push, lalu memicu Jenkins. | Koreksi EN/ID di troubleshooting; README membedakan build lokal dari publikasi dan memakai `bash` untuk skrip non-executable; validasi checker dan strict build diulang sesudah perubahan. |


No live Autore server, production release, credential, real audit log, or real workspace was used. No deployment, restart, push, merge, or publication was performed. The production site was not checked.

## Review round 2 — safety corrections and English parity

Date: 2026-12-01 (WIB). Same uncommitted worktree; no commit, push, deploy, or publication.

| Check | Result |
|---|---|
| `python3 docs/site/scripts/test-check-content.py` | PASS — 21 tests, including new assertions for deploy side effects, QA `403` rollback scope, watchdog safety, Draft labels, and English procedure scope |
| `python3 docs/site/scripts/check-content.py docs/site` | PASS — `check-content: OK` |
| `MKDOCS_STRICT=1 bash ./deploy.sh --build` from repo root | PASS — strict English/Indonesian build |
| `grep -rn "docker stop\|sudo tee" docs/ --include=*.md` | PASS — no matches; unsafe watchdog test commands removed |
| `git diff --check` | PASS — no whitespace errors |

Changes verified in this round:

- EN/ID daily-workflow and CLI reference now warn that `autore deploy` may stage/commit project changes, push `main` with a force-push retry, and trigger Jenkins; it requires a reviewed clean diff and is not for diagnostics or credential rotation.
- Watchdog runbooks (canonical ID + EN) mark installation/testing Draft, state that dry-run only logs `akan_rollback` and is not recovery, require an isolated non-production test app with an approved recovery path, and forbid stopping production, repeated starts, or overwriting environment files.
- Promote/rollback canonical and English pages carry Draft notices and ledger safeguards: quiesce/coordinate writers, validate a copied offline fixture, and no manual-edit command.
- English promote/rollback/incident/upgrade pages are full translations of the canonical Indonesian sources, not summaries; Indonesian pages still include the canonical sources as snippets.
- README and index pages state that canonical `docs/RUNBOOK-*.md` sources are included snippets, not excluded archives.

`scripts/run_tests.sh` is a Hermes-repository entry point and does not exist in this repo; the documentation checks above are the applicable suite. No live Autore server, production release, credential, or real workspace was used.

## Review round 3 — verified-finding corrections

Date: 2026-12-01 (WIB). Two independent read-only reviews returned HOLD with findings; each was checked against the files before any edit.

| Check | Result |
|---|---|
| `python3 docs/site/scripts/test-check-content.py` | PASS — 21 tests |
| `python3 docs/site/scripts/check-content.py docs/site` | PASS — `check-content: OK` |
| `MKDOCS_STRICT=1 bash docs/site/deploy.sh --build` | PASS — strict English/Indonesian build |
| `git diff --check` | PASS |
| `grep -rn "docker stop\|sudo tee" docs/ --include=*.md` | PASS — only the VALIDATION.md record line matches |

Corrections, each verified in the file and re-tested:

- `reference/cli.md`/`.id.md`: the `autore deploy` side-effect warning (stage/commit, push `main` with force-push retry, Jenkins trigger) moved from the project-creation table into the Deploy & release section where `deploy` is documented, so it is not separated from the command it describes. The copy in `daily-workflow.md`/`.id.md` is repeated next to the `autore deploy --path <dir>` example.
- `daily-workflow.md`: QA control labels corrected from the Indonesian (`Setujui`, `Tolak`) to the English UI labels (`Approve`, `Reject`); `RUNBOOK-ACCESS.md` `Pengguna & Role` corrected to `Users & Roles`.
- `RUNBOOK-INCIDENT.md`: forbidden-action list no longer indented as a nested code block, so it renders as a list.
- `RUNBOOK-WATCHDOG.md` (EN): gained the files/environment table, variable list, Draft installation steps, and source limits already present in the Indonesian source.

Findings checked and **not** changed:

- "Watchdog runbook lacks a Draft warning and contains `docker stop`/`sudo tee`": both files carry the Draft banner at line 3 and neither command exists (grep above).
- English promote/rollback/incident/upgrade pages are full translations of the canonical Indonesian sources: same section set, comparable length (PROMOTE ~1174 vs 1122 words, ROLLBACK 814 vs 775, INCIDENT 1943 vs 1686, UPGRADE 1824 vs 1541). `test_english_promote_and_rollback_procedures_are_translated_and_draft` pins a literal list of the English headings, not a file-to-file diff.
- Dashboard showing **Rollback Production** to `qa` (`web/apps/dashboard/src/components/release-keputusan.tsx`): real product issue, but a dashboard code change, not a docs change; both EN and ID rollback pages document that the API rejects QA with `403` and that staging rollback is API-only. Left as a follow-up outside this documentation change.
- `docs/plans/` and `docs/superpowers/` named in published index pages: the pages state those archives are excluded and link nothing into them; `test_deploy_preflight_and_archive_scope_are_explicit` asserts no archive path appears there.

## Round 4 — application version gate and image retention (13 Des 2026)

Documented this round: the application version gate (Jenkins stage 1b), and the scheduled
image retention plus log rotation on the sandbox host.

| Command | Result |
|---|---|
| `python3 docs/site/scripts/test-check-content.py` | 24 tests, OK; two assertions added in `test_version_gate_and_retention_claims_are_present` |
| `python3 docs/site/scripts/check-content.py docs/site` | `check-content: OK` |
| `git diff --check` | clean |
| `AUTORE_DOCS_VPS=local bash docs/site/deploy.sh` | built `en` and `id`, deployed to `/var/www/autore-docs` |

Live markers (`curl http://100.80.3.14/...`, all six pages answer `200`):

- `/concepts/pipeline/` and `/id/concepts/pipeline/` carry "Application version gate (stage 1b)" /
  "Gerbang versi aplikasi (stage 1b)", including the `VERSI_STATUS=tiada` and `.versi-skip` outcomes.
- `/runbooks/RUNBOOK-WATCHDOG/` and `/id/runbooks/RUNBOOK-WATCHDOG/` carry
  "Image retention and log rotation" / "Retensi image dan rotasi log".
- `/concepts/release-evidence/` and `/id/concepts/release-evidence/` record the optional `versi` field.
- `/id/concepts/pipeline/` no longer contains the dangling fragment "Aplikasi tanpa".

Findings fixed this round:

- `pipeline.id.md` ended mid-sentence ("Aplikasi tanpa"): fragment removed, the paragraph is now the
  version-gate section.
- Retention is documented with its real limit: it prunes local Docker images only and never touches
  the Nexus registry.

Still unverified after this round:

- The retention timer has not fired on its own schedule yet (first automatic run Monday 03:30 WIB);
  the recorded run was started by hand.
- The GitHub Actions job that would run these script self-tests is not wired: the available token
  lacks the `workflow` scope, so pushing `.github/workflows/linux.yml` is refused. Patch kept at
  `/home/tugure/gha-script-tests.patch`.

## Still Draft / unverified

- Live restore for ledger, Jenkins/Jenkins home, Nexus, application database, Docker volumes, and host; fixture restore is not disaster-recovery evidence.
- Live backup scheduling, location, off-host copy, access controls, ACL, encryption, monitoring, and independent checksum.
- Live incident, upgrade, rollback, watchdog, credential-rotation, and restore procedures on their target hosts.
- Production release and administrator approval workflow; unit tests and hermetic UI tests do not prove live authorization or deployment behavior.

Live validation remains blocked on: named credential owner; written admin approval; a separate test application/environment; an approved backup target; and a working Tim IT/infrastructure contact. Contact is currently documented as “Tim IT/infrastruktur — kontak belum disediakan”.

## Local-only notices

Strict MkDocs build completed with existing notices about Material for MkDocs' announced end of life, absolute English/Indonesian links, and Indonesian search-language support. These did not fail the strict build. No internal source-archive path is linked from published pages; index pages state that archives are not published while canonical runbook sources are included as snippets.
