# Parallax build contract

Shared spec for every part of the prototype. If code and this file disagree, fix one of them in the same change.
Rule of the system: **Gemini proposes, deterministic code checks, people decide.** Gemini never writes state directly.

## 1. Layout

```
packages/core     pure TypeScript rules engine (no I/O). Every write goes through apply().
apps/server       Fastify on Cloud Run: REST API, SSE state stream, evidence upload, Live relay (src/live/**), agent API
apps/web          Vite + React: /field /checker /stores /board /results
agent/            Python ADK supervisor agent for Gemini Enterprise (Agent Engine)
bench/            Gemini Live vs Chirp 3 benchmark on the same clips and the same rules
```

Runtime: Node 22+ (local is 26), TypeScript strict, ESM, npm workspaces, vitest. Python 3.12 + uv for agent/ and bench/.
Google Cloud project `parallax-gemini-2026`. Cloud Run region `asia-south1`. Firestore `(default)` database, native mode.

## 2. Seed data (site "Unit 3 cooling water bay", synthetic)

Assets (identical lookalike pumps side by side):
- `B-12` Cooling water pump B-12 (the work order's asset)
- `B-21` Cooling water pump B-21 (the lookalike next to it)
- `C-31` Booster pump C-31 (second order, used to show a stock exception)

Catalogue / inventory (`fits` = assets the spare is approved for):
| sku | name | fits | onHand | reserved |
|---|---|---|---|---|
| SK-12 | Mechanical seal kit, 45 mm | B-12 | 2 | 0 |
| SK-21 | Mechanical seal kit, 50 mm | B-21 | 1 | 0 |
| SK-31 | Bearing kit 6309 | C-31 | 0 | 0 |

available = onHand - reserved.

Orders:
- `WO-1042` "Replace mechanical seal, pump B-12", expectedAsset `B-12`, approved spare `SK-12`, revision 1, nothing observed.
- `WO-1043` "Replace bearings, booster pump C-31", expectedAsset `C-31`, approved spare `SK-31` (out of stock), already verified by both workers at revision 1.
- `WO-1038` closed yesterday (history for the handover board), consumed SK-12 x1 (seed onHand already reflects it).

## 3. Domain model (packages/core)

```ts
type Role = 'field' | 'checker' | 'stores' | 'supervisor';
type Source = 'speech' | 'camera' | 'speech+camera' | 'scan';

interface Actor { role: Role; userId: string; displayName: string; sessionId?: string; via: 'live' | 'web' | 'enterprise' | 'system' }

interface Observation { asset: string; source: Source; at: string; revision: number; by: string }
interface Note { kind: 'progress' | 'exception'; text: string; at: string; by: string; revision: number }
interface Evidence { uri: string; at: string; revision: number; by: string }
interface PartTag extends Evidence { read: string; matches: boolean }

type ReservationState = 'proposed' | 'reserved' | 'held_for_review' | 'consumed' | 'released';
interface Reservation {
  sku: string; qty: 1; state: ReservationState;
  proposedBy: string; proposedAt: string; proposedRevision: number;
  readback?: { sku: string; by: string; at: string; matched: boolean };
  reservedBy?: string; reservedAt?: string; reservedRevision?: number;
}

type HoldCode =
  | 'ASSET_MISMATCH'               // observations disagree with each other or with the order
  | 'TAG_UNCLEAR'                  // spoken/seen tag is not a known asset
  | 'NO_STOCK'                     // approved spare has no available stock
  | 'EVIDENCE_MISSING'             // submit for review without photo / part tag
  | 'PART_TAG_MISMATCH'            // installed part tag differs from reserved SKU
  | 'ASSET_CHANGED_AFTER_RESERVATION'
  | 'RETURNED_BY_SUPERVISOR'
  | 'WORKER_HOLD';                 // a worker asked to keep the job open
interface Hold { code: HoldCode; message: string; nextStep: string; by: string; at: string; revision: number }

interface WorkOrder {
  id: string; title: string; site: string; task: string;
  expectedAsset: string; approvedSku: string;
  revision: number;
  observations: { field?: Observation; checker?: Observation };
  confirmations: { field?: number; checker?: number };   // revision at which each role confirmed
  reservation?: Reservation;
  notes: Note[];
  evidence: { completionPhoto?: Evidence; partTag?: PartTag };
  holds: Hold[];                                          // active holds only; history lives in audit
  review?: { state: 'pending' | 'approved' | 'returned'; by?: string; at: string; reason?: string; revision: number };
  closure?: { receiptId: string; by: string; at: string; revision: number };
  audit: AuditEvent[];
}
interface InventoryItem { sku: string; name: string; fits: string[]; onHand: number; reserved: number }

interface AuditEvent {
  seq: number; at: string; actor: Actor; command: string; args: Record<string, unknown>;
  ok: boolean; code: string; message: string;
  revisionBefore: number; revisionAfter: number;
  idempotencyKey: string;
  timing?: { speechEndMs?: number; toolCallMs?: number; latencyMs?: number };  // set by the Live relay
}
```

Derived status (function `statusOf(order)`), first match wins:
`closed` > `on_hold` (any hold) > `awaiting_review` (review pending) > `in_progress` (reservation reserved)
> `awaiting_stores` (reservation proposed) > `verified` (both confirmed at current revision) > `verifying`.

## 4. Commands

`apply(state: { order: WorkOrder; inventory: Record<string, InventoryItem> }, cmd: Command, ctx: { actor: Actor; now: string; idempotencyKey: string; expectedRevision: number }) => { order, inventory, result }`

Pure and deterministic. `result = { ok: boolean; code: string; message: string; say: string; missing?: string[] }`.
- `message`: for screens and the audit log. `say`: one short instruction Gemini should speak next (English; Gemini speaks it in the worker's language).
- Rejections return `ok: false`, leave state unchanged except the audit event, which is always appended.

Checks that apply to every command, in order:
1. `expectedRevision !== order.revision` -> reject `STALE_REVISION` (say: what changed and what to re-check). Exception: `observe` and `hold` are accepted on a stale revision (a correction must never be lost); they apply to the current revision.
2. Role not allowed for the command -> reject `NOT_AUTHORIZED`.
3. Order closed -> reject `ORDER_CLOSED` (except `approve_closure` replay, see below).

| Command | Roles | Rule |
|---|---|---|
| `observe {asset, source}` | field, checker | Unknown asset -> add hold `TAG_UNCLEAR`, ok:false, say "ask them to hold the tag steady in view or scan it". Same asset as the role's current observation -> ok no-op. Otherwise set observation, `revision++`, clear both confirmations, clear evidence. If a reservation is `reserved`, set it `held_for_review` and add `ASSET_CHANGED_AFTER_RESERVATION`. Then recompute `ASSET_MISMATCH`: present while any present observation differs from `expectedAsset` or the two observations differ; removed when both equal `expectedAsset`. `TAG_UNCLEAR` is removed by any valid observation from that role. |
| `confirm {asset}` | field, checker | Requires both observations present and equal to `expectedAsset` and `asset === expectedAsset`, else reject `ASSET_MISMATCH` (no new hold). Already confirmed at this revision -> ok no-op. Sets `confirmations[role] = revision`. |
| `hold {reason}` | field, checker, stores | Adds `WORKER_HOLD` with the reason. |
| `resume {}` | same role that held | Removes that role's `WORKER_HOLD`. |
| `propose_spare {sku}` | field, checker | Requires both confirmations at current revision, else reject `NOT_VERIFIED`. `sku` not in catalogue -> reject `UNKNOWN_SPARE`. `sku` does not fit `expectedAsset` -> reject `WRONG_SPARE` (message names the spare that fits). Same sku already proposed/reserved -> ok no-op returning it (`DUPLICATE`). A different active reservation -> reject `RESERVATION_EXISTS`. Available stock < 1 -> add hold `NO_STOCK`, ok:false. Else reservation `proposed`. |
| `stores_readback {sku}` | stores | Requires reservation `proposed`. Records readback. `sku !== reservation.sku` -> `matched:false`, reject `READBACK_MISMATCH` (say: read the exact SKU on the screen again). Match -> ok. |
| `stores_confirm {}` | stores | Requires reservation `proposed` with a matched readback at the current revision, available >= 1. Sets `reserved`, `inventory.reserved += 1`. Replay -> ok no-op. |
| `reaffirm_reservation {}` | stores | Requires reservation `held_for_review`, both confirmations at current revision. Back to `reserved`, `reservedRevision = revision`, removes `ASSET_CHANGED_AFTER_RESERVATION`. |
| `release_reservation {reason}` | stores, supervisor | Reservation -> `released`, `inventory.reserved -= 1` if it was reserved/held. |
| `record_progress {text, kind}` | field, checker | Appends a note. `kind: 'exception'` also adds `WORKER_HOLD` with the text. |
| `attach_evidence {kind, uri, read?}` | field, checker | Requires reservation `reserved`. `completion_photo` sets it. `part_tag` requires `read`; `matches = read === reservation.sku`; mismatch adds `PART_TAG_MISMATCH` (cleared by a later matching part tag). |
| `submit_for_review {}` | field, checker | Requires reservation `reserved` at the current revision, completion photo and matching part tag at the current revision, no holds other than `RETURNED_BY_SUPERVISOR` / `EVIDENCE_MISSING`. Missing items -> add/refresh `EVIDENCE_MISSING`, reject with `missing: [...]`. Else clear those two holds, review `pending`. |
| `return_job {reason}` | supervisor | Requires review `pending`. Review `returned`, add `RETURNED_BY_SUPERVISOR` with the reason. |
| `approve_closure {}` | supervisor | Requires review `pending` and every closure check (both confirmations, reservation reserved at current revision, matching part tag, photo, no holds). Missing -> reject `CLOSURE_BLOCKED` with `missing`. Else in one step: `closure` with `receiptId`, reservation `consumed`, `inventory.onHand -= 1`, `inventory.reserved -= 1`, review `approved`. Replay of the same idempotency key, or a second approval of a closed order -> ok no-op returning the same receipt. |
| `change_expected_asset {asset, reason}` | supervisor | The order itself was wrong. Sets `expectedAsset`, recomputes `approvedSku` from the catalogue, `revision++`, clears confirmations and evidence, reservation (if reserved) -> `held_for_review` + hold. |

`receiptId = "RC-" + first 10 hex of sha256(orderId + ":" + revision + ":" + approverUserId)`, stable across replays.

Idempotency: the server stores every processed `idempotencyKey` with its result. A replay returns the stored result and writes nothing.
`apply` itself must also be replay-safe for the listed no-op cases.

## 5. Server API (apps/server)

Auth: `POST /api/session {role, displayName, crewCode}` -> HMAC-signed token (role, userId, displayName, exp 12 h). Roles field, checker, stores only.
Supervisor commands come only through the agent API (Gemini Enterprise) or, if `ADMIN_KEY` is set, the admin header (fallback for the demo).
Crew code and HMAC secret come from environment (Secret Manager in Cloud Run). Never log tokens.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/orders` | summaries with derived status |
| GET | `/api/orders/:id` | full order incl. audit |
| GET | `/api/inventory` | |
| POST | `/api/orders/:id/commands` | `{command, args, expectedRevision, idempotencyKey}`; bearer token; returns `{result, order}` |
| POST | `/api/orders/:id/evidence` | JPEG body (<= 1.5 MB) -> Cloud Storage `evidence/{orderId}/{uuid}.jpg`, returns `{uri, url}` (url = short-lived signed read URL) |
| GET | `/api/stream` | SSE: `order` and `inventory` events on every committed change |
| GET | `/api/metrics` | pilot metrics from the audit log (section 7) |
| GET | `/api/agent/orders`, `/api/agent/orders/:id`, POST `/api/agent/orders/:id/commands` | Gemini Enterprise agent only: Google-signed ID token, audience = service URL, email must equal `AGENT_SA_EMAIL`. Actor role `supervisor`, via `enterprise`, userId from `X-Parallax-User` header if the agent passes one. |
| POST | `/api/admin/reset` | `ADMIN_KEY` header; restores seed data |
| WS | `/live` | Live relay (section 6) |

Persistence: `Repo` interface with `MemoryRepo` (tests, local) and `FirestoreRepo`. A command runs in one Firestore transaction:
read order + inventory docs + idempotency doc -> `apply` -> write order, changed inventory, idempotency doc. Collections: `orders`, `inventory`, `idempotency`.
Every command emits one structured log line (JSON, `severity`, `event: "command"`, orderId, command, ok, code, revisions, latencyMs) for Cloud Logging.

## 6. Live relay (apps/server/src/live, owned by Claude)

Browser <-> `/live?role=&order=&token=` <-> Gemini Live (Vertex AI, model `gemini-3.8-live`).
Browser sends 16 kHz PCM16 mono chunks and 1 fps JPEG frames; receives 24 kHz PCM, transcripts, tool events, latency.
Gemini tools (declared per role) map 1:1 to commands; the relay injects orderId, `expectedRevision` (the revision the session last saw),
`idempotencyKey = sessionId + ":" + functionCall.id`, actor and timing. When another session changes the order, the relay pushes a
short state update into every other open Live session so Gemini can tell its worker what changed.

## 7. Metrics (`/api/metrics`)

Per order and overall: time from first observation to both confirmations; holds by code; holds cleared with no change to the
expected asset (counted as false holds when both original observations already matched); wrong-spare blocks; readback mismatches;
returned jobs; tool-call latency p50/p95 (from audit `timing.latencyMs`); commands by channel (live/web/enterprise).

## W3 review clarifications

- The server command executor checks `attach_evidence` provenance for web and Live calls. A URI must belong to an upload for that order. Unknown or cross-order evidence returns `ok:false`, code `EVIDENCE_UNKNOWN`, and changes only the audit. The rejection and its idempotency result commit together. Pure core rules do not perform storage checks.
- Every stored image has an evidence index record `{orderId, uri, id, createdAt}`. Memory uses a map; `REPO=firestore` stores records in the `evidence` collection. Cloud uploads save the object before recording provenance and returning a URL. An index failure cannot authorize attachment.
- `GET /api/agent/orders/:id/evidence/:kind`, with `kind` equal to `completion_photo` or `part_tag`, requires the same agent authentication and returns `{url}`. Missing attachments or unrecognized provenance return 404. Cloud URLs expire 15 minutes after the request; memory URLs point to `/api/evidence/<id>`. Responses use `Cache-Control: no-store`.
- Agent `get_job` includes a view URL for each attached image, resolving missing URLs through these authenticated routes. Existing server-provided view URLs are preserved. ID-token audience is the normalized service origin without a trailing slash. Forwarded supervisor identity is limited to 200 characters by both agent and server.
- Session rate limiting uses the forwarded client IP behind the trusted Cloud Run proxy.
- Changing the expected asset to its current value is an audited `DUPLICATE` with no revision or operational state change. Supervisor approval of a closed order returns its original receipt even with a stale revision. Role authorization still applies.
- One `WORKER_HOLD` per role preserves successive reasons in arrival order, separated by `; `. Exception notes and explicit holds use the same merge rule. `resume` clears only that role's worker hold.
- Firestore command transactions read individual inventory documents for the approved SKU, reservation SKU and argument SKU. Asset correction also reads the target asset's approved kit from the fixed catalogue. Unknown path-like SKU arguments never become document paths. Inventory in a command execution or stream event contains those selected documents; `GET /api/inventory` remains the full inventory snapshot.
- Firestore idempotency documents contain only `{result, revision, orderId, createdAt}`. Replay returns the stored result with a freshly read current order and performs no writes or extra audit event. All transaction reads precede writes, including on retries.

## W4 backend features

- Live part-tag capture independently reads the captured JPEG through a `TagReader`
  before uploading or attaching it. The reader shares the relay's configured GenAI
  client, uses `VISION_MODEL` (default `gemini-3.8-flash`), structured JSON output,
  and a four-second timeout. Each session permits at most 30 reader calls.
- Any independently read SK ID differing from the proposed tag blocks attachment.
  The relay records `voice_check {tool, proposed, heard, source: 'camera'}` through
  the command executor, returning `CAMERA_MISMATCH`. `source` defaults to `voice`,
  preserving `HEARD_MISMATCH`. Neither check changes operational state. HTTP
  clients cannot submit this internal audit command.
- The client receives `{t:'vision', ids, status, ms}`. Status is `agrees`,
  `disagrees`, `unreadable`, or `unavailable`. Unreadable, failed, timed-out and
  capped reads allow the normal attachment checks to continue. Tool events
  include `vision`; agreeing reads also include `camera: {ids}`. A missing frame
  still returns `NO_FRAME`. The read and upload always use the same JPEG.
- `POST /api/handover/summary {lang:'en'|'hi'}` returns
  `{text, lang, model, generatedAt, sourceRevision}`. Compact facts contain all
  orders' status, verification, parts, holds and next steps, receipt and rejection
  counts. `sourceRevision` is their SHA-256. A bounded process-local cache keyed
  by facts hash and language coalesces concurrent requests. Limit: six requests
  per client IP per minute. `SUMMARY_MODEL` defaults to `gemini-3.8-flash`.
  Missing configuration, generation failure, overlong output or IDs absent from
  the facts cause a deterministic `model:'template'` response. Failed post-checks
  log a reason without model text. Model text never becomes a domain command.
- `GET /api/proof` returns `{live, benchmark, tests:{note:'run npm test'}}`.
  `live` contains reply/action `{p50,p95,n}`, heard `{agrees,disagrees,no_id}`,
  camera `{agrees,disagrees}`, interruptions and cumulative sessions. Latency
  buffers retain the last 200 samples; percentiles use the nearest rank and
  empty percentiles are `null`. Action timing runs from the last voiced audio
  chunk to a successful command commit, excluding idempotent replays. Benchmark
  conditions and scenario counts exclude interruption probes; the response
  includes the checked-in JSON's SHA-256. No transcripts or credentials appear.
- `AGENT_DEV_TOKEN` must contain at least 24 characters. With `REPO=memory`, a
  matching bearer token from a loopback transport peer maps to a supervisor via
  `enterprise`. Comparison uses equal-length digests and `timingSafeEqual`.
  Forwarded headers never establish loopback. A startup warning identifies this
  mode without logging the token. The Google ID-token path remains available.
  The Python client uses `PARALLAX_DEV_TOKEN` only for loopback HTTP origins,
  refuses it elsewhere, and retains disabled redirects and environment proxies.
