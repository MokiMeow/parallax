# W3 review fixes

Completed on branch `w3-review-fixes`. All nine requested findings have named passing regression coverage. No changes to `apps/web` or `apps/server/src/live`. The contract was updated by appending clarifications only. No dependency changes, cloud calls, pushes or external posts.

| Finding | Change and regression evidence |
|---|---|
| 1. Evidence provenance | Evidence stores record `{orderId, uri, id, createdAt}` through an injectable memory or Firestore index. Web and exported Live execution reject arbitrary and cross-order evidence with `EVIDENCE_UNKNOWN`. Rejections append audit and idempotency records atomically. Tests cover valid uploads, absent store, replay, transaction retry, write failure rollback and metadata surviving Cloud store re-creation. |
| 2. Forwarded client IP | Fastify trusts the Cloud Run proxy. `W3: forwarded client IPs have independent session rate limits` exhausts one IP and verifies another still succeeds. |
| 3. ID-token audience | Python uses its normalized base URL as the audience. `test_token_audience_is_normalized_service_url_without_trailing_slash` covers the trailing slash case. |
| 4. Same expected asset | Returns audited `DUPLICATE` without changing revision, confirmations, reservation, evidence or stock. Covered by `same expected asset is a DUPLICATE preserving revision and all operational state`. |
| 5. Closed approval | A supervisor receives the original receipt with a stale revision. No extra stock is consumed. Worker authorization remains enforced. Covered by `closed approval returns the same receipt with a stale revision and never consumes twice`. |
| 6. Worker hold reasons | Successive reasons merge in arrival order with `; ` while retaining one hold per role. Both exception-first and hold-first tests verify both reasons survive and resume clears only the holder. |
| 7. Firestore efficiency | Transactions read individual approved, reserved and argument SKU documents. Asset correction additionally reads the target kit from the fixed catalogue. Idempotency records contain only `{result, revision, orderId, createdAt}`; replay re-reads the current order without writing. Tests verify selected paths, compact records, current replay state and atomic closure retry. |
| 8. Agent evidence viewing | Authenticated evidence-kind route resolves registered attachments to a 15-minute Cloud signed URL or memory image route. Tests cover both kinds, missing and invalid evidence, missing authentication, URL expiry parameters and refusal to sign foreign URIs. Agent `get_job` resolves absent view URLs and preserves existing server-provided links. |
| 9. User header length | Server already accepted 200 characters. New boundary coverage verifies 200 succeeds and 201 fails. Agent truncates before both GET and POST; `test_forwarded_user_is_truncated_to_200_characters_for_get_and_post` covers this. |

Initial regression run before production fixes: TypeScript 12 failed and 73 passed; targeted Python 3 failed and 66 passed. These failures reproduced the reported defects. Finding 9's server boundary already passed before changes; the agent truncation test failed before its fix.

Verification ran sequentially:

| Command | Result |
|---|---|
| `npm.cmd ci` | 223 packages installed; audit reported zero vulnerabilities. |
| `npm.cmd test` from repo root | 89 passed across 5 test files; core build and server test TypeScript checks passed. |
| `uv run --frozen pytest -q` in `agent/` | 78 passed, 2 upstream Pydantic deprecation warnings. |
| `uv run --frozen ruff check parallax_supervisor tests` | Passed. |
| `.venv/Scripts/python.exe -m bandit -r parallax_supervisor` | 734 lines scanned, zero findings, zero skipped files or disabled checks. |
| `npm.cmd run build -w apps/server` | Passed. |
| `node apps/server/test/smoke-built.mjs` | Passed against real loopback HTTP: production configuration refusal, session, observation, hold, evidence rejection, audited replay and exact JPEG roundtrip. Owned server closed. |
| `git -c core.whitespace=cr-at-eol diff --check` | Passed, retaining existing Windows line endings. |

PowerShell execution policy requires `npm.cmd` instead of `npm`. UV's default cache was outside the sandbox; commands used `UV_CACHE_DIR=<repo>/agent/.uv-cache`. Bandit's entry-point cache also needed a process-local `LOCALAPPDATA=<repo>/agent/.uv-cache`. Initial scanner processes were stopped; the successful scan used the workspace cache. Semgrep was not installed, so no Semgrep scan was run. Security checks included Bandit, diff secret-pattern checks and manual review of provenance, authentication and transaction boundaries.

Cloud Storage and Firestore behavior was checked with injected test doubles. No live Cloud deployment or emulator was exercised. Firestore inventory in command execution and stream events now contains selected documents; `GET /api/inventory` still returns the full snapshot. The appended contract describes this behavior. Free memory was checked; builds and suites ran one at a time, with no new agent workers or watchers.

Changed files:

```text
agent/W3-REPORT.md
agent/parallax_supervisor/client.py
agent/parallax_supervisor/tools.py
agent/tests/conftest.py
agent/tests/test_client.py
agent/tests/test_tools.py
apps/server/src/app.ts
apps/server/src/commands.ts
apps/server/src/evidence.ts
apps/server/src/main.ts
apps/server/src/repo.ts
apps/server/test/firestore.test.ts
apps/server/test/review.test.ts
apps/server/test/smoke-built.mjs
docs/CONTRACT.md
packages/core/src/rules.ts
packages/core/test/rules.test.ts
```

No commit was created. `git add` refused with `fatal: Unable to create 'C:/Users/Mohith S/Desktop/parallax/.git/worktrees/parallax-w3/index.lock': Permission denied`. No permissions or Git settings were changed, and no commit was attempted after that refusal. The exact local commit command, after staging the files above in a writable Git session, is:

```powershell
git commit -m "Fix W3 review findings across core server and agent"
```
