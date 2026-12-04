# Worker W1: rules engine + server API

You are building part of Parallax, a hackathon prototype (Build with Google Gemini, PS02). Deadline is tight and quality is judged.
Repo: `C:\Users\Mohith S\Desktop\parallax` (git, branch main). Read `docs/CONTRACT.md` fully first; it is the spec. Read
`docs/PROMISES.md` to see which judge-facing promises your code keeps. The original Python rules you are porting and extending are
`C:\Users\Mohith S\Desktop\Parallax Submission\parallax-benchmark\workflow.py` and `test_workflow.py` (read only, do not edit that folder).

## Goal
1. `packages/core`: the pure TypeScript rules engine from CONTRACT sections 2 to 4 and 7 (seed data, types, `apply`, `statusOf`,
   `metrics`). No I/O, no Date.now() inside (time comes from ctx), deterministic.
2. `apps/server`: Fastify server from CONTRACT section 5, except `src/live/**` (another agent owns the Live relay; leave a clearly
   marked hook: export a function `executeCommand(orderId, command, args, ctx)` from `src/commands.ts` that the relay will call, and an
   in-process event bus `src/bus.ts` with `onOrderChange(cb)` that the relay will subscribe to).
3. npm workspaces at the repo root (`package.json` with workspaces `packages/*`, `apps/*`), root `tsconfig.base.json`, scripts:
   `npm test` (all vitest), `npm run build`, `npm run dev -w apps/server`.

## Writable paths
`package.json`, `package-lock.json`, `tsconfig.base.json`, `.gitignore`, `packages/core/**`, `apps/server/**` except `apps/server/src/live/**`.
Do not touch `apps/web`, `agent`, `bench`, `docs` (you may append a "Found, not fixed" note to your final report instead).

## Acceptance criteria (all must hold)
- Every rule row in CONTRACT section 4 has at least one named vitest test, including every rejection code
  (STALE_REVISION, NOT_AUTHORIZED, ORDER_CLOSED, ASSET_MISMATCH, TAG_UNCLEAR, NOT_VERIFIED, UNKNOWN_SPARE, WRONG_SPARE, DUPLICATE,
  RESERVATION_EXISTS, NO_STOCK, READBACK_MISMATCH, EVIDENCE_MISSING, CLOSURE_BLOCKED) and the stale-revision exception for observe/hold.
- The 9 Python tests are ported with the same intent (names in a comment). The full WO-1042 story passes end to end as one test:
  checker observes B-21 -> hold -> checker corrects to B-12 (stale-revision correction still applied) -> both confirm -> propose SK-21 is
  WRONG_SPARE -> propose SK-12 -> stores reads back "SK-21" (mismatch) then "SK-12" -> stores_confirm -> part tag SK-12 + photo ->
  submit -> supervisor return_job -> resubmit -> approve_closure -> receipt; replaying approve_closure returns the same receipt and
  inventory onHand drops by exactly 1.
- Asset change after reservation puts the reservation in held_for_review and blocks closure until reaffirmed (test).
- WO-1043 propose_spare hits NO_STOCK (test).
- Server: `MemoryRepo` and `FirestoreRepo` behind one `Repo` interface. Commands run in a single transaction (Firestore
  `runTransaction`) that reads order + inventory + idempotency doc and writes all three. Idempotency: replaying a key returns the stored
  result and writes nothing (test with MemoryRepo, including two concurrent identical requests -> one effect).
- Server tests (vitest + fastify.inject, MemoryRepo): session token issue/verify, role enforcement (stores cannot confirm asset,
  web roles cannot approve closure), supervisor via agent route with a stubbed ID-token verifier, SSE emits an event after a command,
  evidence upload rejects > 1.5 MB and non-JPEG, admin reset requires ADMIN_KEY, metrics returns the section 7 fields.
- Agent route auth uses `google-auth-library` `OAuth2Client.verifyIdToken` with audience from env `SERVICE_URL` and checks
  `email === AGENT_SA_EMAIL` and `email_verified`. Verifier is injectable for tests.
- Evidence goes to Cloud Storage bucket env `EVIDENCE_BUCKET` via `@google-cloud/storage`; returns a 15-minute V4 signed read URL.
  When `EVIDENCE_BUCKET` is unset (local dev), store in memory and serve from `/api/evidence/:id`.
- Config only from env: `PORT`, `REPO=memory|firestore`, `GOOGLE_CLOUD_PROJECT`, `EVIDENCE_BUCKET`, `SESSION_SECRET`, `CREW_CODE`,
  `ADMIN_KEY`, `SERVICE_URL`, `AGENT_SA_EMAIL`. Server refuses to start in production (`NODE_ENV=production`) if SESSION_SECRET or
  CREW_CODE is missing. Serve the built web app from `apps/web/dist` if it exists (static, SPA fallback), so one Cloud Run service hosts all.
- A `Dockerfile` at the repo root building server + web (multi-stage, node:22-slim, non-root user, `npm ci`, only prod deps in the
  final image). Do not build or push it; just make `npm run build` work locally.
- `npm test` and `npm run build` pass. Report exact test counts.

## Must never happen
- Gemini/model input deciding the revision, role or idempotency key. These come from ctx only.
- Any write path that skips `apply` or skips the transaction. Partial writes (order written, inventory not) on any path.
- Secrets, tokens or crew codes in logs, errors or test snapshots. Stack traces returned to clients.
- `Date.now()`/random inside core. Floating promises. `any` in exported types.
- Mutating the input state object in `apply` (return new objects; add a test that deep-freezes input).
- Inventory going negative, or reserved > onHand.

## Finish
Commit on a branch `w1-core-server` (author is the repo's configured user; no AI attribution or co-author lines in commits).
Final report: what was built, test counts, commands run and their output summary, deviations from CONTRACT (with reason),
"Extra fixes" and "Found, not fixed".
