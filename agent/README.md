# Parallax supervisor

Python 3.12 ADK assistant for P11, P12, P13 and P19 in `docs/PROMISES.md`.
It reads and submits commands only through `/api/agent/orders`. The server owns
authorization, revision checks, holds, inventory, idempotency and receipts.

## Offline verification

From PowerShell:

```powershell
Set-Location 'C:\Users\Mohith S\Desktop\parallax-w2\agent'
$env:UV_CACHE_DIR = Join-Path (Get-Location) '.uv-cache'
$env:PYTHONUTF8 = '1'
uv sync --locked
uv run pytest
uv run python -c "from parallax_supervisor.agent import root_agent"
uv run ruff check .
uv run ruff format --check .
uv run python -c "import stevedore._cache as cache; cache._c._dir='.uv-cache/entrypoints'; from bandit.cli.main import main; main()" -r parallax_supervisor deploy.py register.py -q
uv build
```

Tests use synthetic contract jobs, `httpx.MockTransport`, mocked Cloud SDK calls,
and a scripted model through the real ADK Runner. External sockets are blocked.
Windows' internal asyncio wakeup socket pair is allowed. No test needs cloud
credentials, tokens, a model endpoint, a local server, or internet access.

`uv.lock` pins the dependency graph. The reviewed versions are `google-adk 2.16.0`
and `google-cloud-aiplatform 2.11.0`. Imports do not resolve credentials or create
HTTP clients. CLI `--help` also has no cloud side effects.
The Bandit invocation keeps its entry-point cache inside this workspace because
the sandbox blocks the default Windows user cache directory.

## Configuration

| Name | Meaning |
|---|---|
| `PARALLAX_URL` | Required service origin and exact Google ID-token audience. HTTPS except local loopback. No path, query or credentials. |
| `PARALLAX_DEV_TOKEN` | Optional local supervisor token. Requires a loopback HTTP `PARALLAX_URL`; never sent to other origins. Must match the server's `AGENT_DEV_TOKEN` (24 characters minimum). |
| `PARALLAX_MODEL` | Default `gemini-3.8-flash`; operator can override after checking availability in the deployment region. |
| `PARALLAX_SHIFT_START` | Optional ISO 8601 time with timezone. Handover otherwise covers the preceding eight hours. |
| `GOOGLE_GENAI_USE_VERTEXAI` | Set `TRUE` when running locally against Vertex AI. |
| `GOOGLE_CLOUD_PROJECT` | Local model project, `parallax-gemini-2026`. Agent Engine supplies its runtime project. |
| `GOOGLE_CLOUD_LOCATION` | Local model region. Agent Engine supplies its runtime location. |

The client calls `google.oauth2.id_token.fetch_id_token(Request(), PARALLAX_URL)`
using a Request subclass that bounds authentication HTTP calls to 10 seconds.
Outside local dev mode, every server request obtains an ID token, sends `Authorization: Bearer ...`,
and carries `X-Parallax-User`. Redirects and environment proxies are disabled.
GET retries at most twice, with bounded backoff, on transport failures or
429/502/503/504. POST never retries, including timeouts and 401 responses.
After an uncertain write, inspect the job before making another proposal.

ADK exposes `ToolContext.user_id`. It is passed to `X-Parallax-User`, rather than
asking the model to choose an identity. Gemini Enterprise documents forwarding
user identity to ADK agents. If the context or identity is absent, the explicit
fallback is `gemini-enterprise-supervisor`. This header identifies the actor;
the server must still verify the signed service-account token.

## Tools and confirmation

| Tool | Behavior |
|---|---|
| `list_jobs(status=None)` | Summaries, on hold first, awaiting review second; optional exact status filter. |
| `get_job(order_id)` | Full contract job and audit; preserves server-supplied evidence links. |
| `explain_hold(order_id)` | Every active HoldCode, exact server reason and next step, responsible roles or worker. |
| `approve_closure(order_id, confirm)` | Evidence preview, then a guarded closure command and server receipt. |
| `return_job(order_id, reason)` | Evidence and reason preview, then a guarded return command. |
| `change_expected_asset(order_id, asset, reason, confirm=False)` | Evidence and correction preview, then a guarded correction command. |
| `shift_handover()` | Shift audit grouped by order, asset confirmations, installed parts, due work and open holds. |

All three writes use two steps, including return. First show the evidence and
proposed action. Ask the user to send a new message containing only `confirm`
or `पुष्टि`. On that new message, call the same tool with identical arguments,
setting `confirm=True` where present. The code reads `ToolContext.user_content`
for this invocation. A model-provided boolean alone never authorizes a POST.

