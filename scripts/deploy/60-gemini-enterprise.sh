#!/usr/bin/env bash
# [billed: needs a Gemini Enterprise licence] Register the Agent Engine agent in an EXISTING Gemini Enterprise app
# by wrapping agent/register.py. The app itself is created by hand in the console (checklist).
# Required: APP_ID. ENGINE (full reasoningEngines name) or scripts/deploy/.state/engine from step 50.
set -euo pipefail
. "$(dirname "$0")/_lib.sh"
banner "60 gemini enterprise registration"
require_project
if [ -z "$APP_ID" ]; then
  if [ "$DRY_RUN" = "0" ]; then echo "Set APP_ID to the Gemini Enterprise app ID (console: Gemini Enterprise > Apps)." >&2; exit 2; fi
  APP_ID="your-app-id"
fi
ENGINE="${ENGINE:-}"
if [ -z "$ENGINE" ] && [ -f "$STATE_DIR/engine" ]; then ENGINE="$(cat "$STATE_DIR/engine")"; fi
if [ -z "$ENGINE" ]; then
  if [ "$DRY_RUN" = "0" ]; then echo "No ENGINE: run step 50 or export ENGINE=projects/.../reasoningEngines/ID" >&2; exit 2; fi
  ENGINE="projects/${PROJECT_ID}/locations/${AGENT_REGION}/reasoningEngines/ENGINE_ID"
fi
PN="$(project_number)"
# Discovery Engine service agent must be able to call the engine. It exists once the API is on and an app exists.
for role in roles/aiplatform.user roles/aiplatform.viewer; do
  run gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member "serviceAccount:service-${PN}@gcp-sa-discoveryengine.iam.gserviceaccount.com" --role "$role" --condition=None
done
( cd "$ROOT/agent" && run uv run python register.py --project "$PROJECT_ID" --app-id "$APP_ID" --location "$APP_LOCATION" --reasoning-engine "$ENGINE" )
say "verify"
( cd "$ROOT/agent" && run uv run python register.py --project "$PROJECT_ID" --app-id "$APP_ID" --location "$APP_LOCATION" --list )
note "Registration can return a long-running operation. Then share the agent in the app (console: Agents > your agent > Share). See DEPLOY.md."
