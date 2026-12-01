# Manage user access and audit

The access and audit runbook is maintained in Indonesian as a single source of truth at
`docs/RUNBOOK-ACCESS.md` in the repo. It is not duplicated here, because two copies of a
runbook drift apart and the wrong one gets followed during an incident.

Read it in full: [Runbook akses pengguna dan audit](/id/runbooks/RUNBOOK-ACCESS/).

## Summary of what it covers

- verifying the correct GitHub login before granting access
- roles `dev`, `qa`, and `admin`, managed at **Pengaturan → Pengguna & Role** with **Tambah**, **Simpan**, **Hapus**, and **Muat ulang**
- the required remaining admin, the `allowed-users.json.bak-*` backup, stale-revision rejection (`409`), and read-only behavior when `AUTORE_ALLOWED_USERS` supplies the list
- revocation taking effect on the next API request without relogin; it does not delete application data or revoke all GitHub credentials
- **Audit Log** review, relevant action filters, and keeping user emails out of public reports

The exact response messages, audit file location, and incident steps live in the Indonesian
page — follow that one during an incident, not this summary.
