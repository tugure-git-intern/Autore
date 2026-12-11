# Pipeline stages

Every build runs the same gates, in the same order. One failing gate stops the
build. No gate can be skipped with a flag.

| # | Gate | What it proves |
|---|---|---|
| 1 | Checkout & Audit Metadata | commit, author, and repo match what is recorded |
| 2 | Autore Static Guard & Gitleaks | no secrets or forbidden patterns in source |
| 3 | Trivy Source & Config Scan | no `HIGH`/`CRITICAL` CVEs in dependencies and config |
| 4 | Clippy & SonarQube SAST Gate | lint clean, no SAST findings above threshold (Rust repos) |
| 4b | SonarQube SAST (application) | application code scanned: no bugs or vulnerabilities, duplication under the threshold |
| 5 | Web Quality Gate | `vitest`, `tsc`, and `build` green (when a frontend exists) |
| 5.5 | E2E Regression Gate | Playwright scenarios pass |
| 6 | Build Image & Static musl Binary | image and binary build successfully |
| 7 | Trivy Final Image Scan & SBOM | final image clean, CycloneDX SBOM produced |
| 8 | Verify Checksums | artifacts match the recorded checksums |
| 9 | Push to Nexus & Verify Remote Digest | the image really is in the registry, digest matches |
| 10 | Deploy by Verified Digest | the container runs **that digest**, not a tag |

## Why the order is what it is

Cheap, fast gates run first. Failing at gate 2 saves the time that would have gone
into building an image. Gates 9 and 10 sit at the end because both rest on evidence
earlier gates produced: the digest verified at gate 9 is the only thing gate 10 is
allowed to use.

## What "green" means

Green means **the gate actually ran and passed**, not "it did not block". If a
scanner cannot run (Docker down, registry unreachable), the gate fails — that is
intentional. `autore scan --no-docker` exists for local pre-commit and is marked
non-authoritative: never use it as CI evidence.

## Gates 4b, 5 and 5.5 only when relevant

Gate 4 is Rust-only (Clippy + the Autore SAST job); gate 4b scans the application
itself and runs whenever the repo is not a Rust one. Covered stacks: .NET, Go,
Python, Node. Java is not covered yet and says so instead of pretending to pass.

Applications without a frontend skip the web and E2E gates. The build summary counts
only the gates that actually ran: skipped gates are named (`dilewati: ...`), never
folded into a hardcoded `9/9`. Coverage is deliberately not enforced yet on gate 4b —
applications do not report coverage data, and a gate that fails for a missing
instrument is a gate people learn to ignore.
