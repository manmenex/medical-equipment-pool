#!/usr/bin/env bash
# Merge gate (docs/PROJECT_WORKFLOW.md "Token budget"): refuses unless, at merge
# time, the PR head equals the reviewed SHA, all 18 required check-runs exist on
# that SHA and every latest run concluded "success", and GitHub reports it
# mergeable. Usage: scripts/safe-merge.sh <pr-number> <reviewed-40-hex-sha>
set -euo pipefail
REPO=repos/manmenex/medical-equipment-pool
REQUIRED=18
pr="${1:?pr number}"; sha="${2:?reviewed sha}"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "REFUSED: sha must be 40 lowercase hex"; exit 1; }
head=$(gh api "$REPO/pulls/$pr" --jq .head.sha)
[[ "$head" == "$sha" ]] || { echo "REFUSED: PR head $head != reviewed $sha"; exit 1; }
runs=$(gh api "$REPO/commits/$sha/check-runs?per_page=100&filter=latest")
total=$(jq .total_count <<<"$runs")
bad=$(jq -r '.check_runs[] | select(.conclusion != "success") | "\(.status)/\(.conclusion) \(.name)"' <<<"$runs")
[[ "$total" -ge "$REQUIRED" ]] || { echo "REFUSED: only $total check-runs (need $REQUIRED)"; exit 1; }
[[ -z "$bad" ]] || { echo "REFUSED: not all green:"; echo "$bad"; exit 1; }
state=$(gh api "$REPO/pulls/$pr" --jq .mergeable_state)
[[ "$state" == "clean" ]] || { echo "REFUSED: mergeable_state=$state"; exit 1; }
gh api -X PUT "$REPO/pulls/$pr/merge" -f merge_method=squash -f sha="$sha" --jq '"MERGED " + .sha'
