#!/usr/bin/env bash
# [billed on use] Build from the repo Dockerfile and deploy to Cloud Run.
# Flags that matter:
#   --timeout 3600        Live voice sockets are HTTP requests; the default 300 s would cut them.
#   --session-affinity    reconnects go back to the same instance, best effort.
#   --max-instances 1     the order bus (SSE, Live relay fan-out) lives in process memory.
#   --allow-unauthenticated  the web app is public; the server checks its own sessions and agent ID tokens.
set -euo pipefail
. "$(dirname "$0")/_lib.sh"
banner "40 cloud run"
require_project
MIN_INSTANCES="${MIN_INSTANCES:-0}"   # set 1 only for the demo window to avoid cold starts
URL="$(service_url)"

ENVV="REPO=firestore,GOOGLE_CLOUD_PROJECT=${PROJECT_ID},EVIDENCE_BUCKET=${EVIDENCE_BUCKET},LIVE_BACKEND=${LIVE_BACKEND},LIVE_LOCATION=${LIVE_LOCATION:-us-central1},MODEL_LOCATION=${MODEL_LOCATION:-global},SERVICE_URL=${URL},AGENT_SA_EMAIL=${AGENT_SA},DEMO_PUBLIC_RESET=1,LIVE_VOICE=${LIVE_VOICE:-Aoede}"
SECRETS="SESSION_SECRET=session-secret:latest,CREW_CODE=crew-code:latest,ADMIN_KEY=admin-key:latest"
if [ "$LIVE_BACKEND" = "apikey" ]; then SECRETS="${SECRETS},GEMINI_API_KEY=gemini-api-key:latest"; fi

( cd "$ROOT" && run gcloud run deploy "$SERVICE" --source . --region "$REGION" --project "$PROJECT_ID" \
  --service-account "$RUN_SA" --allow-unauthenticated --port 8080 \
  --cpu 1 --memory 1Gi --concurrency 80 --timeout 3600 --session-affinity \
  --min-instances "$MIN_INSTANCES" --max-instances 1 \
  --set-env-vars "$ENVV" --set-secrets "$SECRETS" )

say "verify"
if [ "$DRY_RUN" = "0" ]; then
  actual="$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT_ID" --format='value(status.url)')"
  echo "service url: $actual"
  [ "$actual" = "$URL" ] || echo "WARNING: URL differs from SERVICE_URL ($URL). Agent ID-token audience must equal SERVICE_URL; re-run with SERVICE_URL_OVERRIDE=$actual." >&2
  curl -fsS "$actual/api/health"; echo
else
  note "would then: curl -fsS ${URL}/api/health   (expects {\"ok\":true})"
fi
