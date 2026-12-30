# @grafana/viz-renderer

Render an existing Grafana panel specification and its query results in a browser.
Both entries expose the same API as the MCP renderer. This preview uses version 1
of the Grafana viz contract. A future release may introduce a breaking input change.
Pin the package version while the API is experimental.

## Render a panel

Use the standalone entry for a self-contained bundle. It includes the renderer,
its dependencies and the icon cache. The shared entry uses host dependencies.

```js
import { render } from '@grafana/viz-renderer/standalone';

const container = document.createElement('div');
container.style.height = '360px';
document.body.append(container);

const to = Date.now();
const from = to - 120000;
const spec = {
  specVersion: 1,
  panel: {
    type: 'grafana-echartscartesian-panel',
    options: { seriesType: 'line' },
    targets: [{ refId: 'A' }],
  },
  data: {
    range: { from, to },
    capturedAt: to,
    results: {
      A: {
        frames: [
          {
            schema: {
              refId: 'A',
              fields: [
                { name: 'Time', type: 'time' },
                { name: 'Search', type: 'number' },
              ],
            },
            data: {
              values: [
                [from, from + 60000, to],
                [32, 41, 38],
              ],
            },
          },
        ],
      },
    },
  },
};

const chart = render(container, spec);
```

Supply the full spec to `chart.update(nextSpec)` on refresh. Call `chart.destroy()`
when the host unmounts. The host runs queries and supplies Grafana JSON frames
keyed by query reference ID. Times in this example are Unix milliseconds.

Pass `RenderOptions` as the optional third argument to `render`. Use `onState` to
observe errors, notices and completed draws. Both entries export `version`,
`specVersions`, `optionalControls` and the contract types, including `RenderHandle`.

## Read chart options and release metadata

Use these JSON exports without loading the renderer:

- `@grafana/viz-renderer/artifacts/icons.json` contains the SVG icons for offline rendering.
- `@grafana/viz-renderer/artifacts/chart-options.json` lists the options and field configuration for each chart and the plugin version for each panel.
- `@grafana/viz-renderer/artifacts/renderer.manifest.json` lists the renderer version, the contract version and the supported spec versions.
- `@grafana/viz-renderer/artifacts/panel-specs.json` contains the JSON Schemas for saved panels. This export is available when the manifest includes `panelSpecsSha256`.

These files match the GitHub release byte for byte. To verify the chart options,
compare the SHA-256 of the file bytes with `chartOptionsSha256` in the manifest.
The separate `sha256` field identifies the GitHub release's `renderer.js`.
It does not cover either npm JavaScript entry.

## Share host packages

Import `render` from `@grafana/viz-renderer` to use the host's React, React DOM,
`@grafana/ui`, `@grafana/data`, `@emotion/css`, and `echarts@~6.1.0`. Install all six packages
in the ranges in `peerDependencies`. npm treats them as optional for standalone users.
Configure the bundler for Grafana UI CSS and extensionless imports.
For offline use, preload `@grafana/viz-renderer/artifacts/icons.json` into the same
`react-inlinesvg` cache as Grafana UI before rendering.

Resolve the five ECharts subpaths to one runtime. The renderer installs shared components and the edge-label hooks on import. Each chart family registers its own series and extensions before its first draw. Concurrent draws share the same load. The shared entry loads chart families with dynamic imports. If a chart family fails to download, the renderer reports `render-error` and the next `chart.update(nextSpec)` retries the download. Keep these imports when bundling the host. Standalone and MCP include all families in one file.

Webpack can split a single family into several requests for shared ECharts modules.
If request overhead slows first draw, try `optimization.splitChunks.minSize: 50000` in
the host build. Compare first-draw requests and total bytes across family switches
before adopting it. A higher threshold can duplicate modules across chunks and
affects other packages in the same build.

If the host initializes ECharts first, use the shared defaults before loading the renderer. The edge-label extension must install its first hook before ECharts installs `LabelLayout`. A late first registration of that extension or an incompatible revision throws.

```ts
import * as core from 'echarts/core';
import { initializeECharts } from '@grafana/viz-renderer/runtime';
import { defaultModules, defaultExtensions } from '@grafana/viz-renderer/echarts/defaults';

initializeECharts(core, defaultModules, defaultExtensions);
const { render } = await import('@grafana/viz-renderer');
```

## Individual extensions

Custom renderers can import individual extensions from `@grafana/viz-renderer/echarts` without loading the shared defaults or React. Install `echarts@~6.1.0` for this API. Pass the selected extensions to `initializeECharts`. Register `registerEdgeLabels` on the first call. The other extensions can load later.

```ts
import * as core from 'echarts/core';
import { CustomChart } from 'echarts/charts';
import { CanvasRenderer } from 'echarts/renderers';
import { initializeECharts } from '@grafana/viz-renderer/runtime';
import { registerHeatmapCellsShape } from '@grafana/viz-renderer/echarts';

const { register } = initializeECharts(core, [CustomChart, CanvasRenderer]);
register(registerHeatmapCellsShape);
```

Pass an array of extensions as the third argument to install them during initialization. Hooks run synchronously. Include every extension with a `beforeUse` hook on the first call, before installing the native modules it must precede. Use the returned `register` for extensions that only need `afterUse`.

Calling `initializeECharts` again can add native modules. ECharts deduplicates native installers by reference. Extensions use a stable `id` and a numeric `revision` per core. Repeating the same pair is safe across bundles. Change the revision when the registration becomes incompatible.

Registration rejects conflicting revisions and recursive calls. A failed early hook or native installation requires a fresh runtime. A failed late hook prevents retrying that extension on the same core.
