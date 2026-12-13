#!/usr/bin/env bash
# Merge gate (docs/PROJECT_WORKFLOW.md "Token budget"): refuses unless, at merge
# time, the PR head equals the reviewed SHA, all 18 required check-runs exist on
# that SHA and every latest run concluded "success", and GitHub reports it
# mergeable. Usage: scripts/safe-merge.sh <pr-number> <reviewed-40-hex-sha>
set -euo pipefail
REPO=repos/manmenex/medical-equipment-pool
# The 18 required check names (docs/PROJECT_WORKFLOW.md step 4); change both together.
REQUIRED_NAMES=$(cat <<'NAMES'
Alembic migration upgrade validation
Backend production Docker image (build + runtime smoke test)
Backend tests (PostgreSQL)
Backend tests (PostgreSQL) shard 0/3
Backend tests (PostgreSQL) shard 1/3
Backend tests (PostgreSQL) shard 2/3
Backend tests (non-PostgreSQL)
Backend tests (non-PostgreSQL) shard 0/5
Backend tests (non-PostgreSQL) shard 1/5
Backend tests (non-PostgreSQL) shard 2/5
Backend tests (non-PostgreSQL) shard 3/5
Backend tests (non-PostgreSQL) shard 4/5
Dependency lock drift
Frontend build
Frontend image healthcheck (build + container health)
Offline browser drills (Playwright)
PowerShell script validation
git diff --check
NAMES
)
pr="${1:?pr number}"; sha="${2:?reviewed sha}"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "REFUSED: sha must be 40 lowercase hex"; exit 1; }
head=$(gh api "$REPO/pulls/$pr" --jq .head.sha)
[[ "$head" == "$sha" ]] || { echo "REFUSED: PR head $head != reviewed $sha"; exit 1; }
runs=$(gh api "$REPO/commits/$sha/check-runs?per_page=100&filter=latest")
total=$(jq .total_count <<<"$runs")
bad=$(jq -r '.check_runs[] | select(.conclusion != "success") | "\(.status)/\(.conclusion) \(.name)"' <<<"$runs")
[[ "$total" -le 100 ]] || { echo "REFUSED: $total check-runs (>100, cannot see all)"; exit 1; }
missing=$(comm -23 <(sort <<<"$REQUIRED_NAMES") <(jq -r '.check_runs[] | select(.conclusion == "success") | .name' <<<"$runs" | sort -u))
[[ -z "$missing" ]] || { echo "REFUSED: required checks missing or not green:"; echo "$missing"; exit 1; }
[[ -z "$bad" ]] || { echo "REFUSED: not all green:"; echo "$bad"; exit 1; }
state=$(gh api "$REPO/pulls/$pr" --jq .mergeable_state)
[[ "$state" == "clean" ]] || { echo "REFUSED: mergeable_state=$state"; exit 1; }
gh api -X PUT "$REPO/pulls/$pr/merge" -f merge_method=squash -f sha="$sha" --jq '"MERGED " + .sha'
