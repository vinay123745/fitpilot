#!/usr/bin/env bash
# Deploys Calros's server functions to Supabase from this repo, after the tests pass.
#   bash supabase/deploy.sh            all functions
#   bash supabase/deploy.sh chat       just one
# Needs: Node.js 22 and the Supabase CLI (https://supabase.com/docs/guides/cli). Run `supabase login` once first: it
# signs you in through the browser, so no key is ever stored in this repo. Secrets (AI keys etc.) are set separately in
# the dashboard (see DEPLOY.md) and aren't touched by this script.
# Database changes are NOT pushed from here: run new files from supabase/migrations/ in the dashboard's SQL editor
# (see DEPLOY.md, "Database changes").
set -euo pipefail
cd "$(dirname "$0")/.."
REF="${SUPABASE_PROJECT_REF:-lymvxofheywgxrtdqmzu}"
ALL=(ai chat verify-purchase weekly-summary)
FNS=("${@:-${ALL[@]}}")

command -v supabase >/dev/null || { echo "Install the Supabase CLI first: https://supabase.com/docs/guides/cli"; exit 1; }

echo "== 1. Tests"
(cd tests/coach && npm ci --no-audit --no-fund --silent && npm test)

echo "== 2. Deploying: ${FNS[*]} to project $REF"
for f in "${FNS[@]}"; do
  [ -d "supabase/functions/$f" ] || { echo "No function called $f"; exit 1; }
  # weekly-summary is started by the database's scheduled job, not by a signed-in person, so it has no login check
  if [ "$f" = "weekly-summary" ]; then jwt="--no-verify-jwt"; else jwt=""; fi
  supabase functions deploy "$f" --project-ref "$REF" --use-api $jwt
done

echo "== 3. Done. Check: Supabase dashboard > Edge Functions > each function > Logs (no errors after a few minutes of use)."
