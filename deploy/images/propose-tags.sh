#!/usr/bin/env bash
set -euo pipefail

revision=${GITHUB_SHA:?GITHUB_SHA is required}
branch="gitops/images-$revision"
ref="refs/heads/$branch"

pr_count=$(gh pr list --base main --state all --head "$branch" --json number --jq length)
if [[ "$pr_count" != 0 ]]; then
  exit 0
fi
if [[ $(git rev-parse HEAD) != "$revision" ]]; then
  printf '%s\n' 'Expected the source revision to be checked out.' >&2
  exit 1
fi

node deploy/images/update-tags.mjs "$revision"
git diff --check
git add -- deploy/k8s/kustomization.yaml
expected_tree=$(git write-tree)
if [[ "$expected_tree" == "$(git rev-parse "$revision^{tree}")" ]]; then
  exit 0
fi

if git ls-remote --exit-code --heads origin "$ref" >/dev/null; then
  git fetch --no-tags origin "$ref"
  if [[ $(git rev-list --parents -n 1 FETCH_HEAD) != "$(git rev-parse FETCH_HEAD) $revision" ||
        $(git rev-parse 'FETCH_HEAD^{tree}') != "$expected_tree" ]]; then
    printf 'Existing branch %s contains unexpected changes.\n' "$branch" >&2
    exit 1
  fi
else
  status=$?
  if [[ "$status" != 2 ]]; then
    exit "$status"
  fi
  git -c user.name="github-actions[bot]" \
    -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
    commit -m "chore(deploy): update images to $revision" -- deploy/k8s/kustomization.yaml
  git push origin "HEAD:$ref"
fi

gh pr create --head "$branch" --base main \
  --title "chore(deploy): update Tourist images" \
  --body "Use the four GHCR images built from $revision. Merging updates the Argo CD application."
