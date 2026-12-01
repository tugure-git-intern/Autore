# Manage user access and audit

Status: **Operational** for flows verified in code. No live-service testing was performed.

## Manage users and roles

1. Log in with the correct GitHub account. Confirm the GitHub login you are about to manage with its owner.
2. Open **Settings — Users & Roles**. The page is available to the `admin` role; the API enforces the same restriction instead of relying on hiding the menu.
3. Use **Add** to add a GitHub login and pick role `dev`, `qa`, or `admin`. Change a role through the selector on that user's row; use **Remove** to remove that user's Autore access.
4. Before saving, make sure the list preserves at least one `admin`. The system rejects a list without a remaining admin with HTTP `400` and the message `Minimal satu admin harus tersisa`.
5. Press **Save**. A successful write creates a backup file (`allowed-users.json.bak-*`) and shows its name in the notification. Keep the change record with the release/build ID and time; never put user emails in public reports.
6. If someone else changes the list concurrently, saving rejects the stale revision with HTTP `409` and message `Daftar berubah sejak dibuka`. Use **Reload**, review latest state, and re-apply only approved changes.

For an environment-supplied allowlist, the page is read-only and cannot save. The API rejects PUT with HTTP `409`; an infrastructure admin must manage the list in the API unit environment instead of editing it through the dashboard.

Roles are re-read from the allowlist on every API request. A revocation or role change takes effect from the next API request; no relogin is needed. Changing an Autore role does not delete application data and does not revoke all of the user's GitHub credentials.

## Read-only audit trail details

1. Open the **Audit Log** page and filter the relevant actions, including `settings-users` for Users & Roles changes.
2. Record the release/build ID and event time in a private operational note. Avoid copying user emails into public reports.
3. If the view shows no data, remember that the `GET /api/audit/log` API requires a session with at least the `dev` role and returns only the latest 100 rows.

The API stores audit as JSONL at `$XDG_STATE_HOME/autore/audit.log`; without `XDG_STATE_HOME`, the default location is `~/.local/state/autore/audit.log`. `AUTORE_AUDIT_LOG` overrides the location. The file is created with mode `0600`, every entry is appended as one line, and the service also sends a summary to `journalctl --user -u autore-web-api`.

An entry carries `ts`, `login`, `email`, `action`, `target`, and `exit`. Audit is best-effort: a failed write does not cancel the action, and the log is not tamper-proof. Treat the log and its emails as sensitive data; do not send their contents to public channels.

The Indonesian source for this runbook is `docs/RUNBOOK-ACCESS.md`; this page is its English equivalent.
