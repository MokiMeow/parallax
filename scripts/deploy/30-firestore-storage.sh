#!/usr/bin/env bash
# [billed on use, free tier covers a demo] Firestore (native mode) and two Cloud Storage buckets.
set -euo pipefail
. "$(dirname "$0")/_lib.sh"
banner "30 firestore + storage"
require_project

if ! probe gcloud firestore databases describe --database='(default)' --project "$PROJECT_ID"; then
  run gcloud firestore databases create --database='(default)' --location "$REGION" --type firestore-native --project "$PROJECT_ID"
else note "Firestore (default) exists"; fi

make_bucket() {
  local b="$1"
  if ! probe gcloud storage buckets describe "gs://$b" --project "$PROJECT_ID"; then
    run gcloud storage buckets create "gs://$b" --location "$REGION" --uniform-bucket-level-access \
      --public-access-prevention --project "$PROJECT_ID"
  else note "bucket $b exists"; fi
}
make_bucket "$EVIDENCE_BUCKET"
make_bucket "$STAGING_BUCKET"
# Photos are demo evidence: delete after 14 days to cap storage cost.
if [ "$DRY_RUN" = "1" ]; then
  echo "+ gcloud storage buckets update gs://$EVIDENCE_BUCKET --lifecycle-file=<generated: delete age 14 days>"
else
  lc="$(mktemp)"; printf '{"rule":[{"action":{"type":"Delete"},"condition":{"age":14}}]}' > "$lc"
  gcloud storage buckets update "gs://$EVIDENCE_BUCKET" --lifecycle-file="$lc"; rm -f "$lc"
fi

# Server writes photos and reads them back through signed URLs.
run gcloud storage buckets add-iam-policy-binding "gs://$EVIDENCE_BUCKET" \
  --member "serviceAccount:${RUN_SA}" --role roles/storage.objectUser
# V4 signed URLs on Cloud Run have no private key: the runtime account signs through IAM,
# so it needs Token Creator on itself.
run gcloud iam service-accounts add-iam-policy-binding "$RUN_SA" --project "$PROJECT_ID" \
  --member "serviceAccount:${RUN_SA}" --role roles/iam.serviceAccountTokenCreator
