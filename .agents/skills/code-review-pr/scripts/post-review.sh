#!/usr/bin/env bash
# Post a review payload (see references/publishing.md) with the checks the reference mandates:
# the head is re-checked, the payload is sanity-checked, the anchors are verified after the post.
# usage: post-review.sh <owner/repo> <pr-number> <payload.json>          # post for real
#        post-review.sh <owner/repo> <pr-number> <payload.json> --check  # validate only, post nothing
# The payload file is left on disk; delete it yourself after a successful post.
set -euo pipefail

check=0; args=()
for a in "$@"; do
  if [ "$a" = "--check" ]; then check=1; else args+=("$a"); fi
done
[ "${#args[@]}" -eq 3 ] || { echo "usage: $0 <owner/repo> <pr-number> <payload.json> [--check]" >&2; exit 2; }
repo=${args[0]} pr=${args[1]} payload=${args[2]}

[ -f "$payload" ] || { echo "no payload file: $payload" >&2; exit 2; }

head=$(gh pr view "$pr" --repo "$repo" --json headRefOid --jq .headRefOid)
want=$(jq -r '.commit_id // ""' "$payload")
[ -n "$want" ] || { echo "payload has no commit_id" >&2; exit 1; }
[ "$want" = "$head" ] || { echo "payload is anchored to $want but the head is $head — refresh the payload" >&2; exit 1; }

event=$(jq -r '.event // "COMMENT"' "$payload")
case "$event" in COMMENT|REQUEST_CHANGES|APPROVE) ;; *) echo "bad event: $event" >&2; exit 1;; esac
body=$(jq -r '.body // ""' "$payload")
[ -n "$body" ] || echo "note: the summary body is empty" >&2

count=$(jq '.comments | length' "$payload")
[ "$count" -ge 1 ] || { echo "payload has no comments" >&2; exit 1; }
jq -e 'all(.comments[]; ((.path | length) > 0) and ((.body | length) > 0) and ((.line | type) == "number"))' "$payload" >/dev/null \
  || { echo "a comment is missing path, body or a numeric line" >&2; exit 1; }

if [ "$check" = 1 ]; then echo "ok: $count comment(s) for $head, event $event — nothing posted"; exit 0; fi

review=$(gh api "repos/$repo/pulls/$pr/reviews" --method POST --input "$payload")
rid=$(printf '%s' "$review" | jq '.id')
url=$(printf '%s' "$review" | jq -r '.html_url')
echo "review $rid $url"

# $rid reaches jq via --argjson, not the shell
# shellcheck disable=SC2016
anchors=$(gh api "repos/$repo/pulls/$pr/comments?per_page=100" --paginate \
  | jq -r --argjson rid "$rid" '.[] | select(.pull_request_review_id == $rid) | [(.line // -1), .path] | @tsv' \
  | sort -k2)
echo "--- anchors on the head (must show a line for every one of the $count comments):"
printf '%s\n' "$anchors"
found=$(printf '%s\n' "$anchors" | awk -F '\t' '$1 != -1 { c++ } END { print c + 0 }')
[ "$found" -eq "$count" ] || { echo "anchored $found of $count — some comments lost their line" >&2; exit 1; }
echo "all $count comments anchored. Delete the payload file when done."
