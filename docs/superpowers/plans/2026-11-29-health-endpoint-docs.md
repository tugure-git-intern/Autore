# Health Endpoint Documentation Implementation Plan

> **For agentic workers:** Plan only. Do not implement until bos alif reviews and approves. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make existing repo developers able to add Autore-compatible `GET /health` endpoint by copying concise, runnable examples from the documentation before connecting their repository through the dashboard.

**Architecture:** Update the existing bilingual Health checks concept page, not add a new page or CLI feature. Add minimal examples for supported stacks, aligned with Autore's actual health contract and default ports; add a short pointer from the existing-repository connect guide so developers see the requirement before connecting.

**Tech Stack:** Markdown, MkDocs Material, existing sandbox app examples for Python, Node.js, Java, and Go.

**Spec:** Conversation decision: scope is `/health` documentation only; no new command, no automatic source modification. Intended reader already has an app/repo in VS Code and needs to make it pass Autore Dashboard's deployment health check.

## Global Constraints

- Contract remains `GET /health`, HTTP 200, JSON `{"status":"ok"}`, on app's internal listening port.
- Include copyable, minimal examples for supported stacks: Python, Node.js, Java, Go.
- Keep English and Indonesian documentation aligned.
- Do not promise endpoint auto-generation or that merely connecting a repo guarantees successful deployment.
- Do not change CLI, dashboard, pipeline behavior, or health contract.

## Review Focus

- Wrong default port makes a copied example fail in container: show each stack's actual internal default port and note `--app-port` override.
- A route returning plain text or wrong status passes a superficial curl but fails gate 10: examples and verification require HTTP 200 plus exact JSON object.
- A catch-all route can shadow `/health`: show framework-idiomatic route order or standalone minimal example per stack.
- Java/Go example that is not directly usable with the documented runtime/stack misleads readers: align with existing Autore samples and port defaults.
- Developers connect repo before reading concept docs: add a direct prerequisite/link in both existing-repo how-to pages.

---

### Task 1: Add copyable per-stack health examples

**Files:**
- Modify: `docs/site/content/concepts/health.md`
- Modify: `docs/site/content/concepts/health.id.md`

**Interfaces:**
- Consumes: existing Autore health contract and sandbox examples (`sandbox/dummy-app/app.py`, `sandbox/dummy-app-node/app.js`, `sandbox/dummy-app-java/Main.java`, `sandbox/dummy-app-go/main.go`).
- Produces: matching bilingual documentation section with snippets for FastAPI/Python, Node.js, Java, and Go, plus one manual verification command and a note to use `--app-port` if app listens on a non-default port.

- [ ] **Step 1: Specify the expected docs contract in a focused check**

Extend the existing documentation build/check workflow only if a suitable test already exists; otherwise keep verification as MkDocs build and manually inspect rendered sections. Required assertions during review: all four stack labels exist in both language pages; each snippet exposes `/health` and exact JSON response; port guidance names `--app-port`.

- [ ] **Step 2: Add concise snippets matching real stack conventions**

Use minimal route-handler examples that fit common applications and the repository's sample code. Python example must make clear which framework/import is assumed. Node.js example should use built-in `node:http` so no framework dependency is implied. Java and Go snippets should show route registration/handler and JSON content type. Avoid copying whole demo applications.

- [ ] **Step 3: Explain manual verification**

Show `curl -i http://127.0.0.1:<app-port>/health` and expected response essentials: `HTTP 200`, `Content-Type: application/json`, body `{"status":"ok"}`. State that `<app-port>` is the internal app port, defaulting to Python 8000, Node.js 3000, Java 8080, Go 8080; custom `--app-port` must match app listener.

- [ ] **Step 4: Build bilingual docs and inspect generated output**

Run: `~/.venvs/mkdocs-autore/bin/mkdocs build --clean` from `docs/site`.
Expected: build succeeds; English and Indonesian health pages contain all four code examples and correct contract.

### Task 2: Surface health prerequisite in existing-repo connection flow

**Files:**
- Modify: `docs/site/content/howto/connect.md`
- Modify: `docs/site/content/howto/connect.id.md`

**Interfaces:**
- Consumes: Health checks page produced by Task 1.
- Produces: short pre-connect checklist item/link requiring users to verify `/health` before starting connection/deploy flow; clarify repo registration can proceed but deploy health gate fails until app responds correctly.

- [ ] **Step 1: Add the pre-connect health check callout in English**

Place immediately before the `connect` command: link to `../concepts/health.md`, state endpoint must already be implemented in app, and distinguish dashboard/repo registration from later deployment health gate.

- [ ] **Step 2: Add equivalent Indonesian callout**

Mirror meaning and link placement in `connect.id.md`, linking to the localized health concept page through existing MkDocs language routing conventions.

- [ ] **Step 3: Verify the full docs site**

Run: `~/.venvs/mkdocs-autore/bin/mkdocs build --clean` from `docs/site`.
Expected: build succeeds without missing-page/snippet warnings; verify rendered English/Indonesian connect pages link to their health pages and show the prerequisite before the command.
