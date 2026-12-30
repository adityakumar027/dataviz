#!/usr/bin/env bash
# Fails when a PR title is not a Conventional Commit. A squash merge uses the
# PR title as the commit message, and release-please skips a commit it cannot
# parse, so the change would be released with no changelog entry.
#
# The types are the ones in release-please-config.json's changelog-sections.
# The title is never printed: a line that starts with `::` is a workflow command.
#
# Usage: PR_TITLE=<title> BYPASS=<true|false> pr-title.sh
set -euo pipefail

if [ "${BYPASS:-false}" = true ]; then
	echo "::notice::The no-changelog label is set, so the PR title is not checked. release-please may leave this change out of the changelog."
	exit 0
fi

# A panel changelog matches a scope case-sensitively, and the scopes it shows
# are lowercase. release-please never matches `feat(ECharts)`.
if [[ "${PR_TITLE:?PR_TITLE is not set}" =~ ^(feat|fix)\([^()]*[A-Z][^()]*\)!?: ]]; then
	echo "::error::The scope of a feat or fix PR title must be lowercase, so release-please can match it to a panel changelog. Write 'feat(echarts): ...', not 'feat(ECharts): ...'. Then squash-merge, which uses the PR title as the commit message. To leave the change out of the changelog on purpose, add the no-changelog label. See .github/actions/RELEASES.md."
	exit 1
fi

# The org Renovate config gives a security update a scope such as
# `security/medium/plugins`, which matches no panel changelog. renovate.json
# replaces it. Require the `deps` scope in case that stops working.
if [[ "${PR_TITLE:?PR_TITLE is not set}" =~ ^(feat|fix)\(security\/[^()]*\)!?: ]]; then
	echo "::error::The scope of a security dependency update is not in a panel changelog. Use 'fix(deps): update dependency ...' for a runtime dependency, or 'chore(deps): update dependency ...' for a dev dependency. Then squash-merge, which uses the PR title as the commit message. To leave the change out of the changelog on purpose, add the no-changelog label. See .github/actions/RELEASES.md."
	exit 1
fi

# feat and fix need a scope: a panel changelog shows only some scopes, so a
# feat or fix with no scope would be in no panel changelog.
pattern='^((feat|fix)\([^()]+\)|(docs|style|refactor|perf|test|build|ci|chore|revert)(\([^()]+\))?)!?: [^ ]'
if [[ "${PR_TITLE:?PR_TITLE is not set}" =~ $pattern ]]; then
	echo "The PR title is a Conventional Commit."
	exit 0
fi

echo "::error::The PR title is not a Conventional Commit, so release-please would leave this change out of the changelog. Rename the PR to 'type(scope): summary', for example 'fix(relations): keep the legend order'. Allowed types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert. A feat or fix title needs a scope, because a panel changelog shows only some scopes. Then squash-merge, which uses the PR title as the commit message. To leave the change out of the changelog on purpose, add the no-changelog label. See .github/actions/RELEASES.md."
exit 1
