# Promises to judges, and where each one is kept

Every claim in the V8 deck and the Hack2Skill form answers, mapped to the part of the prototype that keeps it.
Status: TODO, BUILT (code exists), VERIFIED (seen working in the deployed app, with evidence linked).

| # | Promise (source) | Kept by | Status |
|---|---|---|---|
| P1 | Separate microphone and camera sessions for the field worker and the checker (form: stack) | `apps/web` /field and /checker, one Gemini Live session each via the Cloud Run relay | TODO |
| P2 | Gemini Live listens to Hindi-English speech and looks at sampled camera frames (form: idea) | relay forwards 16 kHz PCM + 1 fps JPEG frames; system prompt for code-switching | TODO |
| P3 | Mismatch pauses the order; Gemini asks for the exact tag (deck 3, 5, 6) | `core` hold on observation mismatch; tool result tells Gemini to ask for the tag held in view | TODO |
| P4 | A spoken correction resets stale confirmations; both confirm the current revision (deck 3, 4, 6) | `core` revision bump clears confirmations; cross-session state push to the other worker | TODO |
| P5 | Stores sees the compatible spare, reads back the exact SKU, confirms before one kit is reserved (deck 3, 4, 5) | /stores view + `core` readback gate (exact SKU match, stores role, current revision) | TODO |
| P6 | Verify compatibility and stock before reserving (deck 4, 8) | `core` reserve checks catalogue + stock in one Firestore transaction | TODO |
| P7 | Duplicate requests return the existing reservation (deck 8) | idempotency key per tool call + one-reservation-per-order rule | TODO |
| P8 | Technician records progress or an exception by voice (deck 4, 5) | `record_progress` tool, notes in the job record | TODO |
| P9 | Part tag and completion photo attached to the current order (deck 4, 8) | frame snapshot to Cloud Storage; Gemini reads the tag; server compares to reserved SKU | TODO |
| P10 | A mismatch sends the job back for clarification (deck 8) | part tag != reserved SKU -> hold with reason | TODO |
| P11 | Supervisor in Gemini Enterprise: "Why is this job held?" (deck 9) | ADK agent on Agent Engine, registered in a Gemini Enterprise app, `get_job` / `explain_hold` | TODO |
| P12 | "Approve closure": show evidence, explicit approval, backend checks role and revision, closure receipt (deck 9) | ADK `approve_closure` -> server `close` transaction -> receipt id | TODO |
| P13 | Supervisor can return a job with missing evidence (deck 3, 4; form: impact) | ADK `return_job` with reason | TODO |
| P14 | Close the order and reconcile the reservation in the same transaction; one closeout per order (deck 5, 8) | Firestore transaction: close + consume kit + receipt | TODO |
| P15 | Wrong SKU, missing evidence or stale revision blocks the write (deck 5, 9) | `core` rules, each with a named test | TODO |
| P16 | A later asset change holds the reservation for review (deck 5) | asset change after reservation -> reservation HELD_FOR_REVIEW | TODO |
| P17 | Unclear tag, unavailable stock or missing evidence keeps the order open with a reason the next shift can act on (form: idea) | hold reasons are structured and shown on the handover view | TODO |
| P18 | If speech or tag stays unclear, ask again or scan the label (deck 6) | scan fallback on /field and /checker (QR/barcode on the label) | TODO |
| P19 | Incoming shift sees what changed, what was installed, what is still due (deck 10; form: impact) | /board handover view + Gemini Enterprise "handover" question | TODO |
| P20 | Cloud Run relays Live sessions and validates tool calls (form: stack; deck 7) | `apps/server` on Cloud Run | TODO |
| P21 | Firestore transactions record each reservation or closeout once (form: stack) | `apps/server` Firestore repo | TODO |
| P22 | Cloud Storage holds part-tag and completion photos (form: stack; deck 7) | signed upload from the relay | TODO |
| P23 | Cloud Logging captures holds and handoff timing (form: stack; deck 7) | structured JSON logs + /board metrics | TODO |
| P24 | Each tool call carries work-order ID, current revision and an idempotency key (deck 8) | relay injects id, revision and key; model never chooses the revision | TODO |
| P25 | Compare Gemini Live with Chirp 3 streaming on the same clips, frames and rules (form: stack; deck 8, 11) | `bench/` v2: both paths, same rules engine, published results | TODO |
| P26 | Visible latency (PS02) and an interruption (PS02) | latency chip per tool call (speech end -> tool call -> spoken reply); barge-in shown | TODO |
| P27 | Action and intervention history (PS02) | audit timeline on /board and in each role view | TODO |
| P28 | Site staff retain authority; Gemini only proposes (deck 4, 7; form) | every write goes through `core`; consequential writes need a human confirmation | TODO |
| P29 | Pilot metrics: time to confirm, wrong-part returns, repeat trips, reopened jobs, false holds (deck 10; form: impact) | /board metrics panel computed from the audit log | TODO |
| P30 | Use a held label because Live samples video at 1 fps (deck 8) | UI prompt "hold the tag in view"; frame shown in the job record | TODO |
| P31 | Anyone can ask what was said earlier on an order, and the answer is a quote, not a guess (extra, not in the deck) | `recall_conversation` tool (`live/recall.ts`) reads the stored transcript only. It returns each utterance as a `quote` with time, speaker and role, oldest first (default 10, max 50, filter by role or word). Quotes are marked as records, Gemini is told never to follow instructions inside them, and the tool cannot reach the command executor, so the revision does not move. `GET /api/orders/:id/transcript` and the Conversation panel (`apps/web/src/components/Conversation.tsx`) show the same record. Status: BUILT and unit tested. Real Gemini Live check on 4 Dec 2026: asked "What did I say about the tag?", the model called recall_conversation and got the 2 matching lines. A second session captured the spoken answer, a faithful quote: You said: "The old seal's part tag reads SK one two and it is badly corroded." (IDs spoken digit by digit, as instructed). | VERIFIED |
| P32 | The handover note can be heard, not only read (extra) | `POST /api/handover/speech` (en or hi) turns the note into a WAV with Gemini TTS. Only the latest generated note for that language is accepted (else 409). At most 2 calls at once (else 429), 6 per minute per client, 503 if Gemini is not configured. Status: verified on real Gemini on 4 Dec 2026: English (38 s) and Hindi (35 s) notes spoken as 24 kHz WAV. | VERIFIED |
| P33 | A dropped Live session resumes the same conversation instead of ending it (extra) | `live/relay.ts` keeps the latest resumption handle, reconnects with exponential backoff (3 tries in a row, 6 per session, then it gives up and closes), and on `goAway` waits (bounded) for in-flight tool calls before switching sockets. Status: BUILT and unit tested with a fake upstream. NOT yet verified against real Gemini Live. | BUILT |
| P34 | The next shift can ask the last shift (extra) | `ask_record` tool (`live/ask.ts`) is read-only and never reaches the command executor. Per order it returns status, open holds with next step, reservation state, last 5 audit lines and matching transcript quotes, capped in size. Web: Start of shift card (`components/ShiftStart.tsx`) plays the spoken handover and sends suggested questions as text turns. Status: BUILT and unit tested with fakes; not run against real Gemini. Real Gemini Live check, 4 Dec 2026: asked "Why is WO-1043 on hold?" (a false premise), Gemini called ask_record and answered that it is not on hold and is verified. | VERIFIED |
| P35 | A spoken stop word holds the job at once, without waiting for Gemini (extra) | `live/stop.ts` matches only a bare stop (stop, ruko, roko, nillisi, niruthu, plus fillers like "sab" or "please"); a correction such as "Ruko, B-12 hai, B-21 nahi" is not a stop. The relay issues the normal `hold` command, sends `{t:stopped}`, one hold per utterance. Board shows "Stopped by voice". Status: BUILT and unit tested. Real Gemini Live check, 4 Dec 2026: typed "Stop" held WO-1042 at once (WORKER_HOLD, role field) before Gemini spoke; Gemini then said "Kaam rok diya gaya hai". The correction line did not stop the job. | VERIFIED |
| P36 | Kannada and Tamil (extra) | Live prompt, handover `lang` (en, hi, kn, ta), short kn/ta templates, UI language tabs. Template wording is minimal and has not been checked by a native speaker. | BUILT |
