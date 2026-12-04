#!/usr/bin/env bash
# [free tier: 6 active secret versions] Create secrets in Secret Manager.
# Values come from env vars or a silent prompt, never from files in the repo.
#   SESSION_SECRET  random, generated if unset
#   CREW_CODE       the join code crews type on the phone
#   ADMIN_KEY       demo/admin key (reset + supervisor web actions)
#   GEMINI_API_KEY  only when LIVE_BACKEND=apikey
set -euo pipefail
. "$(dirname "$0")/_lib.sh"
banner "20 secrets"
require_project

value_for() { # name, generate(0/1)
  local name="$1" gen="$2" v="${!1:-}"
  if [ -z "$v" ] && [ "$DRY_RUN" = "0" ]; then
    if [ "$gen" = "1" ]; then v="$(openssl rand -hex 32)"
    else read -r -s -p "Enter $name (input hidden): " v; echo >&2; fi
  fi
  [ "$DRY_RUN" = "0" ] && [ -z "$v" ] && { echo "$name is empty" >&2; exit 2; }
  printf '%s' "$v"
}

put_secret() { # env name, secret id, generate
  local env_name="$1" id="$2" gen="$3"
  if ! probe gcloud secrets describe "$id" --project "$PROJECT_ID"; then
    run gcloud secrets create "$id" --replication-policy=automatic --project "$PROJECT_ID"
  else note "secret $id exists, adding a new version only if a value is supplied"; fi
  if [ "$DRY_RUN" = "1" ]; then
    echo "+ printf %s \"\$$env_name\" | gcloud secrets versions add $id --data-file=- --project $PROJECT_ID"
  else
    local v; v="$(value_for "$env_name" "$gen")"
    printf '%s' "$v" | gcloud secrets versions add "$id" --data-file=- --project "$PROJECT_ID"
  fi
  run gcloud secrets add-iam-policy-binding "$id" --project "$PROJECT_ID" \
    --member "serviceAccount:${RUN_SA}" --role roles/secretmanager.secretAccessor
}

put_secret SESSION_SECRET session-secret 1
put_secret CREW_CODE crew-code 0
put_secret ADMIN_KEY admin-key 0
if [ "$LIVE_BACKEND" = "apikey" ]; then put_secret GEMINI_API_KEY gemini-api-key 0; else note "LIVE_BACKEND=$LIVE_BACKEND: no Gemini API key secret needed (Vertex uses the service account)"; fi
