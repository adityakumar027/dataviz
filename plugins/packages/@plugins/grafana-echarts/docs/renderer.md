# Renderer

The Renderer is one ES module that draws a viz spec with the panels of this package. A viz spec is a JSON document that holds one panel and the data of its queries. The App of [grafana/mcp-grafana](https://github.com/grafana/mcp-grafana) loads the Renderer in an MCP Apps sandbox iframe. That iframe has no network and no Grafana server.

The rules come from the viz contract 1.17.0, the `@grafana/viz-contract` npm package from [grafana/viz-contract](https://github.com/grafana/viz-contract). The package is a dependency in `package.json`, so `pnpm install` gets it. This repository has no copy of the contract. The source code is in `src/renderer/`.

The module declares all three optional controls in `optionalControls`. Their elements use `data-viz-control`.

## The module

The module has three exports. Their types are in `renderer-api.d.ts` of the contract package (`@grafana/viz-contract/renderer-api`).

| Export                      | Value                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `version`                   | The semver of the Renderer, from `src/renderer/version.txt`. A release PR changes it.    |
| `specVersions`              | The viz spec versions that the Renderer supports, from `src/renderer/specVersions.json`. |
| `render(el, spec, options)` | Draws `spec` into `el` and returns a handle at once.                                     |

`render` throws only if `el` is not an `HTMLElement`. A spec that is not correct gives the `error` state. The handle has `update(spec)`, `setRefreshed(id, ok, error)`, `setAnnotated(id, ok, error)` and `destroy()`. The App can give these callbacks in `options`:

- `onState` receives each new final state: `ready`, `no-data` or `error`, with the notices. The same state is in the `data-viz-state` and `data-viz-error` attributes of `el`.
- `onRefresh` receives a request when the user clicks Refresh, picks a time range, zooms, zooms out, pans, or clicks Reset time range. Each request has a new `id`. Two handles of the same Renderer module never give the same `id`. `setRefreshed` gives the result of the request with that `id`, and does nothing for the `id` of an older request. The Renderer shows Refresh and the time picker only when the App gives `onRefresh`.
- If the App gives `onMessage`, the pinned tooltip shows Ask in chat for the selected field. A click sends the series name, labels, query ID and point to the App. A message holds one field. For a point with more than one field, for example a candlestick, the message holds the first field of the tooltip. A state timeline tooltip that shows all the lanes has no Ask in chat. A point that has no value in the tooltip has none also, for example a node that shows only its edges.

Drag across the plot to zoom in. Double-click the plot or use the time picker to zoom out. Drag the time axis labels to pan. Pan sends one request when the drag ends. The Renderer ignores time range actions while a request runs.

Reset time range asks for the last pick in the time picker or the original query range. It keeps relative values such as `now-15m`. Without `onRefresh`, zoom and pan stay within the supplied data. Reset time range shows the full range again.

The user can hide, show and color the items of the legend. The Renderer keeps these legend overrides in memory until `destroy`, and draws each new viz spec with them (`renderer.34` to `renderer.37`). A legend override finds an item by its name, so it stays for a name that is not in the new data. The Renderer keeps what the user chose, not the difference to the viz spec, and it draws the legend overrides after the overrides of the viz spec, so they win whatever the order of those. It does not change the viz spec, and the App does not get it. A new `render` starts with none.

## Peers

The Renderer does not bundle React or the Grafana UI packages. The App gives them, and the bundle imports them with bare specifiers:

- `react` and `react-dom`
- `@grafana/ui`
- `@grafana/data`
- `@emotion/css`

The build writes a `package.json` next to the bundle. Its `peerDependencies` list these packages, with caret ranges of the versions in the package `package.json`. All other code is in the bundle, for example ECharts, rxjs and `@grafana/i18n`. The bundle has no `@grafana/runtime` module: the build replaces `src/lib/grafana/GrafanaPanelServices.tsx`, the only entry point of the panel code to it, with `src/renderer/GrafanaPanelServices.tsx`.

## Build

Run these commands in `plugins/packages/@plugins/grafana-echarts`. Install the workspace first with `pnpm install` in `plugins/`.

1. Run `pnpm run build:renderer`. Webpack writes `dist-renderer/renderer.js` and `renderer.js.LICENSE.txt`. Then `scripts/renderer-manifest.mjs` writes `renderer.manifest.json` and `package.json` next to them, and copies `renderer.d.ts` and `LICENSE`. Last, `scripts/renderer-icons.mjs` writes `icons.json`.
2. Run `pnpm run check:renderer`. The script builds the bundle again with webpack stats, and then makes sure that the bundle and the manifest obey the contract.

`dist-renderer/` has the seven files of a release, and no other file. A consumer needs no file from another place.

| File                      | Content                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `renderer.js`             | The bundle.                                                                         |
| `renderer.js.LICENSE.txt` | The license comments of the bundled packages. Webpack moves them out of the bundle. |
| `renderer.manifest.json`  | The manifest.                                                                       |
| `package.json`            | The `peerDependencies` and the version.                                             |
| `icons.json`              | The SVG of each icon. See Icons.                                                    |
| `renderer.d.ts`           | The types of the module: a copy of `renderer-api.d.ts` of the installed contract.   |
| `LICENSE`                 | The license of this package.                                                        |

The bundle is one file with no chunks, because the sandbox iframe cannot load a second file. `webpack.renderer.config.ts` is the webpack configuration. It does not extend `.config/webpack`, because that configuration makes an AMD plugin bundle.

The manifest has `version`, `sha256` (the hash of `renderer.js`), `contractVersion` and `specVersions`. `check:renderer` makes sure of these facts:

- The `sha256` of the manifest is the hash of the bundle.
- The fields of the manifest have the values of their sources.
- Each bare import is a peer, and the bundle has no copy of a peer.
- The bundle has no `eval` and no dynamic `import()`.
- The bundle has no `@grafana/runtime` module.
- `dist-renderer/` has each release file and no other file. `renderer.d.ts` and `LICENSE` are equal to their sources.
- If the environment variable `EXPECT_VERSION` is set, the manifest `version` is equal to it. The release workflow sets it to the version of the tag.

The script also reports the gzip size of the bundle. The contract constant `maxBundleGzipBytes` has no value yet, so the size does not fail the check. If the constant gets a value, the check fails when the bundle is larger. Use `node scripts/check-renderer-bundle.mjs --no-build` to check the files that are in `dist-renderer/` now. That mode skips the two checks that need the webpack stats.

### Icons

`@grafana/ui` `Icon` gets each SVG file from the network, and the sandbox blocks the request. So the App fills the icon cache of its `@grafana/ui` before it calls `render` (`renderer.15`), from `icons.json` (`delivery.9`). Grafana core does the same when it starts.

`icons.json` is a JSON object. A key is `<dir>/<name>`, for example `unicons/sync`. A value is the SVG content of the icon. `scripts/renderer-icons.mjs` writes it from these sources:

- `src/renderer/iconList.json`: the list of the keys. It is a checked-in list, not a scan of the code.
- The SVG files that `@grafana/ui` ships, in `dist/public/img/icons/`. The script reads these first.
- `src/renderer/icons/<dir>/<name>.svg`: copies of the icons that `@grafana/ui` does not ship, from the `svg/line` folder of the `@iconscout/unicons` package, version 4.0.1. That package is the source of the `unicons` icons of Grafana. Version 4.0.1 is the last version under Apache-2.0, the license of this repository. Version 4.0.2 and later use the IconScout Simple License, which does not agree with Apache-2.0.

The build fails if a listed icon has no SVG file. `renderer-icons.test.mjs` fails if a copy is an icon that `@grafana/ui` now ships, or is not in the list. Then delete the copy.

To add an icon:

1. Add its key to `src/renderer/iconList.json`.
2. If `@grafana/ui` does not ship it, copy the SVG file from `@iconscout/unicons@4.0.1` (`svg/line/<name>.svg`) to `src/renderer/icons/<dir>/<name>.svg`. Do not copy it from a later version. If version 4.0.1 does not have the icon, ask for a license decision before you add it.
3. Run `pnpm run test:renderer-sandbox`.

`check:renderer` makes sure that `icons.json` has the key and value shape of the contract (`delivery.9`). It also reports the gzip size of `icons.json` (`delivery.11`). The size never fails the check, and `maxBundleGzipBytes` does not include it.

## Releases

The `Release Please` workflow of the repository releases the Renderer as `grafana-echarts-renderer`. A release PR changes `src/renderer/version.txt` and `src/renderer/CHANGELOG.md`. When a maintainer merges it, the workflow makes the tag `grafana-echarts-renderer/v<version>` and a draft GitHub release. Then it runs `check:renderer` at the tag, and attaches the seven files of `dist-renderer/` to the release. `.github/actions/RELEASES.md` gives the design, and tells which commits open a release.

Do not change `version.txt` by hand. If a release must have a specified version, add a `Release-As: x.y.z` footer to a commit.

The release notes name each peer range that changed since the last release.

### Use a release

A consumer downloads a release with the GitHub CLI (`gh`). A draft release is visible only with write access, so a maintainer must publish the release first.

1. Download the files of the release into the `renderer` directory:

   ```bash
   gh release download grafana-echarts-renderer/v0.1.0 --repo grafana/dataViz --dir renderer
   ```

2. Make sure that the release workflow of this repository built `renderer.js`. The command checks the provenance attestation of the file, which is a signed record of the workflow run that built it:

   ```bash
   gh attestation verify renderer/renderer.js --repo grafana/dataViz --signer-workflow grafana/dataViz/.github/workflows/release-please.yml
   ```

3. Make sure that the hash of `renderer.js` is the `sha256` of the manifest:

   ```bash
   test "$(shasum -a 256 renderer/renderer.js | cut -d' ' -f1)" = "$(jq -r .sha256 renderer/renderer.manifest.json)"
   ```

Each release file has an attestation, so step 2 works for each of them.

## Tests

The Jest tests are in `src/renderer/`, and `pnpm run test:ci` runs them. They read the fixture sets from the installed contract package. A Renderer set is a fixture set that has a `state.json`. `conformance.integration.test.tsx` draws each Renderer set. It makes sure that the last `onState` value is equal to the `state.json` of the set.

The sandbox test is in `tests-renderer/`. It draws the Renderer in `<iframe sandbox="allow-scripts">` with the default content security policy of MCP Apps, and Playwright blocks all network requests. The test App in `scripts/renderer-harness/app.mjs` bundles the peers with the built Renderer, as the App of mcp-grafana does. Run it with `pnpm run test:renderer-sandbox`. It needs Playwright Chromium (`pnpm exec playwright install chromium`) and no Grafana server.

The test App fills the icon cache from `icons.json` before `render`, as the App does. Then the test draws each fixture set in the states of `delivery.8`: with and with no `onRefresh`, 480 px wide, with a tooltip open and pinned, with the color picker of a legend series open, and with the time picker open. The zoom controls show with no interaction. The test fails on each icon request, and names the icon: add it to `src/renderer/iconList.json`. The test finds only the icons of these states.

`pnpm run renderer:shots` writes a PNG of each fixture set to `.renderer-shots/`. Use it to look at the charts. It is not a test.

The `Renderer` workflow (`.github/workflows/renderer.yml`) runs `check:contract-rules`, `check:renderer` and the sandbox test when a change touches this package. `ci.yml` runs the Jest tests.

## Rule coverage

Each contract rule that the Renderer owns has a test or a check. The test or the check names the rule in a comment, for example `// contract-rule: renderer.7`. `src/renderer/contractRules.json` lists all rule ids of the contract. It puts each id in one of three lists:

- `renderer`: the Renderer owns the rule, and a test or a check names it.
- `notRenderer`: the Source or the App owns the rule, or the rule does not apply to the Renderer.
- `pending`: the Renderer owns the rule, but it does not obey the rule yet. Differences from the contract gives each one.

`contractCoverage.test.ts` fails in these cases:

- A rule in `renderer` has no `contract-rule` comment.
- A comment names a rule that is not in `renderer`. When a pending rule gets a test, move it to `renderer`.
- An id is in two lists, or two times in one list.
- `contractVersion` is not the version of the installed contract package.

The test reads the Jest tests, `tests-renderer/` and each `scripts/*.mjs` file. If you add a test for a rule, add the comment.

The contract package has no contract chapters, so it does not give the rule ids. `pnpm run check:contract-rules` (`scripts/check-contract-rules.mjs`) reads the chapters from the tag of the package version in grafana/viz-contract. It fails if `contractRules.json` does not list each rule id of the chapters, or lists an id that the chapters do not have. It needs network access. It needs no token, but it sends `GITHUB_TOKEN` if it is set, because the GitHub API limits calls with no token to 60 an hour for each IP address. The `Renderer` workflow sets it.

`fixtures.11` is in `notRenderer`: this repository copies no fixture set, so the rule does not apply to it.

## Update the contract

1. Change the version of `@grafana/viz-contract` in `package.json`, then run `pnpm install` in `plugins/`.
2. Set `contractVersion` in `src/renderer/contractRules.json` to the new version.
3. Run `pnpm run check:contract-rules`. Put each new rule id in `renderer`, `notRenderer` or `pending`, and remove each id that it reports as not a rule. Give each pending rule an entry in Differences from the contract.
4. Run `pnpm run test:ci` and `pnpm run test:renderer-sandbox`.

## Differences from the contract

The Renderer does not obey all of the contract yet.

These rules are in the `pending` list of `contractRules.json`:

- Add annotation (`renderer.49` to `renderer.63`, `renderer.66`, `renderer.67`, `delivery.14`, [#251](https://github.com/grafana/dataViz/issues/251)): the Renderer has no Add annotation UI. It does not read `onAnnotate`, and the `setAnnotated` of its handle does nothing.

- Chart option metadata and core-panel mappings (`delivery.16` to `delivery.27`, for the IDs in `pending`) are not yet exported or checked.
- Advanced chart options and legend conformance (`renderer.68` to `renderer.70`, `fixtures.20`) need dedicated coverage.

This difference is not a rule of the `pending` list:

- The `error-unsupported-panel-type` set of contract 1.11.0 lists the panel types of contract 1.7.0 in its message, with no gauge and no stat ([grafana/viz-contract#94](https://github.com/grafana/viz-contract/issues/94)). `fixtureState` in `src/test/rendererFixtures.ts` puts the panel types that the Renderer draws in that message.

This difference has a test that fails when the difference is fixed:

- Radar and parallel ([#148](https://github.com/grafana/dataViz/issues/148)): the multivariate panel reads each row as one axis, but the contract reads each number field as one axis. `smoke-radar` gives `panel-error`, and `smoke-parallel` draws its axes transposed. `KNOWN_MISMATCHES` in `conformance.integration.test.tsx` records both.
