#!/usr/bin/env bash
# Resolve GitHub PR review threads whose first comment id is given, then show every thread's final state.
# usage: resolve-threads.sh <owner/repo> <pr-number> <comment-id>...
#        resolve-threads.sh <owner/repo> <pr-number> --list
# A reply that says "Resolved" does not resolve the thread; only this GraphQL mutation does.
# Twin copy lives in the other review skill's scripts/ — keep both in step.
# shortcut: only the first 50 review threads are seen — a review round never has more.
set -euo pipefail

[ "$#" -ge 2 ] || { echo "usage: $0 <owner/repo> <pr-number> <comment-id>... | --list" >&2; exit 2; }
repo=$1 pr=$2; shift 2
list=0; ids=()
for a in "$@"; do
  if [ "$a" = "--list" ]; then list=1; else ids+=("$a"); fi
done
if [ "$list" = 0 ] && [ "${#ids[@]}" -eq 0 ]; then echo "no comment ids given (or pass --list)" >&2; exit 2; fi
owner=${repo%%/*}; name=${repo#*/}

query=$(printf 'query { repository(owner: "%s", name: "%s") { pullRequest(number: %s) { reviewThreads(first: 50) {
  nodes { id isResolved comments(first: 1) { nodes { databaseId } } } } } } }' "$owner" "$name" "$pr")
states() {
  # TSV: threadId <tab> true|false <tab> firstCommentDatabaseId
  gh api graphql -f query="$query" \
    --jq '.data.repository.pullRequest.reviewThreads.nodes[] | [.id, .isResolved, .comments.nodes[0].databaseId] | @tsv'
}
# The thread a comment id belongs to: "<threadId>\t<isResolved>", or empty.
thread_of() { printf '%s\n' "$1" | awk -F '\t' -v id="$2" '$3 == id { print $1 "\t" $2 }'; }

if [ "$list" = 1 ]; then
  printf '%s\n' "$(states)" | awk -F '\t' '{ print ($2 == "true" ? "resolved" : "open") "\t" $3 }'
  exit 0
fi

rc=0
for cid in "${ids[@]}"; do
  row=$(thread_of "$(states)" "$cid")
  if [ -z "$row" ]; then
    echo "$cid: no thread starts with this comment id; known ids:" >&2
    printf '%s\n' "$(states)" | awk -F '\t' '{ print "  " $3 }' >&2
    rc=1; continue
  fi
  tid=${row%%$'\t'*}
  if [ "${row#*$'\t'}" = true ]; then echo "$cid: already resolved"; continue; fi
  if gh api graphql -f query="mutation { resolveReviewThread(input: {threadId: \"$tid\"}) { thread { isResolved } } }" \
    --jq '.data.resolveReviewThread.thread.isResolved' >/dev/null; then
    echo "$cid: resolved"
  else
    echo "$cid: resolve mutation failed" >&2; rc=1
  fi
done

echo "--- final states:"
printf '%s\n' "$(states)" | awk -F '\t' '{ print ($2 == "true" ? "resolved" : "OPEN") "\t" $3 }'
# Trust the re-query, not the mutation output: fail if a requested thread is still open.
for cid in "${ids[@]}"; do
  row=$(thread_of "$(states)" "$cid")
  if [ -z "$row" ] || [ "${row#*$'\t'}" != true ]; then echo "$cid: still open after resolving" >&2; rc=1; fi
done
exit "$rc"
