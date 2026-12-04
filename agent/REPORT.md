# W2 final report

Implemented the supervisor agent on `w2-enterprise-agent`, using this worktree.
No deployment, registration, model request or Google Cloud project API was run.
No promise was marked as verified in the deployed app.

## Files

- `parallax_supervisor/agent.py`: `root_agent`, Gemini Flash selection, evidence-first
  English/Hindi instructions, seven registered tools.
- `parallax_supervisor/tools.py`: typed API wrappers, every contract HoldCode,
  evidence and confirmer provenance, session-bound confirmation for all writes,
  and audit-based shift handover grouped by order.
- `parallax_supervisor/client.py`: Google-signed ID tokens, identity header,
  10-second timeouts, bounded GET retries, no POST retries, sanitized errors.
- `parallax_supervisor/models.py` and `__init__.py`: contract response models
  and the ADK package entry point.
- `deploy.py`: Agent Engine deployment with explicit runtime service account,
  existing staging bucket, relative source packaging and minimal scaling.
- `register.py`: documented v1alpha create, paginated list and delete against
  an existing app, with region validation and router description.
- `tests/`: offline HTTP, authorization, handover, SDK-shape and real ADK Runner
  integration tests. Fixtures contain no credentials or tokens.
- `pyproject.toml`, `uv.lock`, `.python-version`: Python 3.12 and locked dependencies.
- `README.md`: exact commands, IAM, configuration, local testing, cloud handoff
  and official documentation links. Ignore files exclude caches and key files.

## Verification

| Check | Result |
|---|---|
| `uv run pytest` | 76 tests passed, no skips or expected failures |
| Required `root_agent` import | Passed without cloud configuration |
| Ruff check and format check | Passed |
| Bandit, all default rules over application and scripts | Passed, no findings |
| `uv build` | Source archive and wheel built; archive contents inspected |
| Both script help commands | Passed without cloud calls |
| ADK tool declarations | All seven build using the installed ADK |
| SDK deployment arguments and serialization | Real installed signatures and AdkApp pickle checked with create/init mocked |
| Source secret scan and diff whitespace check | Passed; staging was blocked by the sandbox |

Two warnings come from Pydantic validators inside Google's installed SDKs.
They were left visible. The uv build warns that its local cache is inside the
source directory; an explicit source inclusion list and archive inspection
verify that no cache or virtual environment is shipped.

The standard Bandit entry point initially stalled while trying to write to
the sandbox-blocked Windows user cache. The completed scan points only the
entry-point cache at `.uv-cache/entrypoints`; no security rule was disabled.
Semgrep is not installed and was not run. Manual security review covered token
audience and origin confinement, user identity, confirmation binding, replay
behavior, unsafe paths, untrusted evidence text, and exception output.

## Design decisions

All domain writes go to the server. ADK session state holds only one pending
proposal, bound to the actor, action arguments and current evidence. A separate
current user message must explicitly confirm it. A model boolean, quoted
confirmation, missing context, wrong order, changed revision or changed
evidence cannot authorize a write. Return receives the same guard as closure
and expected-asset correction. A consumed proposal cannot replay after timeout.

The native ADK confirmation UI is avoided because the official documentation
lists VertexAiSessionService as unsupported. The installed ADK exposes
`ToolContext.user_id` and `user_content`; the former becomes `X-Parallax-User`.
If identity is unavailable the header explicitly uses
`gemini-enterprise-supervisor`. The real Runner test verifies identity and
pending-proposal persistence across user turns.

Handover counts verification only after both worker roles confirmed the same
asset at one revision. A part is reported installed only after successful
closure with a consumed reservation in this shift. Replayed old closures do
not become new installations. All audit events retain their success status.

## Official documentation used

- [ADK Python, Apache 2.0 prior art](https://github.com/google/adk-python)
- [ADK tool context](https://github.com/google/adk-python/blob/main/docs/guides/tools/tool_context/index.md)
- [ADK agent configuration](https://adk.dev/agents/llm-agents/)
- [ADK confirmation limitations](https://adk.dev/tools-custom/confirmation/)
- [Agent Engine create](https://docs.cloud.google.com/python/docs/reference/vertexai/latest/vertexai.agent_engines.AgentEngine#create)
- [Agent Engine ADK app](https://docs.cloud.google.com/python/docs/reference/vertexai/latest/vertexai.agent_engines.AdkApp)
- [Deployment and packaging](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/runtime/deploy-an-agent)
- [Enterprise registration guide](https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-adk-agent)
- [Registration create](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/create)
- [Registration list](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/list)
- [Registration delete](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1alpha/projects.locations.collections.engines.assistants.agents/delete)
- [Google ID tokens](https://google-auth.readthedocs.io/en/latest/reference/google.oauth2.id_token.html#google.oauth2.id_token.fetch_id_token)
- [Gemini 3.8 Flash](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-3-8-flash)

Google calls carry source URL comments. Context7 and the installed Google SDK
source were also consulted. No third-party agent implementation was copied.

## Open Gemini Enterprise registration questions

- Does the existing app have the required license, agent-creation quota and
  v1alpha API access? No project inspection was authorized by the brief.
- What is the app's actual multi-region, and is the reviewed Agent Engine
  region compatible? Both parent and endpoint host use the requested location.
- Will create/delete return a completed resource or a pending operation in
  this project? The script returns the API response without claiming completion.
- Are runtime invocation permissions and app sharing configured, and does the
  live invocation expose the expected supervisor identity to `ToolContext.user_id`?

## Found, not fixed

- The contract specifies evidence `uri` but no signed-URL field for agent GET
  responses. Supplied links survive unchanged; absent links are never invented.
- Seed confirmations without successful confirm audit events have no named
  confirmer. The checklist reports the identity as unavailable.
- No shift boundary is specified. Handover defaults to the preceding eight
  hours and accepts `PARALLAX_SHIFT_START` without changing server fields.
- Gemini 3.8 Flash is the documented default. Region-specific model access
  must be checked after review. `--model` allows the operator to select the
  latest available GA Flash if the requested model is unavailable.
- W1's server is absent from this baseline, so live server integration and
  signed-photo URL delivery remain unverified. Cloud deployment, registration,
  IAM changes, model usage and the interactive ADK web flow were not run.
- Git staging failed because the shared worktree metadata is outside this
  session's writable root. No commit was created. The exact failure was:
  `Unable to create 'C:/Users/Mohith S/Desktop/parallax/.git/worktrees/parallax-w2/index.lock': Permission denied`.
  Approvals are disabled in this session. All implementation files remain in
  the worktree, ready for review and commit.

## Commit handoff

Run from a terminal with access to the existing worktree's Git metadata:

```powershell
Set-Location 'C:\Users\Mohith S\Desktop\parallax-w2'
git add -- .gitignore agent
git diff --cached --check
git commit -m "Add evidence-led Gemini Enterprise supervisor agent"
```

This does not push or register anything.
