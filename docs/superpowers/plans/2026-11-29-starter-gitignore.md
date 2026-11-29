# Starter `.gitignore` per Stack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make newly created sample applications ignore common generated local artifacts so running tests/builds does not dirty `git status`.

**Architecture:** Keep `.dockerignore` unchanged: it controls Docker build context, not Git status. Add stack-specific `.gitignore` templates alongside existing sample files in `cli/src/templates.rs`; write them only for `--kode contoh`/dashboard quick-start, and never overwrite an existing `.gitignore`. Do not change `connect`, which works on existing team-owned repositories.

**Tech Stack:** Rust CLI template generator, existing sandbox examples, Rust unit tests, dashboard quick-start flow.

**Spec:** Conversation decision: add a stack-appropriate `.gitignore` to new sample projects only; preserve existing files; leave `.dockerignore` untouched; do not mutate existing connected repositories.

## Global Constraints

- Never overwrite a user-owned `.gitignore`.
- Do not create or modify `.gitignore` in `connect`.
- Keep `.dockerignore` behavior and contents unchanged.
- Ignore only conventional generated artifacts for each supported stack; do not ignore source, tests, lockfiles, or configuration by default.
- Dashboard create flow and CLI `quick-start --kode contoh` must use the same sample-generation behavior.

## Review Focus

- Existing `.gitignore` in a generated project remains byte-for-byte unchanged; test this in Task 1.
- Re-running sample generation remains idempotent; test this in Task 1.
- Every stack gets its expected ignore rules; assert Python cache/venv, Node dependencies/logs, Java class/build output, and Go binary/test output in Task 1.
- `--kode kosong` should not gain sample-specific behavior; verify generation call path in Task 2.
- Existing `connect` repositories must not receive a new file; verify `connect` path does not call sample generation in Task 2.

---

### Task 1: Generate per-stack `.gitignore` with sample code

**Files:**
- Modify: `cli/src/templates.rs` (`berkas_contoh`, `tulis_kode_contoh`, tests)
- Test: inline `#[cfg(test)]` module in `cli/src/templates.rs`

**Interfaces:**
- Keep `tulis_kode_contoh(dir: &Path, stack: TechStack) -> std::io::Result<Vec<&'static str>>` signature.
- Add one static `.gitignore` template per `TechStack`; include it in `berkas_contoh` so `tulis_kode_contoh` creates it only when the path is absent, without following dangling symlinks.

- [x] **Step 1: Add regression tests first** — test each stack's `tulis_kode_contoh` result includes `.gitignore` and expected rules: Python `__pycache__/`, `*.py[cod]`, `.venv/`; Node `node_modules/` and npm log files; Java `*.class`, `target/`, and `build/`; Go generated executable `autore` and `*.test`. Also test a pre-existing `.gitignore` stays unchanged and a second call creates no files.
- [x] **Step 2: Run focused Rust tests and confirm red**

Run: `cd cli && cargo test --locked templates::tests`
Expected: new ignore-file assertions fail before implementation.

- [x] **Step 3: Implement smallest template change** — add stack-specific static strings and include `.gitignore` in each stack's sample file list. Keep `tulis_kode_contoh` as sole writer so existing files remain untouched.
- [x] **Step 4: Run focused Rust tests**

Run: `cd cli && cargo test --locked templates::tests`
Expected: all template tests pass, including no-overwrite and idempotence.

### Task 2: Verify integration and review scope

**Files:**
- Inspect only: `cli/src/main.rs` quick-start/connect paths and dashboard quick-start call path.
- Modify docs only if they explicitly enumerate generated starter files; do not modify dashboard API/UI or `connect` without a failing behavior test.

- [x] **Step 1: Verify path boundaries** — dashboard quick-start defaults to sample code and calls `tulis_kode_contoh`; `--kode kosong` does not; `connect` does not call sample generation.
- [x] **Step 2: Run project checks**

Run: `cd cli && cargo test --locked && cargo clippy --all-targets -- -D warnings`; `cd web && npx vitest run apps/api/src/quick-start.test.ts apps/api/src/connect.test.ts`
Expected: checks pass; report clearly if a required runtime/tool is unavailable.
- [x] **Step 3: Review diff** — verify `.gitignore` appears only in sample starter output, existing `.gitignore` remains untouched, `.dockerignore` is unchanged, and no existing team repo is modified. Do not commit/push unless asked.
