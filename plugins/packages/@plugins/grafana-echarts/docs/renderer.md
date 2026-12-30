# Renderer

The Renderer is one ES module that draws a viz spec with the panels of this package. A viz spec is a JSON document that holds one panel and the data of its queries. The App of [grafana/mcp-grafana](https://github.com/grafana/mcp-grafana) loads the Renderer in an MCP Apps sandbox iframe. That iframe has no network and no Grafana server.

The rules come from the viz contract, the `@grafana/viz-contract` npm package from [grafana/viz-contract](https://github.com/grafana/viz-contract). The package is a dependency in `package.json`, and its version is the version of the contract, so `pnpm install` gets it. This repository has no copy of the contract. The source code is in `src/renderer/`.

## Shell and adapters

The source code has two parts.

- **The shell** is each file in `src/renderer/` that is not in `src/renderer/adapters/`. It does what the contract specifies for each panel: the viz spec checks, the frames, the field overrides, the theme, the size, the toolbar, the refresh, the title, the notices, the error and no-data views, the states, and `render`, `update`, `toImage`, `toReport` and `destroy`. It has no code of a visualization. `shell.test.ts` fails if a shell file imports ECharts, `lib/echarts`, `modules/` or an adapter.
- **An adapter** draws one panel type. `src/renderer/adapter.ts` is its interface: the panel plugin (for the option defaults and the field config registry), a function that draws the panel, and four optional parts. These are a step that runs before the field overrides and can give notices, the system transformations, the image of a canvas for `toImage`, and the chart report for `toReport`. An adapter calls `onReady` when a draw is complete, and it keeps its interaction state by the `session` key of the handle. An adapter needs no `plugin.json`.

`src/renderer/adapters/index.ts` is the list of the adapters of the bundle, by `panel.type`. `index.ts` gives this list to the shell. `src/renderer/adapters/echarts/` has the ECharts adapters: the series type, the `series-truncated` cut, the legend changes of the user, the geo notices and the chart report. To add a visualization, add a directory in `src/renderer/adapters/` and add its adapters to the list.

## The module

The module has three exports. Their types are in `renderer-api.d.ts` of the contract package (`@grafana/viz-contract/renderer-api`).

| Export                      | Value                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `version`                   | The semver of the Renderer, from `src/renderer/version.txt`. A release PR changes it.    |
| `specVersions`              | The viz spec versions that the Renderer supports, from `src/renderer/specVersions.json`. |
| `render(el, spec, options)` | Draws `spec` into `el` and returns a handle at once.                                     |

`render` throws only if `el` is not an `HTMLElement`. A spec that is not correct gives the `error` state. The handle has `update(spec)`, `setRefreshed(id, ok, error)`, `setAnnotated(id, ok, error)`, `toImage()`, `toReport()` and `destroy()`. The App can give these callbacks in `options`:

- `onState` receives each new final state: `ready`, `no-data` or `error`, with the notices. The same state is in the `data-viz-state` and `data-viz-error` attributes of `el`.
- `onRefresh` receives a request when the user clicks Refresh, picks a time range, zooms, zooms out or pans. Each request has a new `id`. Two handles of the same Renderer module never give the same `id`. `setRefreshed` gives the result of the request with that `id`, and does nothing for the `id` of an older request. The Renderer shows Refresh and the time picker only when the App gives `onRefresh`. In an error state, the time picker shows only when the Renderer can read the time range of the viz spec: not with `invalid-spec` or `unsupported-spec-version`.
- If the App gives `toolbarStart`, an element, the Renderer shows it at the start of the toolbar, above the title and the chart, in each state. The App owns the element and changes its children when it needs to. With no `onRefresh`, an element with no child nodes gives no toolbar. The toolbar is one row as high as its content, and the chart takes the height that is left. When the row is too narrow, the element gets less width first. The element stays in the toolbar after `update`. `null` is the same as no element. The Renderer does not change the element, does not use a value that is not an element or that contains `el`, and on `destroy` takes the element out of its own toolbar only.
- If the App gives `toolbarEnd`, an element, the Renderer shows it at the end of the toolbar, after the time controls (`renderer.113`). The rules of `toolbarStart` apply to it, but it gives up width after the element of `toolbarStart`, together with the message of a failed refresh, and the toolbar cuts the part that does not fit. The time controls keep their width. With no `onRefresh`, the toolbar shows when either element has a child node (`renderer.114`). If `toolbarEnd` is the element of `toolbarStart`, the Renderer uses it at the start only and writes the error (`renderer.115`).
- If the App gives `onMessage`, the pinned tooltip shows Ask in chat for the selected field. A click sends the series name, labels, query ID and point to the App. A message holds one field. For a point with more than one field, for example a candlestick, the message holds the first field of the tooltip. A state timeline tooltip that shows all the lanes has no Ask in chat. A point that has no value in the tooltip has none also, for example a node that shows only its edges.
- If the App gives `onAnnotate`, a chart with a time axis shows the Add annotation UI: the Add annotation button of the pinned tooltip, and a click or a drag with Ctrl or Cmd held down. Each save sends a request with a new `id`, the `time`, the `timeEnd` of a range, the `text` and the `tags`. The form is busy until `setAnnotated` gives the result of that `id`, or until `annotateTimeoutMs` passes. After `setAnnotated(id, true)`, the chart shows the annotation until `destroy`, also after an `update`. After a failed save or a timeout, the form stays open with its text and shows the message of `states.json`. Cancel or the Escape key closes the form. A click out of the form does not close it. Thus the form is 300 px wide (`HOSTED_FORM_WIDTH_PX`), not the 460 px of the Grafana panel: it leaves a part of the plot area free for the Ctrl or Cmd click that moves it.

Drag across the plot to zoom in. Double-click the plot to zoom out. Drag the time axis labels to pan. The time axis moves during the drag. Pan sends one request when the drag ends. If the request fails, the time axis goes back. The Renderer ignores time range actions while a request runs.

On a cartesian chart, drag the labels of a y axis to pan that axis. The pan sends no request. Double-click the labels to put the range back. New data also puts the range back.

The renderer omits Reset time range in both toolbar and chart-only views. Without `onRefresh`, zoom and pan
stay within the supplied data; double-click zooms out within that data.

When all the data is outside the visible time range, a chart with a time axis shows "Data outside time range" and a
"Zoom to data" button. Without `onRefresh`, the button shows only when the supplied time range has data.

Contract 1.17.0 permits these omissions. The renderer exports `optionalControls = []`.
Reset-only rules (`renderer.76`, `renderer.77`) and the reset use of `spec.17` do not apply.
The delivery checks verify that no optional control is shown, and exercise the required chart gestures.

The user can hide, show and color the items of the legend. The Renderer keeps these legend overrides in memory until `destroy`, and draws each new viz spec with them (`renderer.34` to `renderer.37`). A legend override finds an item by its name, so it stays for a name that is not in the new data. The Renderer keeps what the user chose, not the difference to the viz spec, and it draws the legend overrides after the overrides of the viz spec, so they win whatever the order of those. It does not change the viz spec, and the App does not get it. A new `render` starts with none.

`toImage()` gives a promise of a PNG image of the title, the chart, the legend and the notices, as the user sees them (`renderer.90` to `renderer.95`). The image does not show the toolbar. After a refresh that fails, it shows the message of the toolbar at the top of the chart. The size is the size on screen times `imageScale`, and no side is longer than `maxImageSidePx`. The promise rejects when the state is not `ready`, after `destroy`, and when `update` or `destroy` comes before it settles. `src/renderer/toImage.ts` puts a copy of the DOM into an SVG `foreignObject` and draws it on a canvas, so it needs no network and no library. These are its limits:

- The image has no scrollbars. A part that has a scrollbar on screen, for example a long legend, keeps the space of the scrollbar, and the image shows that part at its scroll position.
- If the pointer is on the chart, the image does not show the tooltip, but it shows the crosshair and the highlighted point.
- An SVG image cannot load a font from a URL. If the font of the App is not a `data:` URL and is not installed, the text of the image has the fallback font.
- If the browser does not let a page read a canvas that has an SVG `foreignObject`, the promise rejects.

`toReport()` gives a promise of the chart report: a text of the chart on screen, for the model (`renderer.102` to `renderer.110`). It has the options line, the axis lines, the series lines, the legend line and the plot line. The promise rejects as the promise of `toImage` does, and for an adapter with no report. The adapter makes the report: `src/renderer/adapters/echarts/toReport.ts` reads these parts:

- The options: the options and the field config defaults after the defaults of the panel, with the paths of the chart in `chartOptions.json`.
- The axes: the extent of each scale in the model of ECharts. ECharts has no public API for it.
- The series: the legend items of the chart family, also when the chart shows no legend. An item is hidden if the legend or a `hideFrom.viz` override hides it.
- The plot area: the first grid of the chart (`readGridRect`). A chart with no grid uses the size of the chart.

The Renderer gives no pixels line (`renderer.108`).

## Peers

The Renderer does not bundle React or the Grafana UI packages. The App gives them, and the bundle imports them with bare specifiers:

- `react` and `react-dom`
- `@grafana/ui`
- `@grafana/data`
- `@emotion/css`

The build writes a `package.json` next to the bundle. Its `peerDependencies` list these packages, with the caret ranges of `src/renderer/renderer.package.json`. The lowest version of a range is the oldest version that the App can give, so a person sets it: to change it, edit that file. The check only requires that each range accepts the version in the package `package.json`, so a Renovate update inside the range needs no edit. All other code is in the bundle, for example ECharts, rxjs and `@grafana/i18n`. The bundle has no `@grafana/runtime` module: the build replaces `src/lib/grafana/GrafanaPanelServices.tsx`, the only entry point of the panel code to it, with `src/renderer/GrafanaPanelServices.tsx`.

## Local development

From `plugins/`, run:

```bash
pnpm --filter @plugins/grafana-echarts run dev:renderer
```

Open <http://127.0.0.1:4174>. The server builds the renderer and harness, then shows a fixture in a sandbox iframe.
Choose a fixture, theme, width, and height in the page. Source edits rebuild both bundles and reload the page.
Build failure summaries appear above the preview. Full error details appear in the terminal.
The last successful preview stays available.

Use `PORT=4175` before the command to choose another port. Stop with Ctrl-C. No Grafana server is needed.
Refresh and time-range requests are displayed and acknowledged; fixture data does not change and no datasource is queried.

## Build

Run these commands in `plugins/packages/@plugins/grafana-echarts`. Install the workspace first with `pnpm install` in `plugins/`.

1. Run `pnpm run build:renderer`. Webpack writes `dist-renderer/renderer.js` and `renderer.js.LICENSE.txt`. Then `scripts/renderer-manifest.mjs` writes `chart-options.json`, `panel-specs.json`, `renderer.manifest.json` and `package.json` next to them, and copies `renderer.d.ts` and `LICENSE`. Last, `scripts/renderer-icons.mjs` writes `icons.json`.
2. Run `pnpm run check:renderer`. The script builds the bundle again with webpack stats, and then makes sure that the bundle and the manifest obey the contract.

`dist-renderer/` has the nine files of a release, and no other file. A consumer needs no file from another place.

| File                      | Content                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `renderer.js`             | The bundle.                                                                         |
| `renderer.js.LICENSE.txt` | The license comments of the bundled packages. Webpack moves them out of the bundle. |
| `renderer.manifest.json`  | The manifest.                                                                       |
| `package.json`            | The `peerDependencies` and the version.                                             |
| `icons.json`              | The SVG of each icon. See Icons.                                                    |
| `chart-options.json`      | The options of each chart that the model can set. See Chart options.                |
| `panel-specs.json`        | The JSON Schema of the saved panel object of each panel. See Panel specs.           |
| `renderer.d.ts`           | The types of the module: a copy of `renderer-api.d.ts` of the installed contract.   |
| `LICENSE`                 | The license of this package.                                                        |

The bundle is one file with no chunks, because the sandbox iframe cannot load a second file. `webpack.renderer.config.ts` is the webpack configuration. It does not extend `.config/webpack`, because that configuration makes an AMD plugin bundle.

The manifest has `version`, `sha256` (the hash of `renderer.js`), `chartOptionsSha256` (the hash of `chart-options.json`), `panelSpecsSha256` (the hash of `panel-specs.json`), `contractVersion` and `specVersions`. `check:renderer` makes sure of these facts:

- The `sha256` of the manifest is the hash of the bundle, `chartOptionsSha256` is the hash of `chart-options.json`, and `panelSpecsSha256` is the hash of `panel-specs.json`.
- `chart-options.json` obeys the contract. See Chart options.
- `panel-specs.json` obeys the contract. See Panel specs.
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

### Chart options

`chart-options.json` gives the options of each chart that the model can set (`delivery.16`). The Source in mcp-grafana reads it to check the options of a tool call. The file has two parts:

- `charts`: one entry for each row of `registry/chart-types.json` of the contract. An entry has an `options` list (panel options) and a `fieldConfig` list (field options). Each option has a `path`, a `description`, a `tier`, a `schema` and, if the panel has one, a `default`. An option that the core panel of the chart has too also has a `core` (see below).
- `panels`: the `pluginVersion` of the panel of each chart (`delivery.23`).

The `charts` come from the checked-in `src/renderer/chartOptions.json`. `src/renderer/chartOptions.ts` makes that content from the options builder of each panel:

- The `options` list has each panel option that the builder shows when the panel has its default options and the `options` of the chart row. An option that shows only in the Advanced editor mode has the `tier` `advanced`, and each other option has the `tier` `default`. The Renderer applies the options of each tier: it draws each panel in the Advanced editor mode, and ignores the `editorMode` of the viz spec (`renderer.68`). An option that shows only after a change of another option is not in the list.
- The `fieldConfig` list has each registered field option, with its id as the `path`. The `histogram` chart leaves out the field options that Histogram mode does not read (`PATHS_HIDDEN_IN_HISTOGRAM`, the list that also hides them in the panel editor).
- The `schema` comes from the editor of the option: a switch is a `boolean`, a select or a radio is an `enum` of its values, and a number input or a slider is a number with its limits.
- The `description` is the description of the option in the editor. An option with no description gets its category and its name.
- `LEFT_OUT` lists each registered option that the file leaves out, with the reason (`delivery.17`). The file also leaves out the options that the chart row sets.
- The file has no `histogram` option. The Renderer draws a saved viz spec with `histogram: true` as `seriesType: "histogram"` (`migrateHistogramOption`), and reads a chart row with `histogram: true` the same way.

`chartOptions.test.ts` fails if `chartOptions.json` is not equal to that content, or if a registered option is not in the file and has no reason (`delivery.19`). `pnpm run test:ci` and `pnpm run check:renderer` run it. `check:renderer` also makes sure that the built file validates against `chart-options.schema.json` of the contract, that each `default` validates against its `schema`, and that `panels` has the version of each panel (`delivery.20`, `delivery.24`).

To add an option to the file:

1. Register the option in the options builder of the panel.
2. If the option has a custom editor, or a select with no fixed values, add its schema to `SCHEMAS` in `src/renderer/chartOptions.ts`. The schema must accept only the values that the Renderer applies (`delivery.18`). If the Renderer does not apply the option, or only the panel editor reads it, add it to `LEFT_OUT` with the reason.
3. Run `UPDATE_CHART_OPTIONS=1 pnpm exec jest src/renderer/chartOptions.test.ts`. It writes `chartOptions.json`.
4. Run `UPDATE_PANEL_SPECS=1 pnpm exec jest src/spec/panelSpec.test.ts`. It writes the spec of each panel in `src/spec/`. If the panel reads or saves an option that no builder registers, first add the option to `SAVED_OPTIONS` in `src/spec/panelSpec.ts`.
5. Read the changes of the JSON files, then run `pnpm run check:renderer`.

#### Presets

An entry of `charts` can have `presets` (`delivery.39`). A preset is a named group of option values that the model sets with the `preset` argument. `PRESETS` in `src/renderer/chartOptions.ts` gives the presets of each panel that has a presets supplier (`setPresetsSupplier`): the cartesian panel, the stat panel, the relations panel and the multivariate panel.

- The build has no data, so the file has each preset of the panel, with the values for unknown data. In Grafana, the presets supplier shows only the presets that fit the data.
- A chart gets the presets of its panel that do not set a different chart. For example, the `sankey` chart gets only the relations preset with `seriesType: "sankey"`.
- The `name` is the display name of the preset in lower case, with `-` between the words, for example `threshold-value`. Do not change the display name of a preset: the model sends the `name`.
- A preset keeps only the values of the options that the lists of the chart have. So a preset has no option of the chart row, of `LEFT_OUT`, or of a different chart of the panel.
- A chart does not get a preset that changes an option that the builder hides for the chart row, because the model cannot set that option. For example, the stat preset `list` sets `wideLayout: false`, and the builder shows `wideLayout` only for some text modes. The relations preset `time-network` sets `relationsTimeSlider: true`, and the builder shows that option only for data with a time range. A hidden option that the preset sets to its default changes nothing, so the preset stays.
- `chartOptions.ts` fails for a preset value that is not a registered option of the panel, and for a preset with a field override. The file cannot give such a value.

`check:renderer` fails for a preset name that is not unique in the chart, for a key that is not a `path` of the list, and for a value that does not validate against the `schema` of its entry.

To add a preset, add it to the list of presets of its panel, for example `STAT_PRESETS`, then write `chartOptions.json` again (step 3 above).

#### The place of an option in the core panel

A saved chart becomes a core Grafana panel (`save.1`). An entry can have `core`: the `root` (`options` or `fieldConfig`) and the `path` of the same option in the core panel of the chart, in Grafana of the constant `coreVersion` (`delivery.25`). An entry with no `core` is a dropped option: the core panel does not get it. The entry of a standard field option, for example `unit`, needs no `core`, because the core panel gets it at the same path (`save.10`).

`CORE` in `src/renderer/chartOptions.ts` lists the options of each chart that have a `core`. An option is in the list only when each of these is true:

- The core panel has the option.
- Each value that the `schema` accepts has the same meaning in the core panel.
- With no value, the core panel draws as the Renderer draws, or the entry has a `default`.

`pnpm run check:renderer` checks the first condition, the types of the values, and the limits of `delivery.26` (`delivery.27`). It reads the core panel of each chart from `registry/core-panels.json`, and the option types from `@grafana/schema` of `coreVersion`. That version is the dev dependency `@grafana/schema-core`. When `coreVersion` changes, install the same version of `@grafana/schema-core`.

The check cannot know the meaning of a value, or how the core panel draws with no value. For example, `barWidth` is a percent in the cartesian panel and a fraction in core Bar chart, and the two are numbers. Thus a person must compare each new item of `CORE` with the core panel.

These options have no `core` now, and a save drops them:

Each chart:

- `legend.limit`: no core panel has it.
- A standard field option that is not in the `fieldOptions` of the core row: each one but `unit` in a `heatmap`, each one in a `nodeGraph`, and `thresholds` in a `piechart`.

The charts of the cartesian panel (`timeseries`, `barchart`, `histogram`, `candlestick`):

- The series options of the panel: `seriesType`, `lineWidth`, `fillOpacity`, `barFillOpacity`, `pointSize`, `barsIncludeZero` and `performance.showPoints`. A core panel has them as field options with other values, or does not have them.
- `stacking` in a `timeseries`, a `histogram` and a `candlestick`. Core Time series and core Histogram have it as the field option `custom.stacking`, an object. Core Candlestick does not have it.
- `custom.seriesType`, `custom.stackSeries` and `custom.stackGroup`: no core panel has them.
- `custom.stacking` in a `timeseries`, a `barchart` and a `candlestick`: nobody compared how the panel reads it with the core panel.
- `custom.thresholdsStyle.mode`: the core option is `custom.thresholdsStyle`, an object.
- `custom.pointSize`: with no value, the Renderer and core Time series draw points of different sizes. The other core panels do not have it.
- `custom.barWidthFactor`: with no value, the Renderer draws the bar width of the panel, and core Time series draws 0.6. The other core panels do not have it.
- The bar options in a `timeseries` and a `candlestick`: `xField`, `orientation`, `fullHighlight`, `colorByField`, `showValues`, `barWidth`, `barRadius`, `xTickRotate`, `xTickLabelSpacing` and `text.valueSize`. The two core panels do not draw bars from these options.
- `barWidth` in a `barchart`: it is a percent of the category, and core Bar chart sets a share of the slot in the group.
- `xTickRotate` in a `barchart`: core Bar chart has another name (`xTickLabelRotation`) and turns the labels in the opposite direction.
- `barRadius` in a `barchart`: it is in px, and core Bar chart sets a share of the bar width. See the [Bar chart parity doc](../src/modules/cartesian/parity/barchart.md).
- `xTickRotate` in a `histogram`: core Histogram does not have it.
- The line options in a `barchart`, a `histogram` and a `candlestick`: `custom.transform`, `custom.lineStyle`, `custom.spanNulls`, `custom.fillBelowTo`, `custom.lineInterpolation`, `custom.showPoints` and `custom.showValues`. Core Bar chart and core Histogram do not have them, and nobody compared them with core Candlestick.
- `custom.barAlignment` in a `barchart`, a `histogram` and a `candlestick`: the cartesian panel reads it only for bars on a time axis, and the three core panels do not have it.
- `custom.lineWidth`, `custom.fillOpacity` and `custom.gradientMode` in a `barchart` and a `candlestick`: the cartesian panel applies `custom.lineWidth` and `custom.fillOpacity` to lines and bars, and `custom.gradientMode` only to lines. Core Bar chart applies them to bars.

The other charts:

- `piechart`: `displayLabels`, because the default is one text and core Pie chart accepts only a list. `reduceOptions.values`, because the preset of the core row sets it.
- `heatmap`: `heatmapLayout`, `heatmapColorScheme`, `heatmapColorScale.placement`, `heatmapColorScale.width` and `rowsFrame.yBucketScale`, because core Heatmap has other options for them or none. Thus a saved heatmap changes its colors: the default of the Renderer is the `spectral` scheme, and core Heatmap with no `color.scheme` uses `Oranges`. `legend.showLegend`, `legend.displayMode`, `legend.placement` and `legend.calcs`, because the legend of core Heatmap is the color scale. `custom.seriesType` and `custom.hideFrom`, because they are for the overlay series, which core Heatmap does not have.
- `geomap`: `layers`, because nobody compared the `config` of each layer type with core Geomap.
- `state-timeline`: `custom.spanNulls` and `custom.insertNulls`, because the types of core State timeline in `coreVersion` do not have them.
- `gauge`: `shape`, `barWidthFactor` and `textMode`, because core Gauge of `coreVersion` does not have them.
- `nodeGraph`: each option, because core Node graph has no option of the relations panel.

The version of a panel is the `info.version` that the plugin build writes to its `plugin.json`: the version of the package `package.json`, or the version of `src/modules/<panel>/package.json` for a panel that is released on its own. The Renderer build reads these two sources. `scripts/check-panel-versions.mjs` compares them with the built `plugin.json` files in `dist/` (`delivery.24`). The `Plugin CI` workflow runs it after each plugin build: the app build, and the standalone build of the relations panel.

## Panel specs

`src/spec/` has one spec for each panel: a JSON Schema of the panel JSON in a dashboard. The specs share the definitions of `grafana-common.json`, and they have no version, so a release does not change them.

`scripts/panel-specs.mjs` makes one complete file from them. It adds the version of the panel as `x-panel.version`, and it puts `grafana-common.json` in `$defs`. It adds the version of Grafana that the options come from as `x-panel.grafanaVersion`. An older Grafana that `x-panel.grafanaDependency` permits can ignore some of these options: for example, Grafana 13.3 does not have `varMappings`. It also sets the ID of the released plugin in `x-panel.id` and in the `type`: the pie panel is released as `piechart`.

Two kinds of release have specs. A release that is older than the script has none.

- Each Renderer release has the specs of all panels in `panel-specs.json` (`delivery.45`): `{ "panels": { "<panel ID>": <spec> } }`. In this file, the pie panel has the ID of its source, `grafana-echartsparttowhole-panel`, as in `chart-options.json`. A panel that has no release of its own has the version of the package `package.json`.
- Each release of the relations panel and of the pie panel has its spec as `<plugin id>-<version>.spec.json`.

`check:renderer` makes sure that `panel-specs.json` obeys the contract (`delivery.46`): each spec is a complete and valid JSON Schema, it accepts only the type of its panel, and it accepts the options of `chart-options.json`. For each option, the check tries each value of an enum, the limits of a number, and each property of an object. If it fails for an option, correct the spec or the schema of the option.

To download the spec of a version of a panel:

```bash
gh release download <plugin id>/v<version> --repo grafana/dataViz --pattern '*.spec.json'
```

To make the same file from the sources, run this command in the package directory:

```bash
node scripts/panel-specs.mjs piechart <output directory>
```

## Releases

The `Release Please` workflow of the repository releases the Renderer as `grafana-echarts-renderer`. A release PR changes `src/renderer/version.txt` and `src/renderer/CHANGELOG.md`. When a maintainer merges it, the workflow makes the tag `grafana-echarts-renderer/v<version>` and a draft GitHub release. Then it runs `check:renderer` at the tag, and attaches the nine files of `dist-renderer/` to the release. `.github/actions/RELEASES.md` gives the design, and tells which commits open a release.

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

The test App fills the icon cache from `icons.json` before `render`, as the App does. Then the test draws each fixture set in the states of `delivery.8`: with and with no `onRefresh`, 480 px wide, with `toolbarStart` with and with no `onRefresh`, with a tooltip open and pinned, with the color picker of a legend series open, and with the time picker open on the calendar of its Absolute tab. The zoom controls show with no interaction. The test fails on each icon request, and names the icon: add it to `src/renderer/iconList.json`. Two more tests draw a notice of the App and a busy Refresh button. The test finds only the icons of these states.

`tests-renderer/table.spec.ts` draws `TableNG` of `@grafana/table` in the same sandbox, with its own test App and no Renderer. [renderer-table.md](renderer-table.md) gives the results.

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

These are the rules of the `pending` list of `contractRules.json`:

- The log (`renderer.96` to `renderer.101`, `delivery.35`): the Renderer reads no `onLog` and no `logLevel`, and it makes no log entry. The App gets no entry of the Renderer.

These differences are not rules of the `pending` list:

- The Add annotation form (`renderer.61`): the form opens at the cursor, as the tooltip does, and not at its time on the plot area. After an `update`, it stays at that position. It does not move to the nearest edge of the plot area when its point or range is not in the new time range.

- Add annotation on a streamgraph (`renderer.49`): the stream panel has a time axis, but it has no Add annotation UI. The Ctrl and Cmd gestures use the time brush of the chart, and the stream chart has none (`disableTimeBrush` in `src/lib/echarts/charts/stream.ts`). `annotate.integration.test.tsx` has the test.

- `custom.axisReverse` on a radar (`delivery.17`): the `radar` row lists the option, but the Renderer does not apply it to a radar. `LEFT_OUT` leaves out a path for all charts, so it cannot leave the option out of one row.

- `xField` in a `barchart` (`delivery.25`): the entry has a `core`, but with no value the two panels can draw different x-axes. If a frame has a time field and a string field, the Renderer draws the time axis and core Bar chart draws the string field. With a value, the two draw the same categories.

- The check of the core panels (`delivery.27`) reads the types of `@grafana/schema` of `coreVersion`. The types do not give the standard field options that a core panel registers, so the check does not compare them with the `fieldOptions` of a row of `core-panels.json` ([grafana/viz-contract#139](https://github.com/grafana/viz-contract/issues/139)). The `FieldConfig` type also has no `fieldMinMax`: the check reads that option as a boolean. The check does not read the parts of an object schema that lists no parts, for example the `options` of a value map in `mappings`. The check also does not fail when an object schema has a key that the core type does not have, because TypeScript accepts an object with more keys. No schema has such a key now.

- The version of a panel (`delivery.23`): the Renderer build reads the version from the sources of the plugin build, not from a built `plugin.json`, because it does not build the plugins. The check of `delivery.24` reads the built files. For a panel that is released on its own, the version is the version of its standalone build, not of its copy in the app build. `delivery.23` does not say which build to read.
- The check of the panel specs (`delivery.46`) does not try a key that the schema of an option does not list. The contract permits no schema for such a key in `chart-options.json`, so the schema of a value map in `mappings` accepts each key with each value. The schema of `layers` accepts other keys too. The specs do not accept these values, because they find a wrong name in a saved panel.
- The `error-unsupported-panel-type` set of contract 1.41.0 lists the panel types of contract 1.7.0 in its message, with no gauge and no stat ([grafana/viz-contract#94](https://github.com/grafana/viz-contract/issues/94)). `fixtureState` in `src/test/rendererFixtures.ts` puts the panel types that the Renderer draws in that message.

This difference has a test that fails when the difference is fixed:

- Radar and parallel ([#148](https://github.com/grafana/dataViz/issues/148)): the multivariate panel reads each row as one axis, but the contract reads each number field as one axis. `smoke-radar` gives `panel-error`, and `smoke-parallel` draws its axes transposed. `KNOWN_MISMATCHES` in `conformance.integration.test.tsx` records both.
