# Pipeline stages

Every build runs the same gates, in the same order. One failing gate stops the
build. No gate can be skipped with a flag.

| # | Gate | What it proves |
|---|---|---|
| 1 | Checkout & Audit Metadata | commit, author, and repo match what is recorded |
| 1b | Application version gate | the app's version file is read and compared with the last successful build |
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

## Application version gate (stage 1b)

The pipeline reads the application version from the app's own single source in the
repo — `package.json`, `pom.xml`, `pyproject.toml`, `Cargo.toml`, `*.csproj`, or a plain
`VERSION` file — then compares it with the version recorded by the last **successful**
build of the same app (a failed build never records a version).

| Version state | What the build does |
|---|---|
| Rises, or is the first version ever seen | full build, release tag `v<version>` pushed alongside the build tag, deploy to staging; promotion to production still needs its own approval |
| Unchanged | build and deploy still run so the change can be tested, but no release tag is created and the promotion stays blocked |
| No version file, or a manifest without a version | reported as `VERSI_STATUS=tiada` and marked `.versi-skip`: skipped on purpose, never silently passed |

Versions travel with the release evidence, so `autore status` and the dashboard answer
"which version is in staging?" without opening the ledger.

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
