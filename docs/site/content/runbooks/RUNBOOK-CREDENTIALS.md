# Credential and secret rotation

> **Draft — not tested live; infrastructure admins must review before execution**
>
> The names below are verified against the repository source. This page contains no secret values. Never copy secret values into tickets, chat, terminal history, logs, or commits. No credentials were changed as part of writing this documentation.

## Verified name inventory

- Dashboard GitHub OAuth login: `GITHUB_ID` and `GITHUB_SECRET`; compatible aliases read by the code: `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET`.
- Auth.js session secret: `AUTH_SECRET`, with `NEXTAUTH_SECRET` as fallback.
- GitHub API token for the CLI: `AUTORE_GITHUB_TOKEN`, `GH_TOKEN`, or `GITHUB_TOKEN`. The CLI can also read `~/.config/autore/github.token` or a GitHub token from `~/.git-credentials`; the CLI requests mode `0600` for its Autore token file on Unix, but ignores permission-setting errors, so this is best-effort rather than guaranteed.
- **Jenkins CLI connection credentials** — stored in `~/.config/autore/jenkins.conf` with fields `url`, `user`, and `token`; on Unix, the CLI requests mode `0600` but ignores permission-setting errors, so protection is best-effort, not guaranteed. `autore deploy --reconfigure` reopens the configuration.
- Jenkins Shared Library secrets: credential ID `nexus-credentials` maps to `NEXUS_USER`/`NEXUS_PASS`; `sonarqube-token` maps to `SONAR_TOKEN`; `telegram-bot-token` maps to `TELEGRAM_BOT_TOKEN`. The pipeline also uses `TELEGRAM_CHAT_ID` as the notification target.

The names `JENKINS_USERNAME`, `JENKINS_TOKEN`, `NEXUS_USERNAME`, `NEXUS_PASSWORD`, and `SONARQUBE_TOKEN` are not found as names used by the repository implementation; do not treat them as valid configuration names. Use the fields or names actually listed above, then ask an infrastructure admin to confirm the mapping in the live secret store before any change.

## Rotation procedure — only after infrastructure admin approval

This runbook is a draft and has not been tested live. An infrastructure admin must identify the owner, service scope, secret store location, recovery procedure, and change window before execution. Do not run rotation as part of this documentation.

1. Identify the credential to rotate and its owner. Match the name against the repository inventory and the active secret store; never print or share its value.
2. Create the replacement credential at the authorised issuer. Limit its access to what is needed and never put its value in command-line arguments, source control, tickets, or logs.
3. Test the replacement in a non-production environment with the minimum necessary action. Make sure its path and owner match the target change.
4. Update the correct authoritative secret store — for example the Auth.js configuration, the CLI configuration file, or the Jenkins Credentials Store — after the live mapping is confirmed. Do not invent new environment variables or credential IDs.
5. Restart only the affected services, and only if required for the new configuration to be read. The infrastructure admin chooses the service procedure that matches the actual deployment; this runbook assumes no restart command.
6. Verify service health and one safe, relevant Jenkins action. Keep the release/build ID and verification time; do not put secret values or user emails in public reports.
7. Once the replacement is verified, revoke the old credential at the issuer or authoritative secret store. Record owner, time, scope, and result without recording secret values.

If any step fails, stop the sequence, recover using the procedure approved by the infrastructure admin, and record the impact. Do not revoke the old credential before the replacement is proven to work.

The Indonesian source for this runbook is `docs/RUNBOOK-CREDENTIALS.md`; this page is its English equivalent.
