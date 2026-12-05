# Deploying Parallax to Google Cloud and Gemini Enterprise

Runbook from zero to a working deployment. Nothing here has been run against a real project: it was written and dry-run on 4 Dec 2026 without billing. Treat "expected output" lines as what the docs say, and report any difference.

Scripts live in `scripts/deploy/`. Each one prints commands only (`DRY_RUN=1`, the default). A real run needs `DRY_RUN=0` explicitly.

```bash
export PROJECT_ID=your-project-id      # required
export REGION=asia-south1              # Cloud Run, Firestore, buckets, secrets
export AGENT_REGION=us-central1        # Agent Engine and Gemini model location
export LIVE_BACKEND=vertex             # or apikey (needs GEMINI_API_KEY secret)
export APP_ID=your-gemini-enterprise-app-id   # step 60 only
```

## Checklist: what you must do by hand

1. [ ] Link a billing account to the project (console: Billing > Account management). Cloud Run, Cloud Build, Firestore, Vertex AI and Secret Manager need it. Nothing in this runbook can do it for you.
2. [ ] Pick or create the project and set `PROJECT_ID`. Note: your gcloud default project is already set to a name; check it matches with `scripts/deploy/00-check.sh`.
3. [ ] `gcloud auth login` and `gcloud auth application-default login` (deploy.py and register.py use ADC).
4. [ ] You need Owner (or Editor plus Project IAM Admin plus Service Account Admin) on the project. The deployer must be able to act as `parallax-agent` (Owner can).
5. [ ] Create the Gemini Enterprise app in the console (Gemini Enterprise > Apps > Create app, multi-region `global` unless you need `us` or `eu`). Copy its app ID into `APP_ID`. This needs the Discovery Engine API on (step 10) and usually a **Gemini Enterprise edition or 30-day trial**: Google lists Business (about $21 per seat), Standard and Plus (about $30 per seat) with 30-day trials. Confirm the current terms on the pricing page when you sign up.
6. [ ] Make sure your own user has a Gemini Enterprise licence in that app, and holds `roles/discoveryengine.agentspaceAdmin` (Gemini Enterprise Admin) for registration.
7. [ ] After registration: share the agent with users in the app (console: Agents > the agent > Share). The registration docs defer sharing to a separate page, so this is console-only here.
8. [ ] Decide yourself whether to spend: Gemini Enterprise seats and Vertex model tokens are the only real costs. Do not run step 60 until you accept the licence terms.
9. [ ] Approve outward actions: nothing in the scripts pushes to git or posts anywhere.

Registration quota warning (from the registration docs): each registration uses pooled daily quota `agents_tier_enterprise_regional`. Standard licences allow 1 creation per user per day, Plus 10, Frontline 0. A failed or deleted attempt may use your daily one, so get steps 10 to 50 working before trying step 60.

## Architecture in one paragraph

Cloud Run runs the Fastify server and the built web app on port 8080. State lives in Firestore (`REPO=firestore`), photos in a Cloud Storage bucket (`EVIDENCE_BUCKET`, read back through 15-minute signed URLs). Gemini Live runs through the server relay (`LIVE_BACKEND=vertex` uses the runtime service account, `apikey` uses `GEMINI_API_KEY`). The ADK supervisor agent runs on Vertex AI Agent Engine as service account `parallax-agent`, calls `/api/agent/*` with a Google ID token whose audience is the Cloud Run URL, and the server accepts it only if the token email equals `AGENT_SA_EMAIL` and `SERVICE_URL` matches the audience. Gemini Enterprise registers the Agent Engine resource so it shows in the app.

Server configuration, as read from `apps/server/src/config.ts` and `live/relay.ts`:

| Variable | Set by | Notes |
|---|---|---|
| `PORT` | Cloud Run | 8080, server binds 0.0.0.0 when `NODE_ENV=production` (set in Dockerfile) |
| `REPO` | 40 | `firestore` |
| `GOOGLE_CLOUD_PROJECT` | 40 | Cloud Run does not set it for you. Needed by Firestore and the Vertex client |
| `EVIDENCE_BUCKET` | 40 | without it photos stay in memory and vanish on restart |
| `SESSION_SECRET`, `CREW_CODE` | 20 (secrets) | server refuses to start in production without both |
| `ADMIN_KEY` | 20 (secret) | demo admin and supervisor web actions, reset route |
| `DEMO_PUBLIC_RESET` | 40 | `1` enables `POST /api/demo/reset` (the "Start fresh" button on `/try`). Unset or any other value returns 404. Limits: 2 per minute per IP and one reset per 30 s overall. Public demo only; remove it from the `ENVV` line for a private deployment |
| `LIVE_BACKEND`, `LIVE_LOCATION` | 40 | `vertex` with LIVE_LOCATION `us-central1` (gemini-3.8-live) and MODEL_LOCATION `global` (Flash, TTS, vision); each 404s in the other location, checked 5 Dec 2026, or `apikey` |
| `GEMINI_API_KEY` | 20 (secret, only for `apikey`) | |
| `SERVICE_URL` | 40 | exact ID-token audience, `https://SERVICE-PROJECT_NUMBER.REGION.run.app` |
| `AGENT_SA_EMAIL` | 40 | `parallax-agent@PROJECT_ID.iam.gserviceaccount.com` |
| `AGENT_DEV_TOKEN` | never in cloud | only works with `REPO=memory` and loopback, so it is useless and must stay unset here |

