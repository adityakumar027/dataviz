# Agent guidance

The Git root is above `plugins/`. Run pnpm, Turbo, and development Docker commands from `plugins/`.

## Every change

- Validate: `pnpm install --frozen-lockfile`, then `pnpm check`. When intentionally changing
  dependencies, use `pnpm install` and commit the lockfile update.
  For one package: `pnpm --filter <package-name> run test:ci`. Do not use watch-mode `test`.
- All packages use Jest. Preserve canvas snapshots and their documented review workflow.
- The clock and ECharts packages keep their own toolchains. Do not apply workspace Biome
  conventions to them. Read the package-local AGENTS.md before modifying ECharts.
- Turbo matches exact script names. A renamed script can silently stop checking a package.

## Read only when needed

- Writing or reviewing tests: [contribute/testing.md](contribute/testing.md).
- Changing CI: "GitHub Actions workflows" and "Testing CI changes locally" in DEVELOPING.md.
- Adding a package: "Adding a new plugin package" or "Adding a new shared package" in DEVELOPING.md.
- Importing a plugin: "Bringing a plugin into this monorepo" in DEVELOPING.md.
- Editing `src/plugin.json`: `.claude/commands/plugin-metadata.md`.
- Showing an image in a PR description, a comment or a review: step 7 of "Reviewing canvas snapshot changes" in
  `plugins/packages/@plugins/grafana-echarts/docs/agent-debugging.md`.
- Signing error: [Signed commits](CONTRIBUTING.md#signed-commits). Never disable signing.

## Git

- Before opening or retitling any PR, validate the exact proposed title with the base branch's
  [PR title check](.github/scripts/pr-title.sh). Use Conventional Commits. Both `feat` and `fix`
  require a lowercase scope. Set `title` to the proposed title and run this check
  from the Git root for a PR targeting `main`. Adjust the remote and branch for other targets.
  Fix any failure before submitting the title.

  ```bash
  set -o pipefail
  git fetch origin main &&
    git show origin/main:.github/scripts/pr-title.sh | PR_TITLE="$title" BYPASS=false bash
  ```

- Sign every commit with the contributor's configured identity.
- Get explicit approval before `git push` and before rewriting published history.
  A request to open a PR does not authorize a push.
- Report checks you skipped or could not run.
