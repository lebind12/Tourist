#!/bin/sh
# Run on the worker's host, from any Tourist worktree.
set -eu

worktree=$(git rev-parse --show-toplevel)
primary=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
skill=.agents/skills/poteto-mode/SKILL.md
for root in "$worktree" "$primary"; do
  if [ -r "$root/$skill" ]; then
    printf '작업 전에 다음 poteto-mode 지침을 읽고 배정된 역할과 범위에 맞게 적용한다.\n%s\n' "$root/$skill"
    printf '%s\n\n' 'Tourist의 워커 순서, TDD, 읽기 전용 검토와 사용자 승인 규칙을 우선한다. Orca의 Task·Dispatch 및 보고 지침을 따른다.'
    cat
    exit 0
  fi
done
printf 'Tourist의 poteto-mode 지침을 읽을 수 없음: %s, %s\n' "$worktree/$skill" "$primary/$skill" >&2
exit 1
