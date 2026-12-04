# W4: Gemini features (backend)

Repo: Parallax (npm workspaces: packages/core, apps/server, apps/web; Python ADK agent in agent/). Read docs/CONTRACT.md first.
Principle: Gemini proposes, deterministic code checks, people decide. Never let a model write state directly.
Do NOT call any real Gemini or Google API in tests or while working. Mock every model call. No network calls to Google at all.
Do not touch apps/web (the UI is owned by someone else). Keep TypeScript strict. Every feature gets tests. Run `npm test` and the Python tests at the end.

## 1. Camera tag read (third check) for part-tag evidence
Where: apps/server/src/live/relay.ts (handleCall, the `capture_evidence` path that uses `s.lastFrame`) plus a new module apps/server/src/vision.ts.
- Add `readTag(jpeg: Buffer, kind: 'SK' | 'asset'): Promise<{ ids: string[]; raw: string } | undefined>` behind an interface so tests can inject a fake.
  Real implementation: @google/genai `models.generateContent` with model from env `VISION_MODEL` (default `gemini-3.8-flash`), the same client the relay already builds (api key or Vertex), image as inlineData, a short prompt asking for the printed tag IDs only, `responseMimeType: 'application/json'` with a schema `{ ids: string[] }`. Normalise IDs with the existing heard.ts helpers. Timeout 4 s; on timeout or error return undefined (no block, but report `vision: 'unavailable'`).
- When a part-tag evidence call arrives: run readTag on the frame. If it reads an SK ID that differs from the model's proposed `read`, do not attach; record an audit entry (generalise the existing `voice_check` command: add an optional `source: 'voice' | 'camera'` arg, default voice; code stays HEARD_MISMATCH for voice and becomes CAMERA_MISMATCH for camera) and return a blocked tool result. If it agrees, attach as now and include `camera: { ids }` in the tool event sent to the client. Send a `vision` event to the client: `{ t: 'vision', ids, status: 'agrees'|'disagrees'|'unreadable'|'unavailable', ms }`.
- Count vision calls; cap at 30 per session (cost guard).

## 2. Gemini shift handover summary
- `POST /api/handover/summary` body `{ lang: 'en' | 'hi' }`. Builds a compact JSON of all orders (status, verified asset, part, holds with next steps, closure receipt, counts of blocks) and asks Gemini (`SUMMARY_MODEL`, default `gemini-3.8-flash`) for a short handover note (max ~120 words) in that language, using ONLY the given facts. Response `{ text, lang, model, generatedAt, sourceRevision }`.
- Cache by a hash of the facts + lang so repeated clicks make no new call. Rate limit 6/min.
- If no Gemini backend is configured, return a deterministic template summary built in code with `model: 'template'`.
- Post-check: every order id and asset/SKU id mentioned in the text must exist in the facts; if not, fall back to the template and log it.

## 3. Proof data
- Copy the benchmark evidence into the repo: `docs/evidence/benchmark-2026-12-01.json` (from `C:\Users\Mohith S\Desktop\Parallax Submission\parallax-benchmark\results\gemini-live-20261201-074501.json`, read only, copy as is) and its summary markdown.
- In-memory live stats in the relay: ring buffers (last 200) of reply latency ms, action latency ms (end of speech to committed command), counts of second-ear agrees/disagrees/no_id, camera agrees/disagrees, interruptions, sessions.
- `GET /api/proof` returns `{ live: { replyMs: {p50,p95,n}, actionMs: {p50,p95,n}, heard: {...}, camera: {...}, interruptions, sessions }, benchmark: <parsed summary: per condition correct/total, p50/p95, scenario table, sha256 of the json file>, tests: { note: 'run npm test' } }`. No secrets, no transcripts.

## 4. Local supervisor agent (Gemini Enterprise path, run locally)
Goal: run the ADK supervisor agent on this laptop (`adk web`) against the local server, before cloud deploy.
- Server: env `AGENT_DEV_TOKEN` (>= 24 chars). Only when set AND `REPO=memory`, the agent routes also accept `Authorization: Bearer <AGENT_DEV_TOKEN>` from a loopback client address, mapping to a supervisor actor `via: 'enterprise'`. Otherwise unchanged (Google ID token). Log a startup warning when dev mode is on. Tests: rejected when REPO is not memory, rejected from non-loopback, rejected with wrong token, constant-time compare.
- Agent client (agent/parallax_supervisor/client.py): if `PARALLAX_DEV_TOKEN` is set and `PARALLAX_URL` is loopback http, send it instead of fetching an ID token; refuse the dev token for any non-loopback URL. Tests.
- agent/README.md: a "Run locally" section: set GOOGLE_API_KEY (user does it), PARALLAX_URL=http://127.0.0.1:8080, PARALLAX_DEV_TOKEN, then `adk web` from agent/. Do not run adk web yourself.

## Report
Write docs/briefs/W4-report.md: what changed, files, test counts, anything not done. Do not commit (the sandbox cannot); leave changes staged-ready.
