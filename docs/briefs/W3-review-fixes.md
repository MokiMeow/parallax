# Worker W3: fix review findings (server, core, agent)

Repo worktree: your working directory (a git worktree of Parallax). Read `docs/CONTRACT.md` first. An independent review found the
defects below. Fix each with a named regression test that fails before the fix. Keep all existing tests green.

## Writable paths
`packages/core/**`, `apps/server/src/*.ts` and `apps/server/test/**` (NOT `apps/server/src/live/**`, which another agent owns,
except you may read it), `agent/**`. Do not touch `apps/web`, `docs` (except appending to `docs/CONTRACT.md` where behaviour changes).

## Fixes
1. **Evidence provenance (most important).** `attach_evidence` currently accepts any `uri`, so a closure can pass with no real photo.
   EvidenceStore must record every stored object (orderId, uri, id, createdAt). Before running `attach_evidence` (web route AND the
   exported `executeCommand` used by the Live relay), the server checks that `uri` was stored by this server for this order; otherwise
   reject with result code `EVIDENCE_UNKNOWN` (ok:false, audit event appended, no state change). Do this in the server layer (the
   command executor), not in pure core. Memory store keeps a map; Cloud store keeps the record in Firestore collection `evidence`
   when REPO=firestore (inject a small `EvidenceIndex` interface with memory and Firestore implementations).
2. `Fastify({ trustProxy: true })` so rate limits key on the client IP behind Cloud Run. Test that two different X-Forwarded-For IPs
   have separate limits.
3. `agent/parallax_supervisor/client.py`: ID-token audience must be the normalised base URL (no trailing slash). Test.
4. `change_expected_asset` to the asset that is already expected: ok no-op with code `DUPLICATE`, no revision bump. Test.
5. `approve_closure` on an already closed order returns the same receipt even with a stale `expectedRevision`. Test.
6. Worker holds: a second `WORKER_HOLD` from the same role (hold reason, or exception note) must not erase the first reason. Keep one
   hold per role but merge reasons ("A; B"), and `resume` clears it. Test both orders of exception + hold.
7. Firestore repo: read only the inventory SKUs the command can touch (the order's approvedSku, reservation sku, and args.sku) instead
   of the whole collection; idempotency docs store only `{result, revision, orderId, createdAt}` and a replay re-reads the current
   order to return it. Tests with the existing Firestore test double.
8. Agent evidence viewing: add `GET /api/agent/orders/:id/evidence/:kind` (kind completion_photo|part_tag) returning `{url}` with a
   15-minute signed URL (Cloud) or `/api/evidence/<id>` (memory), same agent auth. Update the agent's `get_job` to include those URLs
   so the supervisor sees the photo before approving. Tests on both sides.
9. Server must accept `X-Parallax-User` up to 200 chars and the agent must truncate to 200 before sending. Test.

## Must never happen
Weakening any existing check; secrets in logs; model-controlled revision/role/idempotency; partial Firestore writes; skipping the
audit event on a rejection.

## Finish
Run `npm test` at the repo root and `uv run --frozen pytest -q` in `agent/`; report exact counts. Do not commit if git refuses;
list the changed files and the exact commit command in your final report. No AI attribution lines anywhere.
