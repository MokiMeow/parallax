# Parallax supervisor (Gemini Enterprise agent)

A Python 3.12 [ADK](https://github.com/google/adk-python) agent that lets a supervisor ask about and act on work orders
from inside **Gemini Enterprise**. It runs on Vertex AI Agent Engine and is registered in a Gemini Enterprise app as
"Parallax supervisor".

The agent never changes state itself. It reads and proposes through the Parallax server's `/api/agent/orders` API; the
server owns authorization, revision checks, holds, inventory, idempotency and receipts.

```
Supervisor in Gemini Enterprise
  -> Parallax supervisor (ADK, Agent Engine, service account parallax-agent)
  -> HTTPS + Google ID token (audience = Cloud Run URL)
  -> Parallax server /api/agent/*  -> same rules engine as the voice path
```

## Tools

| Tool | What it does |
|---|---|
| `list_jobs(status=None)` | Order summaries: on hold first, awaiting review second. Optional exact status filter. |
| `get_job(order_id)` | The full job and its audit log, with evidence links. |
| `explain_hold(order_id)` | Every active hold: code, the server's exact reason, the next step and who must act. |
| `approve_closure(order_id, confirm)` | Shows the evidence first, then closes the order and returns the server receipt. |
| `return_job(order_id, reason)` | Shows the evidence and reason first, then sends the job back. |
| `change_expected_asset(order_id, asset, reason, confirm=False)` | Shows the correction first, then corrects the expected asset. |
| `shift_handover()` | What changed this shift: confirmations, installed parts, due work, open holds. |

Example questions: "Why is WO-1042 on hold?", "Who stopped WO-1042 today, and who restarted it?",
"Review closure for WO-1042", "What did the last shift leave?"

## Writes need a human "confirm"

Every write is two steps. The first call shows the evidence and the proposed action. The supervisor then sends a new
message containing only a confirmation (`confirm`, `I confirm`, `yes, confirm`, `haan confirm`, `confirm karo`, `पुष्टि`,
`हाँ पुष्टि`; closure also accepts `approve closure WO-1042`). The code reads that human message from
`ToolContext.user_content`; a model-provided `confirm=True` alone never authorizes a write. A bare `yes`, quoted text or
a sentence that merely contains the word is rejected.

The pending proposal is bound to the identity, command, order, arguments, revision and an evidence fingerprint. If any
of them changed, the agent shows a new preview. Authorization is consumed before the POST, so a timeout cannot repeat a
command, and every POST carries a fresh idempotency key. Server rejections (`message`, `missing`) are returned verbatim.

## Identity and network

- Each request carries a Google ID token for the service account, with the Cloud Run URL as the audience
  (`google.oauth2.id_token.fetch_id_token`, 10 second bound). The server accepts it only if the token email equals
  `AGENT_SA_EMAIL` and the audience equals `SERVICE_URL`.
- The supervisor's identity comes from `ToolContext.user_id` and is sent as `X-Parallax-User`; the model never picks an
  identity. If it is absent, the fallback is `gemini-enterprise-supervisor`.
- Redirects and environment proxies are disabled. GET retries at most twice on transport errors or 429/502/503/504.
  POST never retries.

## Configuration

| Name | Meaning |
|---|---|
| `PARALLAX_URL` | Required. Server origin and exact ID-token audience. HTTPS, except loopback for local runs. |
| `PARALLAX_DEV_TOKEN` | Local only. Replaces ID tokens for a loopback server; must match the server's `AGENT_DEV_TOKEN` (24+ characters). Refused for any other URL. |
| `PARALLAX_MODEL` | Default `gemini-3.8-flash`. |
| `PARALLAX_SHIFT_START` | Optional ISO 8601 time for the handover window. Default: the last eight hours. |
| `GOOGLE_GENAI_USE_VERTEXAI`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION` | Model access when running locally against Vertex AI. Agent Engine supplies these itself. |

## Test (offline, no credentials)

Needs [uv](https://docs.astral.sh/uv/). From `agent/`:

```bash
uv sync --locked
uv run pytest                 # synthetic jobs, mocked HTTP and Cloud SDK, a scripted model through the real ADK Runner
uv run ruff check . && uv run ruff format --check .
```

External sockets are blocked during tests; nothing needs a network, a token or a running server.
`uv.lock` pins the graph (`google-adk 2.16.0`, `google-cloud-aiplatform 2.11.0`). Importing the package resolves no
credentials and creates no clients.

## Run locally against a local server

Terminal 1, repository root (memory store, voice off, a local supervisor token you choose):

```bash
REPO=memory LIVE_BACKEND=off AGENT_DEV_TOKEN=<24+ random characters> npm run dev -w @parallax/server
```

Terminal 2, `agent/`:

```bash
uv sync --locked
PARALLAX_URL=http://127.0.0.1:8080 PARALLAX_DEV_TOKEN=<same token> GOOGLE_API_KEY=<your Gemini API key> \
  uv run adk web --host 127.0.0.1 --port 8000 --no-reload .
```

Open http://127.0.0.1:8000 and pick `parallax_supervisor`. The server accepts the dev token only with `REPO=memory` and
a loopback peer. `adk web` makes real (billable) model calls.

## Deploy and register

The scripted path is `scripts/deploy/50-agent-engine.sh` and `60-gemini-enterprise.sh`; see
[docs/DEPLOY.md](../docs/DEPLOY.md). Directly:

```bash
PARALLAX_URL=https://<service>.run.app uv run python deploy.py \
  --region us-central1 --staging-bucket gs://<staging-bucket> \
  --service-account parallax-agent@<project>.iam.gserviceaccount.com

uv run python register.py --app-id <gemini-enterprise-app-id> --location global \
  --reasoning-engine projects/<project>/locations/us-central1/reasoningEngines/<engine-id>
uv run python register.py --app-id <app-id> --location global --list
uv run python register.py --app-id <app-id> --location global --delete <registration-agent-id>
```

`deploy.py` uses `vertexai.agent_engines.AdkApp`, pins direct dependency versions and deploys with `min_instances=0`,
`max_instances=1`, 2 vCPU, 2 GiB. `register.py` uses Discovery Engine REST v1alpha
(`adkAgentDefinition.provisionedReasoningEngine.reasoningEngine`). Create and delete never retry.

`--location` is the app's multi-region (`global`, `us`, `eu`), not the runtime region. The Discovery Engine service
agent needs `roles/aiplatform.user` and `roles/aiplatform.viewer` on the project; the runtime service account needs
`roles/run.invoker` on the Cloud Run service.

## Known limits

- Confirmations store role and revision; confirmer names come from the audit log, so seeded confirmations show no name.
- Shift boundaries are not part of the data model; the eight-hour window is a presentation default.

## References

- [ADK Python](https://github.com/google/adk-python) (Apache 2.0), [tool context](https://github.com/google/adk-python/blob/main/docs/guides/tools/tool_context/index.md), [LLM agents](https://adk.dev/agents/llm-agents/)
- [Deploy to Agent Runtime](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/runtime/deploy-an-agent), [AdkApp](https://docs.cloud.google.com/python/docs/reference/vertexai/latest/vertexai.agent_engines.AdkApp)
- [Register an ADK agent in Gemini Enterprise](https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-adk-agent)
- [Google ID tokens](https://google-auth.readthedocs.io/en/latest/reference/google.oauth2.id_token.html#google.oauth2.id_token.fetch_id_token)
