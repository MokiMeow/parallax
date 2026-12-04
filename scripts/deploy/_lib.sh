#!/usr/bin/env bash
# Shared helpers. Sourced by the numbered scripts, never run directly.
# DRY_RUN=1 (default) only prints commands. Real changes need DRY_RUN=0 explicitly.

DRY_RUN="${DRY_RUN:-1}"
PROJECT_ID="${PROJECT_ID:-your-project-id}"
REGION="${REGION:-asia-south1}"              # Cloud Run, Firestore, buckets, Secret Manager
AGENT_REGION="${AGENT_REGION:-us-central1}"  # Agent Engine runtime + Gemini model location
SERVICE="${SERVICE:-parallax}"
RUN_SA_NAME="${RUN_SA_NAME:-parallax-run}"
AGENT_SA_NAME="${AGENT_SA_NAME:-parallax-agent}"
EVIDENCE_BUCKET="${EVIDENCE_BUCKET:-${PROJECT_ID}-parallax-evidence}"
STAGING_BUCKET="${STAGING_BUCKET:-${PROJECT_ID}-parallax-staging}"
LIVE_BACKEND="${LIVE_BACKEND:-vertex}"        # vertex or apikey
APP_ID="${APP_ID:-}"                          # Gemini Enterprise app ID (created by hand)
APP_LOCATION="${APP_LOCATION:-global}"        # global, us or eu
RUN_SA="${RUN_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
AGENT_SA="${AGENT_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE_DIR="${ROOT}/scripts/deploy/.state"

case "$DRY_RUN" in
  0|1) ;;
  *) echo "DRY_RUN must be 0 or 1" >&2; exit 2 ;;
esac

say()  { printf '\n== %s\n' "$*"; }
note() { printf '   %s\n' "$*"; }

# Print a command. In dry run stop there; otherwise execute it.
run() {
  printf '+ '; printf '%q ' "$@"; printf '\n'
  if [ "$DRY_RUN" = "0" ]; then "$@"; fi
}

# Read-only probe: returns 1 (absent) in dry run so the plan always shows the create step.
probe() {
  if [ "$DRY_RUN" = "1" ]; then printf '# would check: '; printf '%q ' "$@"; printf '\n'; return 1; fi
  "$@" >/dev/null 2>&1
}

# Read-only command that always runs (used only by 00-check.sh and lookups).
ro() { "$@" 2>/dev/null; }

require_project() {
  if [ "$PROJECT_ID" = "your-project-id" ] && [ "$DRY_RUN" = "0" ]; then
    echo "Set PROJECT_ID to your real project ID before DRY_RUN=0." >&2; exit 2
  fi
}

project_number() {
  if [ "$DRY_RUN" = "1" ]; then echo "PROJECT_NUMBER"; return; fi
  gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)'
}

service_url() { echo "${SERVICE_URL_OVERRIDE:-https://${SERVICE}-$(project_number).${REGION}.run.app}"; }

banner() {
  say "$1  (DRY_RUN=$DRY_RUN, project=$PROJECT_ID, region=$REGION)"
  if [ "$DRY_RUN" = "1" ]; then note "Dry run: nothing is created, enabled, deployed or billed."; fi
}