Other accepted complete messages are `I confirm`, `yes, confirm`, `haan confirm`,
`confirm karo`, `पुष्टि करता हूँ`, and `हाँ पुष्टि`. Closure also accepts
`approve closure WO-1042` or `confirm closure WO-1042` for the pending order.
Whitespace, case and final punctuation are normalized. Quoted text, arbitrary
sentences containing these words, and a bare `yes` are rejected. Conversation
answers remain English, Hindi or mixed, according to the supervisor's language.

The pending proposal is session state, bound to the identity, command, order,
arguments, revision and evidence fingerprint. It must come from a previous
invocation. Changed evidence or arguments trigger a new preview. Authorization
is consumed before POST, so a timeout cannot silently repeat a command. The
revision is read again from the API; each POST gets a fresh UUID4 key. Only the
server applies domain state. Rejection `message` and `missing` are returned
verbatim, including when accompanied by an HTTP error status.

Native ADK tool confirmation currently lists `VertexAiSessionService` as
unsupported. This implementation uses ordinary session-state deltas and the
current human message, and does not depend on that confirmation UI.

Example local conversation:

1. `Why is WO-1042 held?` shows holds, next steps and actors.
2. `Review closure for WO-1042` previews the asset, tag read versus reserved SKU,
   photo links, confirmer identities and revisions.
3. `पुष्टि` authorizes only that proposal if its evidence is still current.
4. A successful API response displays `receiptId`; a rejection displays its
   exact `message` and `missing`, followed by an optional translated explanation.

Handover includes unsuccessful audit events as unsuccessful. Verified assets
require both roles to confirm the same asset at one revision; both identities
are shown. Installed parts require a successful
closure event in the shift and a consumed reservation. Active holds and due
work are shown even for orders with no events during the selected shift.

## Run locally

These are operator instructions. `adk web` can make billable model calls; the
W4 implementation and tests do not launch it or contact Google.

Start the server from the repository root in one PowerShell terminal. Choose
a local token of at least 24 characters, then set `AGENT_DEV_TOKEN` yourself.
Use the same token in the agent terminal. Do not commit either token.

```powershell
$env:REPO = 'memory'
$env:PORT = '8080'
$env:LIVE_BACKEND = 'off'
# Set AGENT_DEV_TOKEN to your chosen local token here.
npm.cmd run dev -w @parallax/server
```

The server logs a startup warning when local dev authentication is enabled.
It accepts this token only with `REPO=memory` and a loopback transport peer.
Forwarded IP headers cannot enable it. It maps the authenticated caller to a
supervisor via `enterprise`; every write still passes the normal domain checks.
Google ID-token authentication remains available for configured deployments.

In a second terminal, from `agent/`:

```powershell
uv sync --locked
$env:PARALLAX_URL = 'http://127.0.0.1:8080'
# Set PARALLAX_DEV_TOKEN to the same token as AGENT_DEV_TOKEN.
# Set GOOGLE_API_KEY yourself for ADK model access.
Remove-Item Env:GOOGLE_GENAI_USE_VERTEXAI -ErrorAction SilentlyContinue
uv run adk web --host 127.0.0.1 --port 8000 --no-reload .
```

`PARALLAX_DEV_TOKEN` replaces Google ID-token fetching for the local server.
The client refuses it for every non-loopback URL and for HTTPS, and disables
redirects and environment proxies. The ADK model uses the operator's
`GOOGLE_API_KEY` separately. Open `http://127.0.0.1:8000`, select
`parallax_supervisor`, and use the evidence preview and confirmation flow
above. Stop ADK and the owned server when finished. Remove both dev-token
environment variables before using a deployed server.

## Deploy after review

Do not run deploy, registration, IAM or resource-creation commands during W2.
The following commands are a handoff for the operator. They assume an existing
staging bucket and runtime service account. Replace the bucket/account names
with reviewed existing resources.

```powershell
Set-Location 'C:\Users\Mohith S\Desktop\parallax-w2\agent'
$env:PARALLAX_URL = 'https://replace-with-parallax-service.run.app'
uv run python deploy.py --region us-central1 --staging-bucket gs://replace-with-existing-staging-bucket --service-account supervisor@parallax-gemini-2026.iam.gserviceaccount.com
```

The script prints the reasoning engine resource name. It uses
`vertexai.agent_engines.AdkApp` and `agent_engines.create`, pins installed direct
dependency versions, and packages only relative Python source paths. It sets
`min_instances=0`, `max_instances=1`, one CPU, 1 GiB memory and concurrency one.
Tracing is disabled. The runtime fetches tokens using its service account.

`gemini-3.8-flash` is the requested default and is listed in current official
model docs. Regional access was not probed because W2 forbids project calls.
If the operator finds it unavailable, pass `--model` with the latest GA Flash
available in that region after checking the model catalog. There is no silent
retry with another model, which could repeat tools or add spend.

