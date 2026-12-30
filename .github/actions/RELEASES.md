# Plugin releases

**Status: implemented, not yet run.** `release-please.yml` runs on pushes to `main`; it needs the
prerequisites at the end of this file before its first real run. `grafana-relations-panel` and the Renderer
(`grafana-echarts-renderer`, see [The Renderer](#the-renderer)) are configured so far.

A release is a **GitHub release** with the signed plugin zip attached. A release of a `grafana-echarts` panel
also has the panel spec, `<plugin id>-<version>.spec.json`: a JSON Schema of the panel JSON for that version (see
[Panel specs](../../plugins/packages/@plugins/grafana-echarts/docs/renderer.md#panel-specs)).
A `grafana-relations-panel` release is
also **published to the dev and ops catalogs and deployed** to every dev and ops stack, by the `publish` job of
the same run (see [Publishing to dev or ops](#publishing-to-dev-or-ops)). Merging the release PR is the only
approval. Prod is never published automatically. The first plugin to release this way is `grafana-relations-panel`.

![How a release and a dev publish run](release-flow.png)

The diagram's source is [release-flow.dot](release-flow.dot) (also rendered as [SVG](release-flow.svg)); the
command to re-render it is at the top of that file.

## How a release happens

1. A PR with a conventional title (`feat(relations): …`, `fix(relations): …`) is squash-merged to `main`.
2. `release-please.yml` opens or updates that plugin's **release PR**, e.g.
   `chore(main): release grafana-relations-panel 0.2.0`, with the version bump and the new CHANGELOG
   entries.
3. Approving and merging the release PR creates the tag `grafana-relations-panel/v0.2.0` and a **draft**
   GitHub release, with that CHANGELOG section as its notes.
4. The same workflow builds the plugin from the tag, signs it, packages
   `grafana-relations-panel-0.2.0.zip` with checksums, validates it, writes
   `grafana-relations-panel-0.2.0.spec.json`, attests the provenance of the zip and the spec, and attaches the
   files to the draft.
5. After the build passes, the `publish` job calls `cd.yml` with the release tag: it publishes the version to the
   dev and ops catalogs and starts the Grafana Cloud rollout to dev and ops (see below).
6. The `attach` job publishes the release, once every file is uploaded. Merging the release PR is the only
   approval.

**The PR title decides the changelog.** A squash merge uses the PR title as the commit message, and
release-please skips a commit that is not a Conventional Commit: the change is still released, but with no
changelog entry and no version bump. So:

- `pr-title.yml` fails a PR whose title is not `type(scope): summary`. The types are the ones in
  `release-please-config.json`; only `feat` and `fix` show in the changelog. A panel changelog shows only
  some scopes (see [One config for each plugin](#one-config-for-each-plugin)), so a `feat` or `fix` title
  with no scope fails too. The other types can have no scope.
- **Always squash-merge.** "Create a merge commit" puts `Merge pull request #N from …` on `main`, which
  release-please cannot read, even when the title is valid (#299 was merged that way).
- To leave a change out of the changelog on purpose, add the `no-changelog` label. The check then passes with
  a notice, and the label stays visible on the PR.

**Never publish a draft by hand.** This repo has GitHub's
[immutable releases](https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/immutable-releases)
on: a published release takes no more files, and its tag name can never be used again, even after the
release is deleted. A draft published before the `attach` job uploads its files stays empty for good
(`grafana-echarts-renderer/v0.2.1` and `grafana-relations-panel/v0.2.0` are such releases). `release-guard.yml` fails when someone publishes a release with no files.
It cannot undo the publish; the fix is to release the next version (a `Release-As: x.y.z` footer, below).

**A plugin or Renderer draft that stays after its run ended** means the build or the upload failed. What to do depends on the
age of the run:

- **Up to 30 days after the run started:** re-run the failed jobs of that run. The `attach` job uploads the
  files and publishes the release.
- **After 30 days:** GitHub no longer re-runs the run, and a manual run of `release-please.yml` does not
  attach to a release that exists. Delete the draft release, keep its tag (release-please finds the previous
  version by it), and release the next version with a `Release-As: x.y.z` footer. That version then has a
  tag and a CHANGELOG entry but no GitHub release. For `grafana-relations-panel`, the catalogs can already
  have it: the `publish` job waits for the build, not for the upload.

**Latest and pre-release.** The workflow sets both, because nobody publishes by hand:

- **Latest:** only `grafana-relations-panel` releases. GitHub makes each newly published release the
  repository's "Latest" unless told otherwise, so `releases/latest` would move between unrelated products.
  The `attach` job publishes every other release with `--latest=false` (the `LATEST` value of its
  "Publish the release" step). To find the newest Renderer release, list the `grafana-echarts-renderer/v*`
  tags; do not use `releases/latest`.
- **Pre-release:** no release. The publish step does not change it, so a release keeps what release-please
  gave it. To mark the 0.x versions of a package as pre-releases, set `"prerelease": true` on that package
  in `release-please-config.json`. GitHub does not let a pre-release be "Latest", so do not set it on the
  package whose releases are "Latest".

**One plugin or all of them:** every plugin gets its own release PR. Merge one to release that plugin;
merge several, or all of the open ones, to release them together. A plugin with no releasable changes can
be forced with a `Release-As: x.y.z` footer on a commit that changes a file that counts for it.

Only `feat` and `fix` commits (and breaking changes) open a release PR and appear in its notes. `chore`, `ci`,
`docs`, `perf` and the other types are hidden in `release-please-config.json`: release-please opens a release
for any commit whose type has a visible changelog section.

## Versions and tags

Each plugin's version is the `version` in **its own `package.json`**, which its build writes into
`plugin.json` (`%VERSION%`), the usual plugin convention. Tags are `<plugin-id>/v<version>`, the same
`<name>/v<version>` form `grafana/plugin-ci-workflows` uses for its own releases.

`grafana-echarts` publishes two plugins, so the relations panel has a `package.json` of its own in
`src/modules/relations/`, next to its own `CHANGELOG.md`. It carries the panel's version and no dependencies.
It is a workspace package only so that `cd.yml` can install the workspace from its directory (see
DEVELOPING.md). The app keeps the echarts package's `package.json`.

### One config for each plugin

release-please gives each changed file to one package of a config: the package with the longest path that
contains the file. The standalone panels of `grafana-echarts` compile the same shared code (`src/lib`,
`src/editor`, `src/types.ts`), so in one config only one of them could get a change there. release-please
has no option to add paths to a package.

So each of these panels has its own config and manifest, and `release-please.yml` runs release-please once
for each config:

| release | config | manifest |
|---|---|---|
| `grafana-echarts-renderer` | `release-please-config.json` | `.release-please-manifest.json` |
| `grafana-relations-panel` | `release-please-config.relations.json` | `.release-please-manifest.relations.json` |
| `piechart` | `release-please-config.part-to-whole.json` | `.release-please-manifest.part-to-whole.json` |

- **The package of a panel config is the `grafana-echarts` directory**, and `exclude-paths` removes the
  directories the panel does not compile: the other modules, the Renderer, the tests and the docs. A `feat`
  or `fix` in shared code then counts for each panel, with no extra file to touch. A commit is removed only
  when all its files in the package are in excluded directories.
- **`exclude-paths` cannot separate the chart types.** The chart code in `src/lib` is not in one directory
  for each chart type, and each panel build compiles most of it, so `exclude-paths` cannot make `src/lib`
  smaller. Files in the package directory (`package.json`, the compose files) and `scripts` (it has
  `standalone.mjs`, which builds the panels) cannot be excluded. So almost every `feat` and `fix` in
  `grafana-echarts` passes the path filter of both panels.
- **The commit scope decides what a panel changelog shows.** In a panel config, `changelog-sections` has a
  `feat` and a `fix` entry with a `scope` for each scope the panel shows, then a hidden `feat` and `fix`
  entry for all other scopes:

  | panel | scopes |
  |---|---|
  | `grafana-relations-panel` | `relations`, `echarts`, `build`, `deps` |
  | `grafana-echartsparttowhole-panel` | `parttowhole`, `part-to-whole`, `pie`, `echarts`, `build`, `deps` |

  The scope must be the same text, with the same case. A commit with another scope (`fix(gauge)`) is not in
  the panel changelog, and commits of only such scopes open no release PR. So give a change in shared code
  that a panel ships the scope `echarts`, not the scope of the chart type it was made for; a change to the
  standalone build tooling that both panels ship uses the scope `build`. The scopes are lowercase, and
  `.github/scripts/pr-title.sh` rejects a `feat` or `fix` title with an uppercase scope. `deps` is the
  scope that Renovate gives to an update of a runtime dependency (`fix(deps): ...`). An update of a dev
  dependency uses `chore(deps): ...`, which the panel changelogs hide. Four limits:
  - The org Renovate config forces the title `fix(security/<severity>/<path>): ...` on a security update.
    That scope is not in the list. Two rules in `renovate.json` replace it with `fix(deps)` for a package in
    `dependencies` and `chore(deps)` for all others, including a pnpm override. If a title still has a
    `security/` scope, `.github/scripts/pr-title.sh` rejects it: change the PR title before the merge.
  - A breaking change (`!` or a `BREAKING CHANGE` footer) is in the changelog with any scope.
  - The version bump still counts every commit that passes the path filter. A `feat(gauge)` and a
    `fix(relations)` together give a minor version, with only the fix in the changelog.
  - `scope` is an option of the changelog preset that release-please uses
    (`conventional-changelog-conventionalcommits`). It is not in the release-please JSON schema, so an
    editor can show a warning for it.
- **A new directory in `src/modules` must go into the `exclude-paths` of both panel configs.** Without it,
  each `feat` and `fix` of that module opens a release PR for both panels.
- **`release-type` is `simple`,** because the `node` type would write the version into the app's
  `package.json`. `changelog-path` and `extra-files` point at the panel's `CHANGELOG.md` and `package.json`
  in `src/modules/<panel>`. release-please logs that `version.txt` does not exist; that is expected.
- **Each panel config has its own `label` and `release-label`.** release-please opens no release PR while a
  merged release PR still has its pending label. With one shared label, the merged release PR of one panel
  would stop the release PRs of the others for that run.
- **`changelog-sections` is a copy in each config,** apart from the entries with a `scope` and the `hidden`
  flag. `.github/tests/release-matrix.test.ts` fails when the entries without a scope differ, when a scope
  has a `feat` entry and no `fix` entry, or when two configs have the same label. The first entry that
  matches a commit wins, so in a panel config the `feat` and `fix` entries with no scope must be hidden and
  must come after the scoped entries. The test fails when they are not.
- **A release-please run that fails does not stop the others.** Each run has `continue-on-error`, so the
  releases that the other runs created are still built, attached and published. The `release-please-result`
  job then fails the workflow. Fix the cause, then start a new run of `release-please.yml` on `main`, or wait
  for the next push to `main`. Do not use "Re-run all jobs": a release of that run is not reported again, so
  its build does not run.
- The lockfile (`plugins/pnpm-lock.yaml`) is outside the package, so a change only there opens no panel
  release PR.

**No release PR opens for a panel.** Check these in order:

1. The commit on `main` is a `feat` or a `fix`, and it was squash-merged.
2. The commit scope is one of the scopes of that panel (see the table above).
3. The commit changes a file in `grafana-echarts` that is not in the `exclude-paths` of that panel's config.
4. No merged release PR of that panel still has its pending label (`autorelease: pending relations`,
   `autorelease: pending part-to-whole`). The next run of `release-please.yml` tags it and changes the label.

## What it reuses

As much as possible comes from `grafana/plugin-ci-workflows`, which uses release-please for its own
releases and recommends it to plugin repos. Where its pieces assume one plugin per repo, they are copied
into local actions with the same interface plus only what the monorepo needs, so they can be upstreamed:

| local action | from plugin-ci-workflows | adds |
|---|---|---|
| `release-please` | `actions/plugins/release-please` | inputs for the GitHub App and config files; all of release-please's outputs as one JSON output; no checkout |
| `plugin-package` | `actions/internal/plugins/package` (sign + zip) | universal zip only (no backends here); `@grafana/sign-plugin` from the workspace lockfile, not `npx` |
| `plugin-validator` | the validator step in `ci.yml` | packaged as an action, with the same image, arguments and default config; `source-version` for a plugin whose version is not in its source `package.json` (relations) |

It also reuses this repo's `discover-plugins`, `setup-workspace` and `scripts/build-target.sh`, which checks
that the built `plugin.json` carries the tagged version. `scripts/release-matrix.sh` matches each released
package to its build target: a package's `component` in its release-please config is its plugin id (or
the id of a `plugin-ci.json` release, for the Renderer). The
draft release and its notes come from release-please. Attaching the files uses `softprops/action-gh-release`,
as `cd.yml`'s GitHub release job does; it keeps release-please's notes and the draft state. The next step
publishes the release with `gh release edit --draft=false`, and refuses if the release has no files.

**Adding a plugin:** a plugin that compiles shared code of another release gets a config and a manifest of
its own (see [One config for each plugin](#one-config-for-each-plugin)): copy a panel config, change the
`component`, the paths, the labels and `exclude-paths`, and add a release-please step and the config to
`CONFIG` in `release-please.yml`, in the same position. A plugin with a package directory of its own needs a
package entry (`release-type: node`, `component` = the plugin id), its current version in the manifest, and a
`CHANGELOG.md` next to its `package.json`; it can share one config with other such plugins. If the new plugin
is a new package directory, also add that directory to the `exclude-paths` of the Renderer package (`.`).
Without it, each `feat` and `fix` of the new plugin opens a Renderer release.

## The Renderer

The Renderer of `grafana-echarts` (`docs/renderer.md` in that package) is an ES module, not a plugin. It is
released as `grafana-echarts-renderer`, with tags like `grafana-echarts-renderer/v0.1.0`, so that
grafana/mcp-grafana can pin a version and download it. The release assets are the files of `dist-renderer/`.
The release is not signed, not zipped and not validated as a plugin, and it is not published to a catalog.

**Version.** `src/renderer/version.txt` holds the version. release-please writes it in the release PR
(`release-type: simple`), and the build puts it in the bundle, the manifest and the built `package.json`.
The changelog is `src/renderer/CHANGELOG.md`.

**Which commits count.** The Renderer bundles `src/renderer`, `src/lib` and every module in `src/modules`,
and it changes with the lockfile. One package directory cannot cover all of that. So its release-please package is the repo root, `.`, which gets every commit, and
`exclude-paths` removes the directories that cannot change the bundle. This has two results:

- A change in `src/lib` or in `src/modules/relations` counts for the Renderer with no extra file to touch.
- A commit is removed only when all its files are in excluded directories. A `feat` or `fix` of an excluded
  package that also changes a file outside the list, for example `plugins/pnpm-lock.yaml` for a new
  dependency, still opens a Renderer release. That release has a bundle that differs only in its version.
  This is accepted, because a missed release is worse than an extra one.
- A file in the repo root cannot be excluded: `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, `DEVELOPING.md`, `README.md`, `renovate.json` and the
  release-please files. A CI change usually changes `DEVELOPING.md` too, so a `feat(CI)` or `fix(CI)` commit
  usually opens a Renderer release PR. Leave that PR open until a change of the bundle arrives.

`exclude-paths` entries are directories, relative to the repo root. A file cannot be excluded.
`bump-minor-pre-major` is set, so before `1.0.0` a breaking change in any package that counts bumps the minor version, not the major one.

**Build.** The package declares the release in its `plugin-ci.json` (`releases`, see the Plugin CI section of
[README.md](README.md)). The `build-artifact` job runs its `script`, `check:renderer`, at the tagged commit
with `EXPECT_VERSION` set to the tag version. The script builds the bundle and fails if the manifest has
another version, or if `dist-renderer/` does not have exactly the release files. The job then attests the
provenance of each file, and the `attach` job uploads them to the draft release and publishes it.

**Root outputs.** release-please-action gives the outputs of the root package with no path prefix
(`tag_name`, `sha`, `version`), and the outputs of every other package as `<path>--tag_name`.
`scripts/release-matrix.sh` reads both forms, and fails if a released package has no tag.

**Peer ranges.** The App gives the peer packages, so a changed range can break a consumer.
`scripts/peer-range-notes.sh` compares the `peerDependencies` of the build with those of the previous
Renderer tag, and the `attach` job appends each changed range to the release notes. With no previous
Renderer tag, the note lists every peer. The baseline tag below is a previous tag, so with it the first
release names only the ranges that changed since that tag, or has no note. The full list is always in the
`package.json` of the release. If the `attach` job runs again, it appends the note again: remove the copy
from the release notes.

**Baseline tag.** release-please finds the previous release of a package by its tag. With no
`grafana-echarts-renderer/v*` tag, the first release notes list every `feat` and `fix` since `bootstrap-sha`.
To start the notes from a known commit, a maintainer pushes the tag `grafana-echarts-renderer/v0.0.1` on a
commit of `main` before the first run of this configuration. It needs no GitHub release.

**Use a release.** `docs/renderer.md` in the echarts package gives the commands to download a release and
to check its attestation and hash. A draft release is visible only with write access, so a consumer can
download it after the `attach` job publishes it.

## The npm package

Before enabling automation, manually publish `@grafana/table@0.1.0` and verify that `bootstrap-sha` in
`release-please-config.table.json` matches the successful npm publish run’s commit. If it differs, update
it before merging so the first release PR excludes changes already shipped in 0.1.0.

The `table` job in `release-please.yml` handles `@grafana/table` separately from the plugin and Renderer
build matrix. Its Node strategy reads `release-please-config.table.json` and `.release-please-manifest.table.json`.
A releasable change under `plugins/packages/@grafana/table` (for example, a `fix(table)` or `feat(table)`
commit) opens or updates a release PR with the package version, changelog and manifest.

Merging the release PR creates a tag such as `grafana-table/v0.1.1`. Leave the GitHub release in draft.
The public artifact is the npm package. The `publish-table` job starts `npm-publish.yml` on `main` with that
tag. Check the separate **npm publish** run for the result. A successful dispatch only means GitHub
accepted the request.

The npm workflow checks that the tag belongs to the history of main and the package version matches it.
It tests, type-checks, builds and packs that commit, checks both entry points, then publishes with provenance.
npm provenance records `GITHUB_SHA` (the tip of `main` at dispatch), which can differ from the tagged
commit used to build the package if `main` has advanced.

If dispatch or publication fails, check npm first. If the version is still unpublished, retry with the same tag:

```bash
gh workflow run npm-publish.yml --repo grafana/dataviz --ref main -f package=@grafana/table -f tag=grafana-table/v0.1.1
```

An empty tag selects the version on main. Reserve live runs without a tag for manual version bumps.
If npm already has the version, verify the registry artifact and provenance before taking any further action.
A correction requires a new version.

To preview the package on main, run:

```bash
gh workflow run npm-publish.yml --repo grafana/dataviz --ref main -f package=@grafana/table -f dry_run=true
```

Add the same tag input as above to preview a release. The dry run builds and validates the tarball,
then invokes npm offline with an empty cache so it also works for published versions. It cannot verify
OIDC permissions, version availability or provenance. Without `dry_run=true` the workflow publishes.

`@grafana/viz-ui` has its own Release Please config and manifest (`viz-ui` suffix).
The initial release is `0.1.0`. Preview with
`gh workflow run npm-publish.yml --ref main -f package=@grafana/viz-ui -f dry_run=true`.
Merging the release PR dispatches publication from `grafana-viz-ui/v0.1.0`.
Live runs require a matching tag. Only a successful live publish confirms npm trust.

The renderer uses the existing `grafana-echarts-renderer/vX.Y.Z` tag and `src/renderer/version.txt`.
After release assets are attached, the workflow dispatches npm publication. A failed attach job
can block dispatch even if another package failed. Check the renderer assets and registry before
retrying with `-f package=@grafana/viz-renderer -f tag=grafana-echarts-renderer/vX.Y.Z`.
Only a dry run can omit the renderer tag. The private contract files remain in `dist-renderer/`.
The npm workflow packs only `dist-renderer-npm/`. It compares the tarball file list with that
directory and checks each export target in the package manifest.

To onboard a package, configure its trusted publisher as below. Add the package to the
allowlist in `.github/scripts/npm-release.sh`. Define the release tag prefix,
workspace, package directory and required files. Adapt the build and version lookup for generated
packages. Test the packed artifact and run a preview before enabling release dispatch. Pass both
`package` and `tag` from Release Please. Every dispatch must supply the exact package name.

**There is no npm token.** The job logs in with its GitHub OIDC token
([npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers)). npm accepts the token because the
package has a trusted publisher that names this repo, the workflow file name and the environment. A trusted
publisher cannot be changed. If the workflow file or the environment gets a new name, delete the trusted
publisher on npmjs.com and add a new one.

**The job publishes, with no approval step on npmjs.com.** npm also has
[staged publishing](https://docs.npmjs.com/staged-publishing), where a maintainer approves each version with
two-factor authentication. It does not fit here: the only maintainer of the package is the shared bot
account, so each approval would need its login. The approvals are on GitHub: a PR changes the version, and
only `main` can deploy to the `npm-publish` environment.

**The published `package.json` is not the one in the repo.** In the repo, `exports` and `types` point at
`src/`, so the workspace packages compile the source and need no build. `publishConfig` has the same fields
for `dist/`, and `pnpm pack` writes them into the tarball. `npm publish` in the package directory does not
do this and publishes paths that the tarball does not have. Always pack with pnpm.

**Setup, one time:**

1. On GitHub, add the environment `npm-publish` and let only the branch `main` deploy to it.
2. On npmjs.com, in the settings of the package, add a trusted publisher for GitHub Actions: organization
   `grafana`, repository `dataviz`, workflow filename `npm-publish.yml`, environment `npm-publish`. Allow
   `npm publish`. Do not allow `npm dist-tag`. All fields are case-sensitive, and npm does not check them
   until the first run.
3. Start the workflow in the next 2 days. A new trusted publisher that has no successful publish in that
   time expires, and then you must delete it and add it again.
4. Keep "Publishing access" of the package at "Require two-factor authentication and disallow tokens".

## Publishing to dev or ops

Every release does this for dev and ops automatically (`release-please.yml`, `publish` job). It passes the tag
as `cd.yml`'s `branch` with a `release-reference-regex` matching it, so `cd.yml` publishes the exact tagged
commit with no `+<commit>` suffix, even if `main` has moved on. If that job fails, re-run it from the Actions
run; don't re-publish `main` by hand while the catalog already has that version.

`plugin-publish.yml` publishes `grafana-relations-panel` to the **dev** or **ops** plugin catalog when run by
hand (**Actions → Publish plugin → Run workflow**, pick the catalog). Each catalog takes the same version
once, so publishing 0.1.1 to ops after dev is not a conflict. A new plugin needs a stub on grafana.com (prod)
first; `cd.yml` then creates the dev or ops stub itself. It calls `grafana/plugin-ci-workflows`' `cd.yml`, as
`grafana-canvas-panel` does: `cd.yml` builds, tests, signs and validates the plugin, uploads the zip to GCS
and publishes it. It creates no tag or GitHub release.

- **Publishing `main` deploys to Grafana Cloud.** The plugin is provisioned on every dev and ops stack.
  After the catalog publish, `cd.yml` starts Grafana's internal rollout (`trigger-argo`,
  `grafana-cloud-deployment-type: provisioned`), which moves dev and ops onto the new version with no
  further approval.
- **A branch publish only reaches the catalog.** The rollout is off for any ref but `main`, so a
  `<version>+<commit>` build never rolls out to every stack. Maintainers can try it on a single stack.

- **`cd.yml` is pinned to a tag, not a hash**, the one such `uses:` in this repo. `cd.yml` fails a caller
  that pins it to a hash, and the Google workload identity in [Credentials](#credentials) trusts it only at
  `main` or a semver tag. To bump it, change the `ci-cd-workflows/vX.Y.Z` tag and the commit noted above it.

- **From `main`** the catalog version is the one in `plugin.json`. Any other ref publishes
  `<version>+<commit>`, so a branch can be tried in dev before it merges. The catalog takes each version
  once: publishing `main` again without a version bump fails as a conflict.
- **`cd.yml` builds from a plugin directory** by running `lint`, `typecheck`, `test:ci` and `build` there and
  reading `dist/`. For relations that directory is `src/modules/relations`, whose `package.json` scripts pass
  the work to the echarts package, and whose `build` writes the standalone build directly into `dist/` there. It also
  carries the `packageManager` and `.nvmrc` that `cd.yml` reads, synced to the workspace root. Its
  `src/plugin.json` is a symlink to `../plugin.json`, because `cd.yml`'s catalog docs step reads that path and
  fails when it is missing. The app build leaves that `dist/`, `src/` and `package.json` out.
- **`cd.yml`'s plugin validator is off.** It compares the zip with the plugin directory's source, and that
  directory has only the delegating scripts, so it fails. Releases validate the same build against the echarts
  source instead.

## Design rules

- **The job that writes to the release builds nothing.** Building and signing run in a job that can only
  read the repo. A separate job holding `contents: write` only downloads that job's artifact, attaches
  it and publishes the release, the same split as the PR-comment jobs in Plugin CI.
- **The signing token comes from Vault**, the same secret `plugin-ci-workflows` uses, never from a repo
  secret. See [Credentials](#credentials).
- **Release PRs and tags are made with a GitHub App token**, as upstream's action does, so they trigger CI
  and their commits are signed, which the repo requires on every branch.

## Credentials

Every credential is short-lived and obtained through the job's GitHub OIDC token (`id-token: write`); there are
no repo secrets. Each login checks different claims of that token, which matters because **dataViz uses
GitHub's immutable OIDC subject**: its `sub` claim is `repo:grafana@7195757/dataViz@1301820546:…`, not
`repo:grafana/dataViz:…` (`gh api repos/grafana/dataViz/actions/oidc/customization/sub`).

The numbers in that subject are IDs, not secrets:

| part | meaning | check it with |
|---|---|---|
| `repo:` | fixed prefix for a repository subject | |
| `grafana@7195757` | org name `@` the `grafana` org's numeric ID | `gh api orgs/grafana --jq .id` |
| `dataViz@1301820546` | repo name `@` dataViz's numeric ID | `gh api repos/grafana/dataViz --jq .id` |
| `:…` | the rest, filled in per run, e.g. `ref:refs/heads/main` for a push to `main` | |

GitHub uses this format for repositories created, renamed or transferred after July 15, 2026
([immutable subject claims](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims)).
Names can be reused: a later repository with the same name would get the same `repo:grafana/dataViz:…`
subject, while IDs are never reused, so a binding on the IDs trusts only this repository. The GitHub App
grant is bound to `repo:grafana@7195757/dataViz@1301820546:*`; the trailing `*` does not widen it, because
the grant also requires `workflow_ref` (the workflow file on `main`) and `event_name`.

| credential | used by | obtained through | OIDC claims checked |
|---|---|---|---|
| GitHub App token (contents, pull-requests, issues write) | `release-please.yml`, release-please job: release PRs, tags, draft releases | `grafana/shared-workflows` `create-github-app-token` | `sub` (the immutable form), `workflow_ref` (`.github/workflows/release-please.yml` on `main`), `event_name` (`push`, `workflow_dispatch`) |
| Plugin signing token | `release-please.yml` build job (Sign and package); `plugin-publish.yml`, inside `cd.yml`'s CI | `grafana/shared-workflows` `get-vault-secrets`, shared by every `grafana` repo | `sub` matches `repo:grafana/*` or `repo:grafana@7195757/*` (both forms) |
| Catalog publish token | `plugin-publish.yml`, inside `cd.yml`'s publish job | same as the signing token | same as the signing token |
| Google credentials (GCS upload, dev and ops catalog APIs) | `plugin-publish.yml`, inside `cd.yml` | Google workload identity | `repository_owner` is `grafana`, and attributes such as `repository_id` and `job_workflow_ref`; not `sub` |
| `GITHUB_TOKEN`, `contents: write` | `release-please.yml` attach job (upload to the draft release, then publish it) | GitHub | none |
| `GITHUB_TOKEN`, `actions: write` | `release-please.yml`, publish-table and publish-viz-ui jobs (dispatch `npm-publish.yml`) | GitHub | none |
| npm login, to publish a version of `@grafana/table` or `@grafana/viz-ui` | `npm-publish.yml` | npm Trusted Publishing, see [The npm package](#the-npm-package) | the repository, the workflow file name and the environment, as the trusted publisher on npmjs.com has them |

Only the GitHub App token checks `sub` against a value set for this repo, so it is the only credential the
immutable subject affects. A token-step failure with `claim "sub" does not match any associated bound claim
values` means the grant's subject is missing or wrong; `role … could not be found` means the grant is not
applied yet.

## Before it can run

- **Squash merge**, with the PR title as the commit message, so each PR is one changelog entry.
- **The GitHub App grant** described under [Credentials](#credentials), bound to the immutable subject.
- **The GitHub App installed on this repo**, or the App token step fails even with the grant.
