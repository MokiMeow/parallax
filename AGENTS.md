# AGENTS.md

Guide for coding agents (and humans) working in this repository. Read [README.md](README.md) for what Parallax is.

## The one rule of this codebase

**Gemini proposes, deterministic code decides, people approve.** Every state change goes through
`packages/core/src/rules.ts` via the command executor. The model never writes state, never chooses the order ID,
revision, role or idempotency key, and never bypasses a check. If you add a feature, keep it that way: the model gets
a tool, the tool maps to a command, the rules engine accepts or rejects it, and the result text is what Gemini says.

## Layout

| Path | What lives there |
|---|---|
| `packages/core` | Pure TypeScript domain: types, rules engine, metrics, replay, mistakes report, seed data. No I/O. |
| `apps/server` | Fastify server: REST + SSE API, auth, Firestore/memory repo, evidence storage, Gemini Live relay (`src/live`). |
| `apps/web` | React + Vite web app: landing, `/try`, `/field`, `/checker`, `/stores`, `/board`, `/labels`, `/proof`, `/report`. |
| `agent` | Python ADK supervisor agent for Gemini Enterprise (deployed on Vertex AI Agent Engine). |
| `scripts/deploy` | Numbered, dry-run-by-default Google Cloud deploy scripts. |
| `scripts` | `simulate.mjs` (drives the WO-1042 story through the HTTP API, no voice), `live-smoke.mjs` (one real Gemini Live session from a WAV clip), `make-voice.ps1` (Windows TTS test clips). |
| `docs` | `CONTRACT.md` (the spec), `ARCHITECTURE.md`, `DEPLOY.md`, `evidence/` (benchmark), `media/` (README images). |

## Commands

```bash
npm ci                          # install all workspaces (Node 22+)
npm test                        # builds core, typechecks server tests, runs all Vitest suites (no network)
npm run build                   # core, server and web
CREW_CODE=parallax-demo LIVE_BACKEND=off npm start -w @parallax/server   # serves API + built web on :8080

cd agent && uv sync --locked && uv run pytest     # Python agent tests (no network)
```

Tests never reach Google: the GenAI client is mocked and real model clients throw inside tests.

## Where to change things

| Change | Files |
|---|---|
| A business rule (what is allowed, hold codes, spoken result text) | `packages/core/src/rules.ts`, test in `packages/core/test/rules.test.ts` |
| A Gemini Live tool | `apps/server/src/live/tools.ts` (declaration + `mapTool`), handling in `live/relay.ts`, test in `apps/server/test/relay.test.ts` |
| What Gemini is told | `systemInstruction()` in `apps/server/src/live/relay.ts` |
| Voice stop words | `apps/server/src/live/stop.ts` |
| "Second ear" ID check | `apps/server/src/live/heard.ts` |
| Supervisor agent tools | `agent/parallax_supervisor/tools.py`, tests in `agent/tests` |
| API shape | `docs/CONTRACT.md` first, then code |

## Conventions

- TypeScript strict, ES modules, Node 22. Python 3.12 with `ruff`.
- Every rule change gets a test that fails without it.
- No secrets in the repo. Configuration comes from environment variables (see `.env.example`); deploy secrets live in
  Secret Manager.
- Plain, short user-facing text. IDs like `B-12` and `SK-12` are spoken digit by digit.
- UI: neutral light base, one accent (`#2B6BFF`), red only for holds, green only for confirmed.