Required IAM and existing setup:

- Operator: permission to deploy Agent Engine, stage source in the bucket,
  and act as the selected runtime service account. For registration, Gemini
  Enterprise Admin and Discovery Engine API access on the existing app project.
- Discovery Engine service agent
  `service-PROJECT_NUMBER@gcp-sa-discoveryengine.iam.gserviceaccount.com`:
  Vertex AI User (`roles/aiplatform.user`) and Vertex AI Viewer
  (`roles/aiplatform.viewer`) on the Agent Engine project. Resolve the real
  project number at review time; it is never hard-coded here.
- Runtime service account: Vertex AI model access, Agent Engine session access
  as required by the runtime, and `roles/run.invoker` on the Parallax Cloud Run
  service. The server's `AGENT_SA_EMAIL` must equal that runtime account.
- Existing staging bucket access for the deployment identity and service agents.
  APIs, billing, app licensing and Agent Engine regional availability must be
  configured by the operator. These scripts do not create IAM grants or APIs.

## Register after review

Copy the full resource name printed by deploy. `--app-id` and `--engine-id` are
aliases for the existing Gemini Enterprise app/engine ID. Registration uses
Discovery Engine REST **v1alpha**, including the documented
`adkAgentDefinition.provisionedReasoningEngine.reasoningEngine` field.
It does not invent a different public GA registration endpoint.

```powershell
uv run python register.py --app-id replace-with-existing-app --location global --reasoning-engine projects/parallax-gemini-2026/locations/us-central1/reasoningEngines/replace-with-engine-id
uv run python register.py --app-id replace-with-existing-app --location global --list
uv run python register.py --app-id replace-with-existing-app --location global --delete replace-with-registration-agent-id
```

Delete takes the **registration agent ID** returned by list, not the reasoning
engine ID. It removes the app registration only. Registration and deletion
require separate operator approval. List follows pagination. Create and delete
do not retry. Responses can be long-running operation objects; inspect the
returned `name`, `done` and any error. The script does not claim publication or
sharing just because an operation was accepted. Share access in the existing
app after checking the completed operation.

Location is the app multi-region (`global`, `us`, `eu`), not the deployment
region. Both host and resource parent use it. US apps require a `us-` runtime
region; EU apps require `europe-`; global apps accept any supported region.
Router copy is in `register.ROUTER_DESCRIPTION`; the default display name is
`Parallax supervisor`. No per-user OAuth authorization resource is needed for
this service-account-authenticated Parallax API.

## Documentation used

- [ADK Python source and examples (Apache 2.0)](https://github.com/google/adk-python)
- [ADK function tool context](https://github.com/google/adk-python/blob/main/docs/guides/tools/tool_context/index.md)
- [ADK LLM agents](https://adk.dev/agents/llm-agents/)
- [ADK confirmation and session-service limitations](https://adk.dev/tools-custom/confirmation/)
- [Agent Engine create signature](https://docs.cloud.google.com/python/docs/reference/vertexai/latest/vertexai.agent_engines.AgentEngine#create)
- [Agent Engine ADK wrapper](https://docs.cloud.google.com/python/docs/reference/vertexai/latest/vertexai.agent_engines.AdkApp)
- [Deployment and packaging](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/runtime/deploy-an-agent)
- [Gemini Enterprise registration, identity and IAM](https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-adk-agent)
- [Registration create](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/create)
- [Registration list](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/list)
- [Registration delete](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/delete)
- [Google ID tokens](https://google-auth.readthedocs.io/en/latest/reference/google.oauth2.id_token.html#google.oauth2.id_token.fetch_id_token)
- [Gemini 3.8 Flash](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-3-8-flash)

Official ADK examples are the prior art. No third-party agent implementation
was copied. Google API calls have source URLs in comments at their call sites.

## Found, not fixed

- The contract guarantees evidence `uri`, but does not define the signed-URL
  decoration on agent GET responses. The agent preserves supplied additions
  verbatim and never signs or fabricates a URL. W1 must provide signed reads
  before clickable completion photos can be verified against a live server.
- Confirmations store role and revision only. Confirmer identity comes from
  successful audit events; seeded confirmations without audit have no known
  confirmer. The checklist reports an empty identity list in that case.
- The contract does not define shift boundaries. The eight-hour default and
  `PARALLAX_SHIFT_START` are presentation policy, not new server fields.
- Registration still needs review against the actual app's license, quota,
  regional access, IAM, operation completion and sharing. User identity
  propagation and model availability require a live smoke test after review.
- No live deployment, registration, Google model call or server integration
  was performed. The promise map remains unchanged; code alone does not verify
  the deployed Gemini Enterprise experience.
