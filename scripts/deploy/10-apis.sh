#!/usr/bin/env bash
# [free] Enable the APIs, create the two service accounts, grant project roles. Idempotent.
set -euo pipefail
. "$(dirname "$0")/_lib.sh"
banner "10 enable APIs"
require_project
run gcloud services enable \
  run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com storage.googleapis.com secretmanager.googleapis.com \
  aiplatform.googleapis.com cloudresourcemanager.googleapis.com iam.googleapis.com \
  iamcredentials.googleapis.com discoveryengine.googleapis.com \
  --project "$PROJECT_ID"

# Service accounts: runtime for Cloud Run, and a separate one for the Agent Engine agent.
# The server only accepts agent calls whose ID token email equals AGENT_SA (AGENT_SA_EMAIL).
for pair in "${RUN_SA_NAME}:Parallax Cloud Run runtime" "${AGENT_SA_NAME}:Parallax supervisor agent"; do
  name="${pair%%:*}"; display="${pair#*:}"
  if ! probe gcloud iam service-accounts describe "${name}@${PROJECT_ID}.iam.gserviceaccount.com" --project "$PROJECT_ID"; then
    run gcloud iam service-accounts create "$name" --display-name "$display" --project "$PROJECT_ID"
  else note "service account $name exists"; fi
done
# Agent runtime may call Gemini on Vertex AI.
run gcloud projects add-iam-policy-binding "$PROJECT_ID" --member "serviceAccount:${AGENT_SA}" \
  --role roles/aiplatform.user --condition=None
# Cloud Run runtime: Firestore, and Vertex AI when LIVE_BACKEND=vertex.
run gcloud projects add-iam-policy-binding "$PROJECT_ID" --member "serviceAccount:${RUN_SA}" \
  --role roles/datastore.user --condition=None
run gcloud projects add-iam-policy-binding "$PROJECT_ID" --member "serviceAccount:${RUN_SA}" \
  --role roles/aiplatform.user --condition=None
note "New service accounts can take a minute to propagate; if the next step says 'does not exist', wait and retry."
