#!/usr/bin/env bash
# [stops billing] Delete what these scripts created. Does NOT delete the project, enable/disable APIs or billing.
# Needs DRY_RUN=0 AND CONFIRM_TEARDOWN=<PROJECT_ID>. Optional: REGISTRATION_ID (from register.py --list), ENGINE.
set -euo pipefail
. "$(dirname "$0")/_lib.sh"
banner "90 teardown"
require_project
if [ "$DRY_RUN" = "0" ] && [ "${CONFIRM_TEARDOWN:-}" != "$PROJECT_ID" ]; then
  echo "Refusing: set CONFIRM_TEARDOWN=$PROJECT_ID to confirm deleting data." >&2; exit 2
fi
ENGINE="${ENGINE:-}"
if [ -z "$ENGINE" ] && [ -f "$STATE_DIR/engine" ]; then ENGINE="$(cat "$STATE_DIR/engine")"; fi
ENGINE="${ENGINE:-projects/${PROJECT_ID}/locations/${AGENT_REGION}/reasoningEngines/ENGINE_ID}"

if [ -n "${APP_ID}" ] && [ -n "${REGISTRATION_ID:-}" ]; then
  ( cd "$ROOT/agent" && run uv run python register.py --project "$PROJECT_ID" --app-id "$APP_ID" --location "$APP_LOCATION" --delete "$REGISTRATION_ID" )
else note "skip registration delete (set APP_ID and REGISTRATION_ID from register.py --list)"; fi

if [ "$DRY_RUN" = "1" ]; then
  echo "+ curl -X DELETE -H 'Authorization: Bearer <gcloud access token>' https://${AGENT_REGION}-aiplatform.googleapis.com/v1/${ENGINE}?force=true"
else
  curl -fsS -X DELETE -H "Authorization: Bearer $(gcloud auth print-access-token)" \
    "https://${AGENT_REGION}-aiplatform.googleapis.com/v1/${ENGINE}?force=true"; echo
fi
run gcloud run services delete "$SERVICE" --region "$REGION" --project "$PROJECT_ID" --quiet || note "skipped (not found or already deleted)"
for id in session-secret crew-code admin-key gemini-api-key; do
  run gcloud secrets delete "$id" --project "$PROJECT_ID" --quiet || note "skipped (not found or already deleted)"
done
run gcloud storage rm -r "gs://$EVIDENCE_BUCKET" "gs://$STAGING_BUCKET" --project "$PROJECT_ID" || note "skipped (not found or already deleted)"
run gcloud firestore databases delete --database='(default)' --project "$PROJECT_ID" --quiet || note "skipped (not found or already deleted)"
for sa in "$RUN_SA" "$AGENT_SA"; do
  run gcloud iam service-accounts delete "$sa" --project "$PROJECT_ID" --quiet || note "skipped (not found or already deleted)"
done
note "Cloud Build leaves source tarballs in gs://${PROJECT_ID}_cloudbuild and images in Artifact Registry repo cloud-run-source-deploy; delete those too if you want zero storage:"
run gcloud artifacts repositories delete cloud-run-source-deploy --location "$REGION" --project "$PROJECT_ID" --quiet || note "skipped (not found or already deleted)"
note "Gemini Enterprise app and licences are cancelled by hand in the console."