## Steps

Cost figures are rough and unverified against live billing. Prices change; check the linked pages.

### 0. Check (free)  `scripts/deploy/00-check.sh`
Read-only. Reports tools, active account, project, billing flag, ADC. Expect `ok billing is ENABLED` once checklist item 1 is done.

### 1. APIs, service accounts, project roles (free)  `10-apis.sh`
Run: `DRY_RUN=0 scripts/deploy/10-apis.sh`
Enables run, cloudbuild, artifactregistry, firestore, storage, secretmanager, aiplatform, cloudresourcemanager, iam, iamcredentials, discoveryengine. Creates `parallax-run` and `parallax-agent`. Grants `roles/datastore.user` and `roles/aiplatform.user` to the runtime account, `roles/aiplatform.user` to the agent account.
Expected: `Operation ... finished successfully`, then policy bindings printed.
Verify: `gcloud services list --enabled --project $PROJECT_ID | grep -c googleapis` and `gcloud iam service-accounts list --project $PROJECT_ID`.
Rollback: `90-teardown.sh` deletes the accounts; APIs are left on (enabling is free).
Docs: Agent Engine needs `aiplatform.googleapis.com` and `cloudresourcemanager.googleapis.com` (adk.dev deploy page).

### 2. Secrets (free tier covers it)  `20-secrets.sh`
Run: `export CREW_CODE=... ADMIN_KEY=...; DRY_RUN=0 scripts/deploy/20-secrets.sh`
Values come from env vars or a hidden prompt. `SESSION_SECRET` is generated with `openssl rand -hex 32` if unset. Never put values in a file in the repo. Grants `secretmanager.secretAccessor` per secret to `parallax-run`.
Verify: `gcloud secrets list --project $PROJECT_ID`.
Cost: Secret Manager gives 6 active versions free per month; 3 or 4 secrets fit.
Rollback: `gcloud secrets delete NAME`.

### 3. Firestore and Cloud Storage (billed on use, free tier covers a demo)  `30-firestore-storage.sh`
Creates Firestore native mode `(default)` in `asia-south1`, an evidence bucket (uniform access, public access prevention, 14-day delete lifecycle) and a staging bucket for Agent Engine. Grants `roles/storage.objectUser` on the evidence bucket to `parallax-run`, and Token Creator on itself so `getSignedUrl` can sign through IAM (Cloud Run has no private key; without this, photo links fail with a signBlob permission error).
Verify: `gcloud firestore databases describe --database='(default)'`, `gcloud storage buckets list --project $PROJECT_ID`.
Cost: Firestore free quota is about 1 GiB stored, 50k reads and 20k writes per day. Storage cost is cents. https://cloud.google.com/firestore/pricing https://cloud.google.com/storage/pricing
Rollback: `gcloud firestore databases delete`, `gcloud storage rm -r gs://BUCKET`. A Firestore database cannot be re-created with the same name for a short while after deletion.

