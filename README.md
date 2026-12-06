<div align="center">

<img src="apps/web/public/icon-192.png" width="88" alt="Parallax" />

# Parallax

**Two-person checks for field work, by voice.**

Two workers, two phones, one work order. Gemini Live listens to both, in their own language.<br/>
If they read the tag differently, the job holds until they agree. Every step is on the record.

[**Try the live demo**](https://parallax-live.vercel.app/try) ·
[**Watch the film (1:54)**](https://github.com/MokiMeow/parallax/releases/download/v1.0.0/parallax-film-1080p.mp4) ·
[How it works](#how-it-works) ·
[Run it locally](#run-it-locally) ·
[Deploy](docs/DEPLOY.md)

[![Live demo](https://img.shields.io/badge/demo-live-2b6bff?style=flat-square)](https://parallax-live.vercel.app/try)
[![Gemini Live API](https://img.shields.io/badge/Gemini-Live%20API-2b6bff?style=flat-square)](https://ai.google.dev/gemini-api/docs/live)
[![Gemini Enterprise](https://img.shields.io/badge/Gemini-Enterprise-2b6bff?style=flat-square)](https://cloud.google.com/gemini-enterprise)
[![Google Cloud](https://img.shields.io/badge/Google%20Cloud-Cloud%20Run%2C%20Firestore%2C%20Storage-0d1015?style=flat-square)](docs/DEPLOY.md)
[![Tests](https://img.shields.io/badge/tests-239%20TS%20%2B%2092%20Python-17a05d?style=flat-square)](#tests)
[![License: MIT](https://img.shields.io/badge/license-MIT-0d1015?style=flat-square)](LICENSE)

<a href="https://github.com/MokiMeow/parallax/releases/download/v1.0.0/parallax-film-1080p.mp4">
  <img src="docs/media/film.jpg" alt="Watch the Parallax film" width="100%" />
</a>

<sub>The app screens in the film are one continuous take on the live deployment. The Gemini Enterprise answers are the agent's real replies.</sub>

</div>

---

## The problem

Every repair in a plant starts with one person reading an equipment tag. Today, a second person confirms it over
radio: "At pump B-12." "Copy, B-21." "Copy." Two readings, and nobody noticed they differ.

One flipped digit opens the wrong pump. Lockout-tagout and "verify the asset" steps exist because this happens, but
the check is two people talking past each other on a noisy channel, and nothing writes down what each of them
actually said.

## The idea

Give each worker a phone. **Gemini Live listens to both phones**, and sees each camera at one frame per second. Each
worker just says what they see, in their own language (English, Hindi, Hinglish, Kannada, Tamil, Telugu).

- Gemini turns speech into **proposals**: "Ravi says he is at B-12", "Anjali reads B-21".
- A deterministic **rules engine** compares them with the work order. If the two readings differ, **the job holds**,
  on both phones and the control room at once, and Gemini says why.
- Work moves only when **both people read the same tag and both confirm**. A spoken **"Ruko"** (stop) holds the job
  instantly, and only the person who stopped it can restart it.
- A supervisor asks **Gemini Enterprise** "Why is WO-1042 on hold?" or "Who stopped it, and who restarted it?" and gets
  the answer from the audit record, not from memory.

> **Gemini proposes. Rules decide. People approve.** The model can mishear. The record cannot.

## See it

<table>
  <tr>
    <td width="50%"><img src="docs/media/say.jpg" alt="Say what you see, in your language" /></td>
    <td width="50%"><img src="docs/media/hold.jpg" alt="They disagree, the job holds" /></td>
  </tr>
  <tr>
    <td><b>Say what you see.</b> Ravi says "I'm at pump B-12". Gemini proposes the reading; Parallax records it.</td>
    <td><b>They disagree, the job holds.</b> Anjali reads B-21. The rules engine holds the order and Gemini tells Ravi why.</td>
  </tr>
  <tr>
    <td><img src="docs/media/agree.jpg" alt="Fix it by voice" /></td>
    <td><img src="docs/media/moves.jpg" alt="Both agree, the job moves" /></td>
  </tr>
  <tr>
    <td><b>Fix it by voice.</b> "Wait, let me read it again. Tag says B-12." A correction is a new reading, never a confirmation.</td>
    <td><b>Both agree, the job moves.</b> Two readings of the same tag, two confirmations of the same revision.</td>
  </tr>
  <tr>
    <td><img src="docs/media/stop.jpg" alt="One word stops everything" /></td>
    <td><img src="docs/media/resume.jpg" alt="Only Ravi can restart it" /></td>
  </tr>
  <tr>
    <td><b>One word stops everything.</b> "Ruko, ruko." The server holds the job before Gemini even answers.</td>
    <td><b>Only Ravi can restart it.</b> "Theek hai, sab safe hai. Chalo, kaam continue karo." The hold lifts.</td>
  </tr>
  <tr>
    <td><img src="docs/media/enterprise-why.jpg" alt="Supervisor asks in Gemini Enterprise" /></td>
    <td><img src="docs/media/enterprise-who.jpg" alt="Every step on the record" /></td>
  </tr>
  <tr>
    <td><b>Supervisors ask in Gemini Enterprise.</b> The Parallax supervisor agent reads the live hold and who must act.</td>
    <td><b>Every step, on the record.</b> Who stopped the job and who restarted it, to the second, from the audit log.</td>
  </tr>
</table>

<div align="center">
  <img src="docs/media/stop.gif" alt="Ruko: the job stops on voice" width="80%" />
  <br/><sub>"Ruko, ruko": the server holds the job the moment it hears the word, without waiting for the model.</sub>
</div>

## Try it in two minutes

1. Open **[parallax-live.vercel.app/try](https://parallax-live.vercel.app/try)** on your phone (Chrome or Safari) and
   tap **Start as field technician**. No sign-up. Allow the microphone (and the camera if you want to show a tag).
2. Say **"I'm at pump B-12."** A scripted checker, Anjali, reads the tag on the same screen. The first time she
   reads **B-21** on purpose, so you see the job hold even with one phone. Tap **Ask Anjali to look again**.
3. With two phones, open the checker on the second one and read the tag yourself instead.
4. Say **"Ruko"** at any time. Open the **control room** on a laptop to watch every change arrive live.
5. Printable pump tags for the camera are at [/labels](https://parallax-live.vercel.app/labels). **Start fresh** on
   `/try` resets the demo job.

> The Gemini Enterprise part runs inside a licensed Gemini Enterprise app, so it is shown in the film rather than
> open to the public. Its code is in [`agent/`](agent) and runs locally with `adk web`.

## How it works

```mermaid
flowchart LR
  F["Field phone"] & C["Checker phone"] <-- "voice + 1 fps camera" --> R["Live relay<br/>(Cloud Run)"]
  R <--> G["Gemini Live API"]
  R -- "proposal (tool call)" --> K["Rules engine<br/>(pure TypeScript)"]
  K <--> D[("Firestore<br/>orders · audit · transcripts")]
  K -- "live updates" --> B["Control room"]
  E["Gemini Enterprise<br/>Parallax supervisor (ADK)"] -- "ask / propose" --> K
```

**Gemini is the ears and eyes, never the authority.** Each phone gets its own Gemini Live session through a relay on
Cloud Run. When Gemini calls a tool (`report_observation`, `confirm_asset`, `hold_job`...), the relay adds the order,
revision, role and idempotency key from the session (the model never chooses them), and the rules engine decides. The
result comes back as a sentence Gemini speaks, so the worker always hears what the system actually did.

Checks that do not depend on the model:

| Check | What it catches |
|---|---|
| **Two-person rule** | Work starts only when field and checker read the same tag and both confirm the same revision. |
| **Second ear** | The ID in every tool call is compared with the live transcript. Said B-21, proposed B-12? Nothing is written. |
| **Correction, not confirmation** | "Sorry, I read it wrong, it's B-12" is recorded as a new reading, never as a confirmation. |
| **Independent camera read** | Before a part-tag photo is attached, a separate Gemini Flash call reads it; a disagreement blocks it. |
| **Voice stop** | Stop words hold the job on the server instantly. Only the role that stopped it can resume. |
| **Idempotency** | Retries return the first result. One reservation, one closure, one receipt per order. |
| **Human confirm for supervisor writes** | Closure or return from Gemini Enterprise needs a separate human "confirm", bound to the evidence shown. |

Full design, sequence diagram and data model: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

### Where Gemini is used

| Gemini | For |
|---|---|
| **Gemini Live API** (`gemini-3.8-live`, Vertex AI) | Real-time voice + camera conversation with each worker, tool calls, replies in their language, barge-in. |
| **Gemini Flash** (`gemini-3.8-flash`) | Independent part-tag reading from a camera frame; the written shift handover note. |
| **Gemini TTS** (`gemini-3.8-flash-tts`) | The handover note spoken in English, Hindi, Kannada or Tamil. |
| **Gemini Enterprise** + **ADK** on **Agent Engine** | "Parallax supervisor": supervisors ask about holds, history and handover, and approve or return jobs. |

## Evidence

- **Live take.** The film is one continuous run on the deployed app: two Gemini Live sessions, a mismatch, a spoken
  correction, two confirmations, a voice stop, a restart, and two Gemini Enterprise questions answered from the record.
- **Benchmark** (Gemini 3.8 Live, 1 Dec 2026, 48 synthetic Hindi-English trials): 19/24 correct in quiet and 17/24
  with 10 dB machinery noise, 1.1 s median from end of speech to a checked tool call, and **0 unintended writes in
  48 trials**, including 10 where the model misheard the spare part. Details and per-trial hashes:
  [docs/evidence](docs/evidence/GEMINI_LIVE_EVIDENCE.md).
- **Tests.** 239 TypeScript tests (rules, relay, Firestore transactions, auth, evidence, voice stop) and 92 Python
  tests for the supervisor agent, all offline.

## Run it locally

You need **Node.js 22+** and npm. Python 3.12 and [uv](https://docs.astral.sh/uv/) only for the supervisor agent.

```bash
git clone https://github.com/MokiMeow/parallax.git
cd parallax
npm ci
npm test            # 239 tests, no network, no keys
npm run build       # core, server and web app
```

**Without Gemini** (rules, board, web actions; voice is off):

```bash
CREW_CODE=parallax-demo DEMO_PUBLIC_RESET=1 LIVE_BACKEND=off npm start -w @parallax/server
```

**With Gemini Live**, using a key from [Google AI Studio](https://aistudio.google.com/apikey):

```bash
CREW_CODE=parallax-demo DEMO_PUBLIC_RESET=1 LIVE_BACKEND=apikey GEMINI_API_KEY=<your key> \
  npm start -w @parallax/server
```

Open **http://127.0.0.1:8080/try**. The browser allows the microphone on `localhost`/`127.0.0.1` without HTTPS.
Every setting is listed in [`.env.example`](.env.example).
On Windows PowerShell, set each variable first (`$env:CREW_CODE = 'parallax-demo'`) and then run the command.

**While developing**, run the server with reload and the web app with Vite (it proxies `/api` and `/live`):

```bash
CREW_CODE=parallax-demo LIVE_BACKEND=off npm run dev -w @parallax/server   # terminal 1, :8080
npm run dev -w @parallax/web                                               # terminal 2, :5173
```

**Supervisor agent** (Python, ADK): see [agent/README.md](agent/README.md).

## Deploy to Google Cloud

Numbered scripts in [`scripts/deploy`](scripts/deploy) take an empty project to the full setup: APIs and service
accounts, secrets, Firestore and Cloud Storage, Cloud Run, the agent on Agent Engine, and registration in Gemini
Enterprise. Each script prints its commands and does nothing until you run it with `DRY_RUN=0`.

```bash
export PROJECT_ID=<your-project> REGION=asia-south1 AGENT_REGION=us-central1 LIVE_BACKEND=vertex
scripts/deploy/00-check.sh                       # read-only checks
DRY_RUN=0 scripts/deploy/10-apis.sh              # then 20, 30, 40, 50, 60 in order
```

The runbook, with costs, verification and rollback for every step: **[docs/DEPLOY.md](docs/DEPLOY.md)**.

## Repository

```
parallax/
├── packages/core/      Rules engine, types, metrics, replay, seed data (pure TypeScript, no I/O)
├── apps/server/        Fastify API, SSE, auth, Firestore repo, evidence, Gemini Live relay (src/live)
├── apps/web/           React + Vite app: /try, /field, /checker, /stores, /board, /labels, /proof, /report
├── agent/              Gemini Enterprise supervisor agent (Python, ADK, Agent Engine)
├── scripts/deploy/     Google Cloud deploy, step by step (dry run by default)
├── scripts/            simulate.mjs (story via HTTP), live-smoke.mjs (one real Live session)
├── docs/               ARCHITECTURE, CONTRACT (the spec), DEPLOY, evidence/, media/
└── Dockerfile          One image: server + built web app
```

Working on the code, or pointing an agent at it? Start with **[AGENTS.md](AGENTS.md)**.

## Tests

```bash
npm test                               # TypeScript: core rules, server, relay, Firestore, auth (Vitest)
cd agent && uv run pytest              # Python: supervisor agent through the real ADK Runner
```

Tests never call Google. The GenAI client is replaced by a fake, and constructing a real one inside a test throws.

## Limits, honestly

- **One instance.** Live sessions and live updates share process memory, so the server runs as a single Cloud Run
  instance. Scaling out needs a shared bus (for example Redis or Firestore listeners).
- **Synthetic data.** The work orders, assets and stock are seed data for the demo, not a plant integration.
- **Label scanning** uses the browser `BarcodeDetector`, available in Chrome on Android, not everywhere.
- **Kannada, Tamil and Telugu** replies and handovers work, but the wording has not been reviewed by native speakers.
- **Speech recognition can still miss.** That is the point of the design: a miss becomes a hold or a "say it again",
  never a wrong write.

## Built with

Gemini Live API, Gemini Flash and TTS, Gemini Enterprise, Agent Development Kit, Vertex AI Agent Engine, Cloud Run,
Firestore, Cloud Storage, Secret Manager · TypeScript, Fastify, React, Vite, Vitest · Python, uv, pytest.
UI components adapted from [affectUI](https://www.affectui.com) (MIT, credited in each file). Icons from
[Phosphor](https://phosphoricons.com).

## License

[MIT](LICENSE) © 2026 Sai Mohith S
