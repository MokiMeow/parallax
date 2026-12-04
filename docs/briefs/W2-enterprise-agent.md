# Worker W2: Gemini Enterprise supervisor agent (ADK)

You are building part of Parallax, a hackathon prototype (Build with Google Gemini, PS02). 25% of the score is "substantive and
correct use of Gemini Enterprise and quality of agentic design". Repo: `C:\Users\Mohith S\Desktop\parallax`. Read
`docs/CONTRACT.md` (sections 3, 4, 5) and `docs/PROMISES.md` rows P11, P12, P13, P19 first.

## Goal
A Python ADK agent in `agent/` that a supervisor uses inside Gemini Enterprise to resolve held work orders. It talks only to the
Parallax server agent API (`/api/agent/...`), authenticating with a Google-signed ID token for audience `PARALLAX_URL` (use
`google.oauth2.id_token.fetch_id_token` with `google.auth.transport.requests.Request`). It never changes state itself.

Use current official docs (use the context7 MCP or the Google docs) for: `google-adk` (latest), deploying ADK agents to Vertex AI
Agent Engine (`vertexai.agent_engines` / `adk deploy agent_engine`), and registering an ADK agent in a Gemini Enterprise app
(Discovery Engine API, `.../assistants/default_assistant/agents` with `adkAgentDefinition.provisionedReasoningEngine`). Do not
guess API shapes; cite the doc URL in a comment above each call.

## Tools the agent exposes (all thin, typed wrappers around the agent API)
- `list_jobs(status: str | None)`: summaries; default shows on_hold and awaiting_review first.
- `get_job(order_id)`: full job: asset observations, confirmations, reservation, notes, evidence (with signed photo URLs), holds, review.
- `explain_hold(order_id)`: returns structured hold reasons, next steps, and who must act. (Answers "Why is this job held?")
- `approve_closure(order_id, confirm: bool)`: if `confirm` is false, return the evidence checklist and ask the supervisor to confirm
  explicitly; only when `confirm` is true and the supervisor said so in this turn, send `approve_closure` with the current revision
  read from `get_job` and a fresh idempotency key (uuid4). Return the receipt id.
- `return_job(order_id, reason)`: requires a reason.
- `change_expected_asset(order_id, asset, reason)`: guarded the same way as approve_closure (explicit confirm).
- `shift_handover()`: what changed this shift across all orders: verified assets, installed parts, still due, open holds with next
  steps, from the audit log. (Answers "What does the next shift need to know?")

Agent instruction: supervisor's assistant for a maintenance site; answers in the supervisor's language (English, Hindi or mixed);
always shows evidence (asset, part tag read vs reserved SKU, photo link, who confirmed at which revision) before asking for approval;
never claims an action happened unless the API returned ok; on a rejection, explains the server's `message` and `missing` list
verbatim. Pass the Gemini Enterprise user identity to the server in `X-Parallax-User` if the ADK tool context exposes it
(check the docs; if not available, use "gemini-enterprise-supervisor" and say so in the report).
Model: `gemini-3.8-flash` (fall back to the latest GA Flash if that name is not available on Vertex in the chosen region).

## Files
- `agent/parallax_supervisor/agent.py` (root_agent), `tools.py`, `client.py` (HTTP + ID token, timeouts 10 s, retries only for GET),
  `__init__.py`.
- `agent/pyproject.toml` (uv), `agent/tests/` (pytest; mock the HTTP API with `respx` or `httpx.MockTransport`; no network).
- `agent/deploy.py`: deploy to Agent Engine (project `parallax-gemini-2026`, region from arg, default `us-central1`), staging bucket
  arg, env var `PARALLAX_URL`, prints the reasoning engine resource name. Minimal instance settings to keep cost low.
- `agent/register.py`: register that reasoning engine in an existing Gemini Enterprise app (args: app/engine id, location,
  display name "Parallax supervisor", description written for Gemini Enterprise's router). Also `--list` and `--delete`.
- `agent/README.md`: exact commands, required IAM (Discovery Engine service agent needs Vertex AI User/Viewer; the Agent Engine
  service account needs `roles/run.invoker` on the Cloud Run service), and how to test locally with `adk web` against a local server.

## Acceptance criteria
- `uv run pytest` passes; tests cover: approve without confirm returns checklist and sends nothing; approve with confirm sends the
  current revision and a uuid idempotency key; rejection message/missing surfaced verbatim; explain_hold formatting for each HoldCode
  in CONTRACT; shift_handover groups by order; ID token attached on every request; 10 s timeout; no retry on POST.
- `uv run python -c "from parallax_supervisor.agent import root_agent"` works.
- Do NOT deploy, register, or call any Google Cloud API that costs money or changes the project. Only write and test the code.
  Claude will run deploy.py and register.py after review.

## Must never happen
- The agent writing state without an explicit supervisor confirmation in the same turn.
- Secrets or tokens in logs, prints or test fixtures. Hard-coded project numbers other than the project id above.
- Inventing fields the CONTRACT does not define.

## Finish
Commit on branch `w2-enterprise-agent` (no AI attribution or co-author lines). Final report: files, test counts, doc URLs used,
open questions about the Gemini Enterprise registration API, "Found, not fixed".
