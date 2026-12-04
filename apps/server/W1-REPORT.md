# W1 core and server report

Branch: `w1-core-server`. Working directory: `C:/Users/Mohith S/Desktop/parallax-w1`.

## Built

- Pure TypeScript core: domain types, synthetic seed, all 16 commands, stable SHA-256 receipts, derived status and section 7 metrics. No I/O, clock reads, random values or input mutation in the engine.
- Fastify API: signed 12-hour worker sessions, agent ID-token verification, admin fallback/reset, order and inventory queries, transactional commands, evidence upload/retrieval, SSE, structured command logs and static SPA hosting when the web build exists.
- MemoryRepo and FirestoreRepo share one Repo interface. Firestore reads before writes inside runTransaction. Closure writes order, inventory and replay result atomically. Replays write nothing. Reset changes a transaction-locked replay generation.
- Live integration hooks: configureCommands/executeCommand in src/commands.ts and onOrderChange in src/bus.ts. Production main configures the shared executor and bus. No Live relay files were created or changed.
- Cloud Storage evidence saves to the specified path and requests a V4 read URL expiring after 15 minutes. Local evidence uses memory and /api/evidence/:id.
- npm workspaces, strict ESM TypeScript, bounded test concurrency and a multi-stage node:22-slim Dockerfile with a non-root runtime and production dependencies only.

## Verification

56 Vitest tests pass in 3 files, with no skips:

| Suite | Tests |
| --- | ---: |
| Core rules and metrics | 29 |
| Server, MemoryRepo, auth and evidence | 23 |
| Firestore transaction contract double | 4 |

The nine Python tests are ported with their original names in comments. Both the core suite and HTTP suite run the WO-1042 correction, wrong-spare, readback, evidence, supervisor return, resubmission and receipt story. Concurrent identical closure requests return the same result, perform one write and consume one kit. Tests cover every required rejection code, stale observe/hold, held reservations, stock contention, frozen input, current-revision readbacks, false-hold accounting and SSE replay behavior.

Commands run, using npm.cmd because this PowerShell session blocks npm.ps1:

- `npm.cmd ci --ignore-scripts --no-fund --cache apps/server/.npm-cache`: passed, 214 packages installed and 217 packages audited, zero vulnerabilities. The cache stays within the writable project.
- `npm.cmd test`: passed, 56 tests. Includes strict type checking of test files and source before Vitest.
- `npm.cmd run build`: passed for core and server, the workspaces present here.
- `node apps/server/test/smoke-built.mjs`: passed against the compiled server. Verified production refusal without session configuration, loopback HTTP, a real signed session, command execution and an asset mismatch hold. Owned processes were stopped.
- `npm.cmd audit --omit=dev --cache apps/server/.npm-cache`: zero vulnerabilities.
- Source secret-pattern and em-dash scans and `git diff --check`: no findings.

Initial install failed because npm's default cache is outside the sandbox. Retrying with the project-local cache succeeded. Initial dependency selection had ten audit findings, including one high; upgrading the Google libraries and static plugin removed all findings. Initial test type checking found a mock signature error, which was corrected before the passing run.

## Contract clarifications and deviations

- Added a revision to reservation readback records. This makes the required current-revision readback gate enforceable.
- Added role and original-observation metadata to holds, and hold transition metadata to audit events. These support role-scoped resume/tag corrections and accurate false-hold metrics, including expected-asset changes.
- Added explicit rejection codes for unspecified missing prerequisites: RESERVATION_REQUIRED, REVIEW_REQUIRED and INVENTORY_INVALID.
- Asset revisions invalidate pending review as well as confirmations and evidence. Stores rechecks verification and compatibility before reserving or reaffirming a kit.
- Local sessions require an explicitly configured CREW_CODE; there is no built-in crew code. SESSION_SECRET may be ephemeral locally. Production requires both environment variables.
- Included the explicitly requested root Dockerfile although the writable-path list omitted it. Its COPY exclusions keep local caches, dependencies and secret file patterns out of copied application source; it requires Dockerfile frontend 1.19.
- No functional command or API was intentionally omitted. Cloud execution and a real web build were not verified locally, as detailed below.

## Extra fixes

- Fixed dependency advisories rather than suppressing the audit.
- Added session/reset rate limits, security headers, bounded input schemas and generic client errors.
- Isolated synchronous and asynchronous event-subscriber failures from committed commands.
- Ensured reset invalidates replay keys and concurrent stock requests cannot overreserve the last kit.
- Added regression coverage for false holds across corrections and global hold refreshes.

## Found, not fixed

- `apps/web` is absent in this worktree. The root build and Dockerfile build it when its workspace is supplied. SPA serving was checked with a temporary built-page fixture. No web, agent, benchmark or docs files were changed.
- Live relay integration is owned by another worker. The /live relay is intentionally absent from W1.
- Firestore, Google ID tokens and Cloud Storage were checked with injected test doubles. No cloud resources, credentials, paid services or Docker builds were used. Cloud deployment remains unverified.
- Semgrep CLI and the Claude Security workflow are unavailable in this session. Security verification used a manual boundary review, focused auth/upload/error tests and npm audit; no static-analysis scan is claimed.
- Get-CimInstance memory inspection was denied. Node's OS API subsequently reported 1.84 GB free; heavy commands were kept sequential and tests use one worker.
- The local commit is blocked by the sandbox. `git add` failed creating `C:/Users/Mohith S/Desktop/parallax/.git/worktrees/parallax-w1/index.lock`, outside the writable root. No commit, push or PR was created. All changes remain in this worktree.

Once the worktree Git metadata is writable, the intended local commit commands are:

```powershell
git add -- .gitignore package.json package-lock.json tsconfig.base.json Dockerfile packages/core apps/server
git commit -m "Implement deterministic work-order engine and transactional server"
```