### 4. Cloud Run (billed on use)  `40-cloud-run.sh`
Run: `DRY_RUN=0 scripts/deploy/40-cloud-run.sh` (takes about 3 to 6 minutes: Cloud Build then deploy).
Flags and why: `--source .` builds the root Dockerfile; `--timeout 3600` because Live voice sockets are HTTP requests with a 5 minute default that would cut sessions ([WebSockets](https://docs.cloud.google.com/run/docs/triggering/websockets), max 60 min); `--session-affinity` for best-effort reconnect to the same instance ([session affinity](https://docs.cloud.google.com/run/docs/configuring/session-affinity)); `--max-instances 1` because the order bus, SSE streams and Live relay are in-process memory and Cloud Run instances do not share data (the same WebSockets page says to use Redis or Firestore for multi-instance, which Parallax does not implement); `--allow-unauthenticated` because the web app is public and the server verifies sessions and agent tokens itself. Set `MIN_INSTANCES=1` for the filming window to avoid cold starts.
Expected: `Service URL: https://parallax-PROJECT_NUMBER.asia-south1.run.app`. The script compares it to the computed `SERVICE_URL`; if different, re-run with `SERVICE_URL_OVERRIDE=<actual>` and use the same value in step 5.
Verify: `curl https://.../api/health` returns `{"ok":true}`; open the URL; `/api/orders` returns the seeded orders; log in on `/field` with `CREW_CODE`; upload a photo and confirm a `gs://` URI appears in the order evidence.
Cost: free tier then per vCPU-second and GiB-second. `asia-south1` is believed to be a higher-priced tier; confirm on https://cloud.google.com/run/pricing. One instance, 1 vCPU, 1 GiB for a few active hours is well under a dollar. Open Live sockets keep an instance billed.
Rollback: `gcloud run services delete parallax --region $REGION`. Cloud Build also leaves an Artifact Registry repo `cloud-run-source-deploy` and a `${PROJECT_ID}_cloudbuild` bucket; teardown removes the repo.

### 5. Agent Engine (billed on use)  `50-agent-engine.sh`
Run: `DRY_RUN=0 scripts/deploy/50-agent-engine.sh` (5 to 10 minutes).
Wraps `agent/deploy.py` with `--project`, `--region $AGENT_REGION`, the staging bucket and `parallax-agent`, with `PARALLAX_URL` set to the Cloud Run URL (this is the ID-token audience and must equal the server's `SERVICE_URL` exactly, no trailing slash). The script saves the resource name `projects/.../reasoningEngines/ID` to `scripts/deploy/.state/engine`. Agent Engine reserved env names (`GOOGLE_CLOUD_PROJECT`, `PORT`, `K_SERVICE`, `GOOGLE_APPLICATION_CREDENTIALS`, `X_GOOGLE_*`) are not used by deploy.py.
Region: Agent Runtime lists `asia-south1` as supported ([locations](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/agent-locations)), but `gemini-3.8-flash` availability there was not verified, and the agent uses the runtime location for the model. The default is `us-central1`, which also matches `LIVE_LOCATION`. A `global` Gemini Enterprise app accepts any Agent Runtime region. If you change `AGENT_REGION` and the model call fails with 404, go back to `us-central1` or pass `--model` to deploy.py.
Verify: the resource name prints. Smoke test with ADC from `agent/`: `uv run adk web` locally is free of cloud deploys; for the deployed engine, call it from the console playground (Agent Platform > Runtime) and ask "list jobs". The server logs should show a `/api/agent/orders` request with 200. A 401 means audience or email mismatch (`SERVICE_URL`, `AGENT_SA_EMAIL`).
Cost: about $0.085 per vCPU-hour and $0.009 per GiB-hour while handling requests, idle time between prompts not billed, per the [Vertex AI pricing](https://cloud.google.com/vertex-ai/pricing) page (one alternate page also shows a free allowance; not confirmed). Plus model tokens. A few cents for a demo.
Rollback: `curl -X DELETE -H "Authorization: Bearer $(gcloud auth print-access-token)" "https://$AGENT_REGION-aiplatform.googleapis.com/v1/$ENGINE?force=true"` (teardown does this).

### 6. Gemini Enterprise registration (needs licence)  `60-gemini-enterprise.sh`
Prerequisite: checklist items 5 to 7.
Run: `APP_ID=... DRY_RUN=0 scripts/deploy/60-gemini-enterprise.sh`
First grants the Discovery Engine service agent `service-PROJECT_NUMBER@gcp-sa-discoveryengine.iam.gserviceaccount.com` the roles `aiplatform.user` and `aiplatform.viewer` (as README of the agent says). That account exists only after the API is enabled and an app exists; if the grant says the account does not exist, create the app (checklist 5) and retry. Then runs `agent/register.py`, which POSTs to `https://{global|us|eu}-discoveryengine.googleapis.com/v1alpha/projects/PROJECT/locations/LOC/collections/default_collection/engines/APP_ID/assistants/default_assistant/agents` with `adkAgentDefinition.provisionedReasoningEngine.reasoningEngine`, matching the [registration doc](https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-adk-agent). The equivalent console path is: app > Agents > Add agent > Custom agent via Agent Runtime > paste the resource path.
Expected: JSON with the agent `name` or a long-running operation. Then `--list` shows it.
Verify: open the Gemini Enterprise app as a licensed user, pick the agent, ask "Why is WO-1042 held?". Check that `/api/agent/orders` is hit and that the actor in the audit log shows `via: enterprise`. Note: the doc says ADK agents receive the user email from Gemini Enterprise; whether `ToolContext.user_id` carries it in a live run is untested (the agent falls back to `gemini-enterprise-supervisor`).
No OAuth authorization resource is needed: calls to Parallax use the service-account ID token, not user OAuth.
Cost: licence seats, see checklist 5.
Rollback: `register.py --list`, then `register.py --delete AGENT_ID` (the registration agent ID, not the engine ID).

### 9. Teardown  `90-teardown.sh`
`CONFIRM_TEARDOWN=$PROJECT_ID DRY_RUN=0 scripts/deploy/90-teardown.sh` (optionally `APP_ID` and `REGISTRATION_ID`). Deletes the Agent Engine, Cloud Run service, secrets, both buckets, Firestore, service accounts and the build repo. Does not delete the project, APIs or billing link. Cancel Gemini Enterprise trial/licences in the console. If you are leaving for good, also unlink billing.

## Minimum spend path (hackathon)

| Keep | Skip or defer |
|---|---|
| Steps 10, 20, 30, 40 (Cloud Run + Firestore + Storage). All inside free tiers except Cloud Build time and model tokens. Satisfies P20, P21, P22, P23. | Step 50 and 60 until you have a Gemini Enterprise trial, and only run them once. |
| `LIVE_BACKEND=apikey` with a free-tier Gemini key if you want zero Vertex token spend (a separate key; billing is still needed for Cloud Run) | Min instances above 0 except while filming |
| Supervisor demo via `adk web` locally (README "Run locally") as the video fallback, as `docs/submission/VIDEO.md` already allows | A second region, a load balancer, Memorystore, custom domain |

Do not claim P11 as verified or keep "Gemini Enterprise" in the LinkedIn stack line unless step 60 succeeded and the agent answered inside the app (the draft already says this).

## Estimated cost for a 2-day hackathon

| Item | Estimate |
|---|---|
| Cloud Run, Cloud Build, Artifact Registry | $0 to $1 |
| Firestore, Storage, Secret Manager | $0 |
| Gemini Live and Flash tokens during testing and filming | $1 to $10, driven by audio minutes |
| Agent Engine runtime | under $1 |
| Gemini Enterprise | $0 on a 30-day trial, otherwise about $21 to $30 per seat per month |
| Total | about $2 to $12 with a trial, plus a seat fee if no trial |

These are estimates, not billing data. Set a budget alert at $10 (console: Billing > Budgets) before step 40.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Server exits at start | `SESSION_SECRET` or `CREW_CODE` secret missing or not accessible to `parallax-run` |
| Photo upload works, link fails | Token Creator self-grant missing (step 3) |
| WebSocket drops at 5 minutes | `--timeout 3600` not applied |
| State differs between browsers | more than one instance; keep `--max-instances 1` |
| Agent gets 401 | `PARALLAX_URL` differs from `SERVICE_URL`, or token email not `AGENT_SA_EMAIL` |
| Registration 429 RESOURCE_EXHAUSTED | daily registration quota for your licence tier |
| Registration region error | app location `us` needs a `us-` region, `eu` needs `europe-` |
| Agent Engine deploy fails on service account | deployer lacks `iam.serviceAccountUser` on `parallax-agent` |

## Sources

- Register an ADK agent in Gemini Enterprise: https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-adk-agent
- Deploy an agent to Agent Runtime: https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/runtime/deploy-an-agent and https://adk.dev/deploy/agent-runtime/deploy/
- Agent locations: https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/agent-locations
- Cloud Run WebSockets: https://docs.cloud.google.com/run/docs/triggering/websockets
- Cloud Run session affinity: https://docs.cloud.google.com/run/docs/configuring/session-affinity
- Create a Gemini Enterprise app: https://docs.cloud.google.com/gemini/enterprise/docs/create-app
- Pricing: https://cloud.google.com/run/pricing, https://cloud.google.com/vertex-ai/pricing, https://cloud.google.com/gemini-enterprise

## Live deployment (5 Dec 2026)

- Project `parallax-gemini-2612`, region `asia-south1`, billing on the Google Cloud free trial credit.
- App: https://parallax-345817777316.asia-south1.run.app (health: `/api/health`).
- Supervisor agent: Agent Engine `projects/345817777316/locations/us-central1/reasoningEngines/3725584374922477568`, Gemini calls pinned to `global`.
- Gemini Enterprise: app `parallx_1796464016712` (free trial licence until 5 Jan 2027), agent "Parallax supervisor" registered, enabled and shared. Web app: https://vertexaisearch.cloud.google.com/home/cid/62e6063e-e784-4a5a-8462-3d8c5c4f5825
- Gemini Enterprise asks the user to allow the custom agent on first use ("Confirmation is required to execute the agent"); click Allow in the web app.
- "Use Google identity" for the whole project needs a Google Cloud Organization. This project belongs to a personal account with no organization, so the API returns FAILED_PRECONDITION; the licensed owner account can still use the app.
