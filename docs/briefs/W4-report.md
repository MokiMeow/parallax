# W4 backend report

Implemented all four sections of `W4-gemini-features.md`. Changes are local and
ready for staging. No commit, push, deployment or publication was performed.
`apps/web` is unchanged. No real Gemini or Google API was called.

## Changes

### Camera tag check

- Added an injectable `TagReader.readTag` and the GenAI implementation using
  `VISION_MODEL` (default `gemini-3.8-flash`), inline JPEG data, JSON schema,
  existing heard-ID normalization and a four-second abortable timeout.
- Part-tag capture reads and stores the same frame, even if another arrives
  during the read. A different visible SK ID blocks storage and attachment,
  records a `CAMERA_MISMATCH` audit and returns a blocked tool result.
- Generalized the internal `voice_check` command with optional `source`.
  Voice remains the default and retains `HEARD_MISMATCH`. HTTP callers cannot
  submit either form of this internal command.
- Added vision events for agrees, disagrees, unreadable and unavailable.
  Agreeing tool events include `camera: {ids}`. Failure or timeout continues
  through the normal evidence rules and reports unavailable. Each session
  permits at most 30 vision calls; later captures report unavailable.

### Handover summary

- Added `POST /api/handover/summary` with strict English/Hindi input validation,
  compact order facts, six requests per client IP per minute and a bounded
  facts-hash plus language cache that also coalesces concurrent requests.
- The shared GenAI client uses `SUMMARY_MODEL` (default `gemini-3.8-flash`) and
  a facts-only, approximately 120-word prompt. `sourceRevision` is the SHA-256
  of the supplied facts. Responses include model and generation time.
- Missing backend, errors, timeouts, oversized output or unknown identifiers
  fall back to deterministic templates. The post-check handles case, compact
  IDs, spaced IDs, Unicode hyphens and Devanagari digits. Logs contain fallback
  reasons, never model output. The model has no state-writing interface.

### Proof data

- Copied the benchmark JSON byte for byte from the specified read-only source
  into `docs/evidence/benchmark-2026-12-01.json`. SHA-256 matches both source and
  recorded evidence: `67fbbcf08f373693d0c57c4fc7a4d33343374e967b66e46248e2928d756bebb3`.
- Copied `GEMINI_LIVE_EVIDENCE.md`; only its JSON link was updated to the new
  repository filename. The benchmark was not rerun.
- Added process-local reply/action latency buffers of 200 samples, second-ear
  and camera outcome counts, interruptions and cumulative session counts.
  Action latency includes evidence work and command execution through commit;
  idempotent replays do not add an action sample. Percentiles use nearest rank.
- Added `GET /api/proof` with live aggregates, benchmark conditions, scenario
  counts excluding interruption probes, the JSON hash and the requested test
  note. It exposes no transcripts or credentials.
- Added the evidence directory to the runtime Docker image so the compiled
  server can read the benchmark there. Added relay shutdown cleanup.

### Local supervisor

- Added `AGENT_DEV_TOKEN` validation (24 characters minimum), a startup
  warning without credentials and supervisor authentication only for the
  memory repository and loopback transport peers. Forwarded headers cannot
  enable this mode. Comparisons use constant-size digests and `timingSafeEqual`.
  Google ID-token authentication remains available.
- The Python client uses `PARALLAX_DEV_TOKEN` instead of ID-token fetching only
  for loopback HTTP origins, refuses it elsewhere and validates header material.
  Redirects and environment proxies remain disabled.
- Added the operator's "Run locally" instructions to `agent/README.md`, including
  `GOOGLE_API_KEY`, `PARALLAX_URL=http://127.0.0.1:8080`, matching dev tokens and
  `adk web` from `agent/`. Did not launch ADK or configure credentials.

## Files

| Area | Files |
| --- | --- |
| Model adapters | `apps/server/src/model.ts`, `apps/server/src/vision.ts`, `apps/server/src/handover.ts` |
| Live relay and proof | `apps/server/src/live/relay.ts`, `apps/server/src/proof.ts` |
| API, auth and wiring | `apps/server/src/app.ts`, `apps/server/src/auth.ts`, `apps/server/src/config.ts`, `apps/server/src/main.ts`, `apps/server/src/validation.ts` |
| Core audit command | `packages/core/src/types.ts`, `packages/core/src/rules.ts` |
| Server tests | `apps/server/test/features.test.ts`, `apps/server/test/relay.test.ts`, `apps/server/test/smoke-built.mjs` |
| Python client and tests | `agent/parallax_supervisor/client.py`, `agent/tests/conftest.py`, `agent/tests/test_client.py` |
| Docs and packaging | `agent/README.md`, `docs/CONTRACT.md`, `docs/evidence/benchmark-2026-12-01.json`, `docs/evidence/GEMINI_LIVE_EVIDENCE.md`, `Dockerfile`, this report |

No dependency manifests or lockfiles changed.

## Verification

| Check | Result |
| --- | --- |
| `npm.cmd ci` | Passed; 255 packages installed, zero reported vulnerabilities. `npm ci` was attempted first but PowerShell blocked the `.ps1` shim. |
| `npm.cmd test` | Passed: 141 tests across seven files, including strict server/test TypeScript checking. Baseline was 90; 51 tests added. |
| `uv run --locked --project agent pytest agent/tests` | Passed: 92 tests. Fourteen added dev-token cases. Includes the scripted model through the real ADK Runner; external sockets are blocked. |
| `npm.cmd run build -w @parallax/server` | Passed. |
| `node apps/server/test/smoke-built.mjs` | Passed against the compiled server over loopback HTTP: proof hash, cached Hindi template, local agent auth, production configuration refusal, sessions, commands and evidence provenance/roundtrip. Owned server stopped afterward. |
| Ruff lint on `agent/` | Passed. |
| Ruff formatting on the three changed Python files | Passed. |
| Bandit on agent sources and deployment/registration scripts | Passed with no findings. |
| `git -c core.whitespace=cr-at-eol diff --check` | Passed. |
| Benchmark source/destination SHA-256 | Exact match. |
| `git diff --name-only -- apps/web` | Empty. |

The new relay tests use real loopback WebSockets with a fake GenAI session.
They check mismatch auditing and blocked storage, agreeing attachments,
unreadable/error fallback, a changing frame, the 30-call cap and per-session
reset, client events, heard outcomes, interruptions and commit latency.
Model-adapter tests cover malformed JSON, normalization, aborts and timeouts.
API tests cover cache invalidation/coalescing, rate limits, unknown-ID fallback,
benchmark aggregation and dev-auth trust boundaries including forwarded-IP
spoofing and equal-size secret comparisons. All model responses are mocked.

## Not run and remaining limits

- No required implementation item remains unfinished. Live Gemini/Google
  calls and interactive `adk web` were deliberately not run, as instructed.
- No Docker build or cloud deployment was run. Runtime packaging was updated
  and the local compiled server was built and exercised.
- Semgrep is not installed, so its scan could not run. Bandit and focused
  review of TypeScript authentication, model inputs, outputs and write paths
  were used for the security check. No high-severity issue was found in that
  review; this is not a Semgrep result.
- Repository-wide Ruff formatting also reports existing formatting drift in
  unchanged `agent/parallax_supervisor/tools.py`. It was left untouched;
  changed-file formatting and repository-wide lint pass.
- Python emits two existing third-party Pydantic deprecation warnings. There
  are no test failures or skipped tests.
- Live statistics and summary caches are process-local and reset on restart.
  The summary post-check validates identifiers and length; factual wording
  beyond those checks depends on the facts-only model instruction.
