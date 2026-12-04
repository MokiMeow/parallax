#!/usr/bin/env bash
# [billed on use] Deploy the ADK supervisor to Agent Engine by wrapping agent/deploy.py.
# Needs: ADC (gcloud auth application-default login), steps 10 to 40 done.
set -euo pipefail
. "$(dirname "$0")/_lib.sh"
banner "50 agent engine"
require_project
URL="$(service_url)"
mkdir -p "$STATE_DIR"
note "agent region: $AGENT_REGION (model access and Agent Engine); PARALLAX_URL=$URL"
if [ "$DRY_RUN" = "1" ]; then
  echo "+ ( cd $ROOT/agent && PARALLAX_URL=$URL uv run python deploy.py --project $PROJECT_ID --region $AGENT_REGION --staging-bucket gs://$STAGING_BUCKET --service-account $AGENT_SA )  > $STATE_DIR/engine"
  note "deploy.py prints the reasoning engine resource name; this script saves it for step 60."
  exit 0
fi
out="$( cd "$ROOT/agent" && PARALLAX_URL="$URL" uv run python deploy.py \
  --project "$PROJECT_ID" --region "$AGENT_REGION" \
  --staging-bucket "gs://$STAGING_BUCKET" --service-account "$AGENT_SA" | tail -1 )"
case "$out" in projects/*/locations/*/reasoningEngines/*) ;; *) echo "Unexpected deploy output: $out" >&2; exit 1 ;; esac
printf '%s\n' "$out" > "$STATE_DIR/engine"
echo "engine: $out"
