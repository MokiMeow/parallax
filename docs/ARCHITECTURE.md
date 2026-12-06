# Architecture

Parallax has one idea: **Gemini proposes, deterministic code decides, people approve.** Gemini Live is the ears and
eyes of the crew. It turns speech and camera frames into *proposals* (tool calls). A pure rules engine accepts or
rejects each proposal against the work order, and only two people agreeing (or a supervisor approving) moves a job.

## System

```mermaid
flowchart LR
  subgraph Phones["Crew phones (browser)"]
    F["Field technician<br/>/field"]
    C["Checker<br/>/checker"]
    S["Stores<br/>/stores"]
  end
  B["Control room<br/>/board"]

  subgraph Run["Cloud Run: Parallax server (Fastify)"]
    R["Live relay<br/>one Gemini Live session per phone"]
    X["Command executor"]
    K["Rules engine<br/>packages/core (pure)"]
    A["/api/agent/*<br/>ID-token auth"]
  end

  GL["Gemini Live API<br/>gemini-3.8-live"]
  GV["Gemini Flash<br/>tag reading, handover, TTS"]
  FS[("Firestore<br/>orders, audit, transcripts")]
  GCS[("Cloud Storage<br/>photo evidence")]

  subgraph GE["Gemini Enterprise"]
    SUP["Supervisor asks<br/>'Why is WO-1042 on hold?'"]
    AG["Parallax supervisor<br/>ADK agent on Agent Engine"]
  end

  F & C & S <-- "16 kHz audio + 1 fps JPEG / spoken replies" --> R
  R <--> GL
  R -- "tool call" --> X
  X --> K
  X <--> FS
  X --> GCS
  R --> GV
  B <-- "SSE: every change, live" --> X
  SUP --> AG -- "read / propose" --> A --> X
```

- **One process, one instance.** The order bus, SSE streams and Live relay live in process memory, so Cloud Run runs
  with `--max-instances 1`, `--session-affinity` and a 60 minute request timeout (Live sockets are long requests).
- **State** is Firestore in the cloud (`REPO=firestore`) or an in-memory repo locally (`REPO=memory`). Every command
  runs in one transaction with its audit event and idempotency record.
- **Evidence photos** go to a private Cloud Storage bucket and are read back through 15 minute signed URLs.

## The path of one sentence

What happens when Anjali (checker) says "Tag says B-21" while Ravi (field) already said "B-12":

```mermaid
sequenceDiagram
  autonumber
  participant A as Anjali's phone
  participant R as Live relay
  participant G as Gemini Live
  participant X as Rules engine
  participant P as Ravi's phone + board

  A->>R: microphone audio (16 kHz PCM), camera frame (1 fps)
  R->>G: realtime input
  G->>R: tool call report_observation(asset_tag="B-21")
  R->>R: second ear: does the transcript contain B-21?
  R->>X: observe {asset: B-21} + order id, revision, role, idempotency key (from the session, never the model)
  X->>X: B-21 differs from Ravi's B-12 → revision +1, ASSET_MISMATCH hold
  X-->>R: ok, say: "Noted, B-21. But the field technician read B-12, so the job is on hold until you agree."
  R->>G: tool response
  G->>A: speaks it, in her language
  X-->>P: SSE push: hold appears on Ravi's phone and the board
```

## Checks that do not depend on the model

| Check | Where | What it stops |
|---|---|---|
| Rules engine | `packages/core/src/rules.ts` | Every write. Wrong role, stale revision, unknown tag, mismatched readings, wrong spare, missing evidence, closing twice. |
| Two-person rule | `rules.ts` (`confirm`, `isVerified`) | Work cannot start until field and checker both read the order's tag and both confirm the same revision. |
| Session-owned identity | `live/relay.ts` | The model never supplies order ID, revision, role or idempotency key. |
| Second ear | `live/heard.ts` | The ID in a tool call (B-12, SK-12) is compared with the live transcript of what the person said; if they said a different ID, nothing is written (`HEARD_MISMATCH`) and they are asked to say it again. |
| Correction, not confirmation | `live/relay.ts` | A "confirm" of a tag that differs from the person's own reading is recorded as a new reading, never as a confirmation. |
| Independent camera read | `vision.ts` | Before attaching a part-tag photo, a separate Gemini Flash call reads the tag; any disagreement blocks it (`CAMERA_MISMATCH`). |
| Voice stop | `live/stop.ts` | "Stop", "ruko", "roko", "nillisi", "niruthu" hold the job at once, without waiting for Gemini. Only that role can resume. |
| Idempotency | `commands.ts`, Firestore | A retried tool call returns the first result; one reservation and one closure per order. |
| Human confirmation for supervisor writes | `agent/parallax_supervisor/tools.py` | Closure, return and asset correction need a separate human "confirm" message, bound to the evidence shown. |

## Data model

A work order (`packages/core/src/types.ts`) holds the expected asset and approved spare, a **revision** that moves on
every asset change, each worker's latest **observation**, each worker's **confirmation** (the revision they confirmed),
the stores **reservation**, attached **evidence**, open **holds**, and an append-only **audit** log.

Commands: `observe`, `confirm`, `hold`, `resume`, `propose_spare`, `stores_readback`, `stores_confirm`,
`reaffirm_reservation`, `release_reservation`, `record_progress`, `attach_evidence`, `submit_for_review`,
`approve_closure`, `return_job`, `change_expected_asset`, and the audit-only `voice_check`.

Hold codes: `ASSET_MISMATCH`, `TAG_UNCLEAR`, `NO_STOCK`, `EVIDENCE_MISSING`, `PART_TAG_MISMATCH`,
`ASSET_CHANGED_AFTER_RESERVATION`, `RETURNED_BY_SUPERVISOR`, `WORKER_HOLD`. Each carries a plain reason and a next step.

The full API and behaviour contract is in [CONTRACT.md](CONTRACT.md).

## Gemini models

| Use | Model | Where |
|---|---|---|
| Voice and vision conversation, tool calls | `gemini-3.8-live` (Vertex AI, `us-central1`) | `apps/server/src/live/relay.ts` |
| Independent part-tag reading | `gemini-3.8-flash` | `apps/server/src/vision.ts` |
| Shift handover note | `gemini-3.8-flash` | `apps/server/src/handover.ts` |
| Spoken handover (English, Hindi, Kannada, Tamil) | `gemini-3.8-flash-tts` | `apps/server/src/handover.ts` |
| Supervisor agent in Gemini Enterprise | `gemini-3.8-flash` via ADK on Agent Engine | `agent/` |

## Languages

Workers speak English, Hindi, Hinglish, Kannada, Tamil or Telugu. Replies follow the language of the latest sentence
(or a fixed choice from the reply picker). Tags and part numbers are always spoken digit by digit, because "B-12" and
"B-21" are exactly the confusion Parallax exists to catch.
