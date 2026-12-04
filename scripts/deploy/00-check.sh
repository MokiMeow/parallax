#!/usr/bin/env bash
# [free] Read-only checks. Safe to run any time; it never changes anything.
set -euo pipefail
. "$(dirname "$0")/_lib.sh"
banner "00 check tools, auth, project, billing (read-only)"

for tool in gcloud node npm uv curl; do
  if command -v "$tool" >/dev/null 2>&1; then note "ok   $tool: $(command -v "$tool")"; else note "MISSING $tool"; fi
done

if ! command -v gcloud >/dev/null 2>&1; then note "Install the Google Cloud CLI, then re-run."; exit 0; fi
note "gcloud: $(ro gcloud --version | head -1 || true)"
acct="$(ro gcloud auth list --filter=status:ACTIVE --format='value(account)' || true)"
if [ -n "$acct" ]; then note "ok   active gcloud account: $acct"; else note "NOT LOGGED IN: run gcloud auth login"; fi
cur="$(ro gcloud config get-value project || true)"
note "gcloud default project: ${cur:-<unset>} (this runbook uses PROJECT_ID=$PROJECT_ID)"
if [ "$PROJECT_ID" = "your-project-id" ]; then note "PROJECT_ID not set yet. Export it, then re-run for billing status."; exit 0; fi
if ro gcloud projects describe "$PROJECT_ID" --format='value(projectId)' >/dev/null; then note "ok   project $PROJECT_ID is visible"; else note "project $PROJECT_ID not found or no access"; fi
billing="$(ro gcloud billing projects describe "$PROJECT_ID" --format='value(billingEnabled)' || true)"
case "$billing" in
  True) note "ok   billing is ENABLED" ;;
  False) note "billing is NOT enabled: do checklist step 1 by hand" ;;
  *) note "billing status unknown (needs billing.resourceAssociations.list or the API is off)" ;;
esac
if ro gcloud auth application-default print-access-token >/dev/null; then note "ok   application-default credentials exist (needed by deploy.py and register.py)"; else note "no ADC: run gcloud auth application-default login before step 50"; fi
