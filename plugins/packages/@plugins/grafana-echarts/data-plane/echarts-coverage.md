# ECharts series coverage

A survey of **ECharts' own `series.data` specifications** and which of them a
Grafana data frame can actually feed. Pinned to **ECharts 6.1.0** (the version in
`package.json`); every ECharts claim below was checked against that release's
source or its option reference, not against memory.

## Scope: this doc versus the parity docs

Two different questions, two different sets of docs:

- The **parity** docs — `src/modules/cartesian/parity/timeseries.md`,
  `src/modules/cartesian/parity/barchart.md`,
  `src/modules/cartesian/parity/xychart.md`,
  `src/modules/cartesian/parity/candlestick.md`,
  `src/modules/cartesian/parity/boxplot.md`,
  `src/modules/part-to-whole/parity.md`,
  `src/modules/multivariate/parity.md`, `src/modules/stream/parity.md` and
  `src/modules/heatmap/parity.md` —
  track **editor options** for the panels that already ship: which ECharts and
  core-Grafana options are exposed, which are hard-coded, which are missing.
  They are per-panel.
- **This** doc tracks **data specs** per ECharts series type: the shape ECharts
  demands in `series.data`, and whether a data frame can be poured into it. It
  is per-series-type, and it covers types the plugin does not ship.

The deliverable here is the **verdict**, not the option surface. Reproducing
ECharts option tables would only rot; for option detail follow the reference
links in [References](#references).

## Master table

One row per ECharts series type in the `SeriesType` union in `src/editor/types.ts`
(23 rows). The union also has the `histogram` and `stat` routing tokens, which draw
another family's series and have no row here. The **plugin status** column is derived from
`supportedChartSeriesTypes` in `src/lib/echarts/charts/registry.ts`: anything not
in that list makes `resolveChartModule` throw
`Cannot resolve chart module, invalid <type>!`.

Verdicts use exactly four buckets:

- **works today** — a supported frame already reaches this series.
- **good fit, needs a converter** — an in-contract frame maps cleanly; only
  plugin code is missing.
- **needs a reshape or an out-of-contract frame** — the source exists but is not
  a data plane kind (node graph, flame graph) or needs a non-trivial pivot.
- **no Grafana source** — nothing in a frame supplies the required shape.

| Series type     | ECharts `series.data` spec                                                                  | Grafana frame that could supply it                                                                                              | Fit verdict                                 | Plugin status                                                                                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `line`          | `[[x, y], ...]`, or bare `number[]` against a category axis; `dataset` + `encode` supported | `TimeSeriesWide` / `TimeSeriesMulti`, `NumericWide`                                                                             | works today                                 | Enabled — [time-series.md](./time-series.md), [categorical.md](./categorical.md)                                                                                                                                                  |
| `bar`           | Same as `line`                                                                              | Same as `line`                                                                                                                  | works today                                 | Enabled — [time-series.md](./time-series.md), [categorical.md](./categorical.md)                                                                                                                                                  |
| `pie`           | `[{ name, value }, ...]`; one slice per item                                                | `NumericWide` / `NumericMulti`, reduced to one value per field                                                                  | works today                                 | Enabled — [part-to-whole.md](./part-to-whole.md)                                                                                                                                                                                  |
| `scatter`       | `[[x, y], ...]`; extra dims usable for symbol size / color                                  | `TimeSeriesWide`, `NumericWide` (x from first field)                                                                            | works today                                 | Enabled — [time-series.md](./time-series.md); also on `singleAxis` for the stream family's bubble variant, see [stream.md](./stream.md)                                                                                           |
| `effectScatter` | Identical to `scatter` (same model, animated symbols)                                       | Same as `scatter`                                                                                                               | works today                                 | Enabled — [time-series.md](./time-series.md). Cartesian only: `EffectScatterSeriesModel.dependencies` is `['grid', 'polar']`, so unlike `scatter` it has **no `singleAxis`** support                                              |
| `radar`         | `[{ value: number[], name }, ...]`; the array is positional against `radar.indicator`       | `NumericWide` — fields become indicators, rows become polygons                                                                  | works today                                 | Enabled — [categorical.md](./categorical.md)                                                                                                                                                                                      |
| `tree`          | One nested root object `{ name, value, children: [...] }` in `data`                         | Flame graph nested set, or node graph edges resolved to a hierarchy                                                             | needs a reshape or an out-of-contract frame | Throws — [flame-graph.md](./flame-graph.md)                                                                                                                                                                                       |
| `treemap`       | Array of nested `{ name, value, children }`; parents auto-sum (see below)                   | Flame graph nested set, or a flat categorical frame                                                                             | works today                                 | Enabled — [hierarchy.md](./hierarchy.md)                                                                                                                                                                                          |
| `sunburst`      | Same nested model as `treemap`                                                              | Same as `treemap`                                                                                                               | works today                                 | Enabled — [hierarchy.md](./hierarchy.md)                                                                                                                                                                                          |
| `boxplot`       | `[[min, Q1, median, Q3, max], ...]`, positional                                             | `NumericWide` / `TimeSeriesWide` matched by field-name convention                                                               | works today                                 | Enabled — [multi-value.md](./multi-value.md)                                                                                                                                                                                      |
| `candlestick`   | `[[open, close, lowest, highest], ...]` — **OCLH**, not OHLC (see below)                    | `TimeSeriesWide` with `open`/`high`/`low`/`close` fields                                                                        | works today                                 | Enabled — [multi-value.md](./multi-value.md)                                                                                                                                                                                      |
| `heatmap`       | `[[xIndex, yIndex, value], ...]` against **two category axes** (see below)                  | `NumericWide` pivoted to a category x category matrix                                                                           | works today                                 | Enabled — [heatmap-matrix.md](./heatmap-matrix.md)                                                                                                                                                                                |
| `map`           | `[{ name: <regionName>, value }, ...]` plus a GeoJSON registered via `registerMap`          | Any frame with a region-name string field and a numeric field                                                                   | needs a reshape or an out-of-contract frame | Enabled — routes to the geo panel; draws markers (`scatter`) and routes (`lines`) on `geo`, not a `map` series — [geo parity](../src/modules/geo/parity.md)                                                                       |
| `parallel`      | `[[d0, d1, ..., dn], ...]`; one row per polyline, one `parallelAxis` per dimension          | `NumericWide` — every numeric field becomes an axis                                                                             | works today                                 | Enabled — [multivariate.md](./multivariate.md)                                                                                                                                                                                    |
| `lines`         | `[{ coords: [[x1, y1], [x2, y2], ...] }, ...]`; polylines in cartesian, geo or single axis  | Route layer's first frame: rows with a position through the layer's location mode ([route.ts](../src/lib/echarts/geo/route.ts)) | works today                                 | Throws as a `SeriesType` — the geo panel registers `LinesChart` for its routes (`coords` on `geo`); no cartesian `lines` — [geo parity](../src/modules/geo/parity.md)                                                             |
| `graph`         | `data`/`nodes` plus `links`/`edges`; arbitrary topology, cycles allowed                     | Node graph nodes + edges frames                                                                                                 | works today                                 | Enabled — [graph-wide.md](./graph-wide.md)                                                                                                                                                                                        |
| `sankey`        | `data`/`nodes` plus `links`/`edges`, **DAG only** (see below)                               | Node graph nodes + edges frames                                                                                                 | works today (converter breaks cycles)       | Enabled — [graph-wide.md](./graph-wide.md)                                                                                                                                                                                        |
| `funnel`        | `[{ name, value }, ...]`; same slice model as `pie`                                         | Same as `pie`                                                                                                                   | works today                                 | Enabled — [part-to-whole.md](./part-to-whole.md)                                                                                                                                                                                  |
| `gauge`         | `[{ name, value }, ...]`, normally one item                                                 | Any numeric frame reduced to a single value                                                                                     | works today                                 | Enabled — [gauge parity](../src/modules/gauge/parity.md)                                                                                                                                                                          |
| `pictorialBar`  | Bar data (`number[]` or `[[x, y]]`) plus a `symbol` (path/image) per item                   | Same as `bar`                                                                                                                   | good fit, needs a converter                 | Throws                                                                                                                                                                                                                            |
| `themeRiver`    | Flat `[[time, value, name], ...]` triples (see below)                                       | `TimeSeriesLong`, or wide/multi (one layer per numeric field)                                                                   | works today                                 | Enabled — [stream.md](./stream.md)                                                                                                                                                                                                |
| `chord`         | `data`/`nodes` plus `links`/`edges` with weights; new in 6.0.0 (see below)                  | Node graph nodes + edges frames                                                                                                 | works today                                 | Enabled — [graph-wide.md](./graph-wide.md)                                                                                                                                                                                        |
| `custom`        | No fixed spec — whatever `renderItem` reads, addressed through `encode`                     | Anything, by construction                                                                                                       | works today                                 | Enabled — the state timeline and status history draw `custom` bars; the binned heatmap and the geo panel's GeoJSON layer use `CustomChart` — [heatmap-binned.md](./heatmap-binned.md), [geo parity](../src/modules/geo/parity.md) |

### Counts

Resolving the constituent arrays of `supportedChartSeriesTypes` gives **23
routing tokens** — 20 ECharts series types and the `histogram`, `flamegraph` and
`stat` tokens:

| Array                      | Defined in                          | Members                                       |
| -------------------------- | ----------------------------------- | --------------------------------------------- |
| `cartesianTimeSeriesTypes` | `src/editor/cartesian.ts`           | `line`, `bar`, `scatter`, `effectScatter` (4) |
| `multiValueSeriesTypes`    | `src/editor/cartesian.ts`           | `candlestick`, `boxplot` (2)                  |
| —                          | literal in `registry.ts`            | `histogram` (1)                               |
| `heatmapSeriesTypes`       | `src/editor/constants.ts`           | `heatmap` (1)                                 |
| `multivariateSeriesTypes`  | `src/editor/radar.ts`               | `radar`, `parallel` (2)                       |
| `partToWholeSeriesTypes`   | `src/editor/pie.ts`                 | `pie` + `funnel` (2)                          |
| `gaugeSeriesTypes`         | `src/editor/gauge.ts`               | `gauge` (1)                                   |
| `hierarchySeriesTypes`     | `src/editor/constants.ts`           | `treemap`, `sunburst`, `flamegraph` (3)       |
| `relationsSeriesTypes`     | `src/editor/relations/constants.ts` | `graph`, `sankey`, `chord` (3)                |
| `streamSeriesTypes`        | `src/editor/stream.ts`              | `themeRiver` (1)                              |
| `timelineSeriesTypes`      | `src/editor/timeline.ts`            | `custom` (1)                                  |
| `geoSeriesTypes`           | `src/editor/geo.ts`                 | `map` (1)                                     |
| `statSeriesTypes`          | `src/editor/stat.ts`                | `stat` (1)                                    |

4 + 2 + 1 + 1 + 2 + 2 + 1 + 3 + 3 + 1 + 1 + 1 + 1 = **23**. The remaining 3 of the
26 `SeriesType` members — `tree`, `lines`, `pictorialBar` — throw from
`resolveChartModule`.

The **relations** family is complete: `graph`, `sankey` and `chord` all consume
the identical node/link model, differing only in layout (and, for sankey, in the
cycle policy its layout forces). `lines` is the one member of ECharts' relationship
group left out, because it needs coordinate-pair polylines, which no Cartesian
frame carries; the geo panel draws its `lines` series from route points instead.
See the [Relations parity guide](../src/modules/relations/parity.md).

"Identical input" is literal. `getInitialData` in `GraphSeries.ts`, `SankeySeries.ts`
and `ChordSeries.ts` reads the same two keys with the same precedence, then builds
the graph with the shared `createGraphFromNodeEdge` helper:

```javascript
const edges = option.edges || option.links || [];
const nodes = option.data || option.nodes || [];
```

So one `{ nodes, links }` model feeds all three, and switching between them is a
layout change rather than a data change. What differs:

| Series   | Coordinate system         | Topology accepted        | Link `value` |
| -------- | ------------------------- | ------------------------ | ------------ |
| `graph`  | own `View` (self-created) | any digraph, cycles fine | optional     |
| `sankey` | self-layout (`box`)       | **DAG only**             | **required** |
| `chord`  | pinned `'none'`           | any digraph, cycles fine | required     |

`sankey` sizes each ribbon from `edge.getValue()` (`edgeDy = +edge.getValue() * minKy`
in `sankeyLayout.ts`), so a link without a numeric value collapses to zero height.
`graph` uses link values only for tooltips and `visualMap`; edge thickness comes from
`lineStyle.width`.

All three are **hand-built only** — `getInitialData` reads `option.data`/`nodes`/`links`
literally and never goes through `getSource()`, so an ECharts `dataset` is invisible to
them and a converter must emit arrays.

Several chart families register `CustomChart`.
The binned heatmap renders through it (`src/lib/echarts/options/binnedHeatmap.ts`),
and `resolveChartModule('custom')` routes to the timeline family, whose state
timeline and status history draw their bars with it.

## Why flat frames are the crux

A Grafana `DataFrame` is column-oriented: a list of fields, each with a `values`
array. ECharts' `dataset.source` accepts exactly that shape — an object keyed by
column name, `{ product: [...], count: [...] }` — which is the closest ECharts
gets to a native frame. Two things stop that from being the obvious answer.

**`seriesLayoutBy` does not work in the key-value form.** The dataset handbook is
explicit: _"we don't support `seriesLayoutBy` in this format right now"_. Row/
column transposition is only available for the 2D-array `dataset.source`. A
frame is inherently column-per-field, so the one knob that would let a caller
reinterpret a frame as row-major is unavailable precisely where it would matter.

**The plugin does not use `dataset` at all.** Nothing under `src/` sets
`dataset`, and `encode` appears in exactly one place — the custom binned-heatmap
series (`src/lib/echarts/options/binnedHeatmap.ts`). Every converter in
`src/lib/echarts/converters/` hand-builds `series.data` arrays. Consequently
`DatasetComponent` and `TransformComponent` are not registered either (see
[Registration gap](#registration-gap)). Dataset support is therefore a latent
capability, not a current one.

### Which series can see a `dataset`

The dividing line in the 6.1.0 source is whether a series model's
`getInitialData` goes through `seriesModel.getSource()` — which resolves the
dataset chain via `SourceManager` — or reads `option.data` literally.

**Dataset-aware** (`getSource()`-backed, so a `dataset` + `encode` is visible):

| Series                                                          | Mechanism                                                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `line`, `bar`, `scatter`, `effectScatter`, `parallel`, `custom` | `createSeriesData(...)` with `useEncodeDefaulter`                                                                   |
| `heatmap`                                                       | `createSeriesData(null, this, { generateCoord: 'value' })`                                                          |
| `pie`, `funnel`, `map`                                          | `createSeriesDataSimply` with `coordDimensions: ['value']` + a name-based encoder                                   |
| `candlestick`, `boxplot`                                        | `createSeriesDataSimply` via `WhiskerBoxCommonMixin`; boxplot also ships a `registerTransform` (`boxplotTransform`) |

**Hand-built only** — `getInitialData` reads `option.data` / `option.nodes` /
`option.links` directly and can never see a dataset:

`tree`, `treemap`, `sunburst`, `sankey`, `graph`, `chord`, `themeRiver`, `lines`.

**Two corrections to the commonly-cited split.** `radar` and `gauge` are usually
grouped with the hand-built-only series; the source says otherwise. Both route
through `createSeriesDataSimply`, hence through `getSource()`:

- `radar` — `createSeriesDataSimply(this, { generateCoord: 'indicator_', generateCoordCount: Infinity })`.
  The object form of `opt` means `encodeDefine: seriesModel.getEncode()` is
  populated, so `encode` is honoured.
- `gauge` — `createSeriesDataSimply(this, ['value'])`. The **array** form skips
  the `encodeDefine` branch entirely, so a dataset would be read but
  `series.encode` ignored. See the [Unverified](#unverified) note.

The ECharts handbook's own list ("line, bar, pie, scatter, effectScatter,
parallel, candlestick, map, funnel, custom") is stale — it omits `heatmap` and
`boxplot`, both of which are dataset-aware in 6.1.0 — and its "cannot be edited
in dataset" set names only `treemap`, `graph` and `lines`, which understates the
real hand-built group above.

## Callouts

### Native heatmap needs two category axes, and fails silently in production

`series.heatmap` on `cartesian2d` requires both axes to be `type: 'category'`
**and** to be on-band (`boundaryGap: true`). ECharts enforces this with two
throws in `HeatmapView.prototype._renderOnGridLike`:

```js
if (process.env.NODE_ENV !== 'production') {
  if (!(xAxis.type === 'category' && yAxis.type === 'category')) {
    throw new Error('Heatmap on cartesian must have two category axes');
  }
  if (!(xAxis.onBand && yAxis.onBand)) {
    throw new Error('Heatmap on cartesian must have two axes with boundaryGap true');
  }
}
```

Both live inside the `__DEV__` guard, so a production build **strips them**.
Feed a native heatmap a `time` x-axis and it does not error — it computes a band
width from a non-band axis and quietly misrenders. Silent misrendering, not a
crash, is the hard justification for drawing continuous-axis heatmap cells with a
custom series instead: see [heatmap-binned.md](./heatmap-binned.md). The native
series is reserved for the genuine category x category case,
[heatmap-matrix.md](./heatmap-matrix.md).

### Candlestick is OCLH, not OHLC

`CandlestickSeriesModel.defaultValueDimensions` is, in order, `open`, `close`,
`lowest`, `highest`. So a positional data row is
`[open, close, lowest, highest]` — **index 1 is close and index 3 is high**,
the opposite of the OHLC ordering every financial datasource emits.

The plugin resolves this by reordering at build time:
`src/lib/echarts/converters/multiValueCartesian.ts` looks up a field for each of
`CANDLESTICK_FIELDS = ['open', 'high', 'low', 'close']` and then emits
`rowValues([open, close, low, high], row)`.

If the plugin ever moves to `dataset`, the columns do **not** need reordering —
`encode` can remap them. For a source in `[time, open, high, low, close]` column
order:

```js
encode: { x: 0, y: [1, 4, 3, 2] }; // open, close, lowest, highest
```

Cross-reference [multi-value.md](./multi-value.md) for the field-name convention
and the boxplot five-number summary.

### `coordinateSystemUsage: 'data' | 'box'`

New in ECharts 6.0.0 and present in 6.1.0 — `CoordinateSystemUsageOption` is
declared in the shipped types and read by
`lib/core/CoordinateSystem.js`. It distinguishes two ways a component can attach
to a coordinate system:

- `'data'` — _"Each data item is laid out based on a coord sys."_ The default
  for series, for backward compatibility.
- `'box'` — _"The overall bounding rect or anchor point is calculated based on a
  coord sys."_ The default for non-series components.

Five series declare `coordinateSystemUsage: 'box'` in their `defaultOption`:
**`pie`, `funnel`, `tree`, `treemap`, `sankey`** — `funnel` is the one most often
missed in summaries of this set. `sunburst`, `chord`, `gauge` and `radar` declare no
usage at all and fall back to the series default `'data'`, with `chord` pinning
`coordinateSystem: 'none'`.

The correction that matters: `'box'` means **the whole chart is laid out inside
one cell** of the host coordinate system (matrix or calendar), which is what
makes small-multiple pies-in-a-grid work. It does **not** mean a pie is
positioned per data point on a cartesian or geo plane. Declaring
`coordinateSystemUsage: 'data'` on a non-series component is an explicit error in
dev builds:
`coordinateSystemUsage "data" is not supported in non-series components.`

### themeRiver: the near-miss that landed

`series.themeRiver.data` is a flat array of `[time, value, name]` triples —
structurally almost exactly a Grafana `TimeSeriesLong` frame with a time field, a
numeric field and one string label field. It was the closest any unimplemented
ECharts series got to an in-contract frame, and it is now **implemented**: see
[stream.md](./stream.md) for the contract (which also accepts wide/multi frames,
one layer per numeric field) and [stream-sources.md](./stream-sources.md) for the
queries that produce it.

Two catches, both still true:

1. **No `dataset` support.** `ThemeRiverSeriesModel.prototype.getInitialData`
   filters `option.data` directly; the source never passes through
   `getSource()`.
2. **The main river must span the full period.** The option reference states
   that you must _"provide an event or theme with a complete time quantum as
   main river"_, that other themes' missing points default to `0`, and that
   _"[o]nce they are beyond the main river, the layout would be wrong"_, because
   a baseline is computed per ribbon.

Worth noting against the second point: 6.1.0's
`ThemeRiverSeriesModel.prototype.fixData` **does** perform the zero-fill itself.
It collects the union of all time keys across layers and appends
`[timeValue, 0, name]` for every layer/time combination that is missing. So a
converter does not have to pad the frame — but it does have to guarantee that at
least one layer covers the full range, since the union of observed timestamps is
all `fixData` has to work from. `frameToStream` relies on exactly this and emits
observed timestamps only.

A third catch found while implementing it: **object data items are impossible.**
`getInitialData` filters the raw data with `dataItem[2] !== undefined` and
`fixData` indexes `[0]`/`[1]`/`[2]`, so `{ value, itemStyle }` items are silently
dropped — per-layer color has to go through the series palette, which ECharts
resolves by item _name_. See [stream.md](./stream.md).

### Sankey is DAG-only

`sankeyLayout.js` runs Kahn's algorithm over the link set and hard-fails on a
cycle:

```js
throw new Error('Sankey is a DAG, the original data has cycle!');
```

This throw is **not** behind `__DEV__`, so it takes the panel down in production
too. The natural Grafana source for a sankey is a node graph edges frame — and
service graphs routinely contain cycles (retries, bidirectional RPC, A→B→A call
chains). Any sankey converter therefore needs an explicit cycle policy (detect
and drop back-edges, or refuse and fall back) rather than passing edges through.
`graph` and `chord` have no such restriction. See
[graph-wide.md](./graph-wide.md) for the edges/nodes frame format.

**Implemented** in `src/lib/echarts/relations/converters/dag.ts`: the sankey path drops
self-loops, merges duplicate `source → target` pairs, and removes back-edges found
by a deterministic depth-first traversal, before the links reach ECharts. It runs
unconditionally — the only alternative to breaking a cycle is crashing, so there is
no user option — and reports the number of links removed, which the panel surfaces
as a note. See the cycle policy section in
[`src/modules/relations/parity.md`](../src/modules/relations/parity.md).

### Chord is new in 6.0.0

`series.chord` was added in **ECharts 6.0.0**; the option reference tags it
`version 6.0.0`. It is unrelated to the `chord` series that existed in ECharts 2
and was removed in ECharts 3 — the old one was a different implementation with a
different option surface, so pre-3.x examples do not apply.

Its data model is the node/link graph model:
`ChordSeriesModel.prototype.getInitialData` reads
`option.edges || option.links` and `option.data || option.nodes`, then builds a
graph with `createGraphFromNodeEdge`. So it consumes the same input as `graph`
and `sankey`, without the DAG restriction.

## Geo and map

The geo coordinate system is in scope: the geo panel is on `main`
(`src/modules/geo`), and `map` is its routing token. The panel does not draw a
`map` series. It registers `GeoComponent`, `LinesChart` and the country vector
basemap with `echarts.registerMap` in `src/lib/echarts/geo/basemap.ts`, from an
async chunk, so the other panels and the standalone viz bundle stay free of the
basemap data and of the GeoJSON parser. A markers layer is a `scatter` series on
`geo`, a heatmap layer is a `heatmap` series on `geo`, a route layer is a `lines`
series on `geo` ([route.ts](../src/lib/echarts/geo/route.ts)), and a GeoJSON layer
is a `custom` series on `geo` ([geojson.ts](../src/lib/echarts/geo/geojson.ts)).
See [geo parity](../src/modules/geo/parity.md).

## Registration gap

Each module in `src/lib/echarts/families/` registers the charts and components
its family needs so webpack can tree-shake unused code.
Currently registered:

- **Series** — `LineChart`, `BarChart`, `ScatterChart`, `EffectScatterChart`,
  `CandlestickChart`, `BoxplotChart`, `PieChart`, `FunnelChart`, `GaugeChart`,
  `RadarChart`, `ParallelChart`, `TreemapChart`, `SunburstChart`, `GraphChart`,
  `SankeyChart`, `ChordChart`, `ThemeRiverChart`, `CustomChart`, `HeatmapChart`
  (19).
- **Components** — `GridComponent`, `TooltipComponent`, `LegendComponent`,
  `TitleComponent`, `AxisPointerComponent`, `BrushComponent`, `RadarComponent`,
  `ParallelComponent`, `SingleAxisComponent`, `VisualMapContinuousComponent`,
  `VisualMapPiecewiseComponent`, `MarkLineComponent`, `MarkAreaComponent`.
- **Features** — `LegacyGridContainLabel` (required in ECharts 6 or
  `grid.containLabel` is a no-op) and `LabelLayout`.
- **Renderer** — `CanvasRenderer`.

The geo panel adds the `geo` coordinate system in `src/lib/echarts/geo/basemap.ts`
with `GeoComponent` and `LinesChart`, from its async chunk, together with the
registered basemap. It does not import `MapChart`, because it draws no `map`
series.

Not registered and relevant here: `DatasetComponent` and `TransformComponent`
(no dataset path today), `DataZoomComponent`, `ToolboxComponent` (present but
commented out), `MarkPointComponent`, `MatrixComponent` and `CalendarComponent`
(the two box coordinate systems that `coordinateSystemUsage: 'box'` targets).

What each roadmap type would additionally need to import from `echarts/charts`
(and, where applicable, `echarts/components`):

| Roadmap type   | Chart import        | Extra component import                                                                                                                                 |
| -------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tree`         | `TreeChart`         | none — self-contained                                                                                                                                  |
| `parallel`     | `ParallelChart`     | **registered** — its `install` calls `use(ParallelComponent)` internally                                                                               |
| `lines`        | `LinesChart`        | **registered** with the geo panel's basemap for its route layers; a cartesian `lines` series would need `GridComponent` (already registered)           |
| `graph`        | `GraphChart`        | **registered** — ships its own `View` coordinate system, so nothing extra was needed                                                                   |
| `sankey`       | `SankeyChart`       | **registered** — self-contained (box layout, no coordinate component)                                                                                  |
| `gauge`        | `GaugeChart`        | **registered** — `GaugeChart` is in `src/lib/echarts/families/gauge.ts`                                                                                |
| `pictorialBar` | `PictorialBarChart` | none — shares the bar grid layout, which `GridComponent` already covers                                                                                |
| `themeRiver`   | `ThemeRiverChart`   | **registered** — needs **`SingleAxisComponent`**, since `ThemeRiverSeriesModel.dependencies = ['singleAxis']` and its `install` does _not_ register it |
| `chord`        | `ChordChart`        | **registered** — self-contained (pins `coordinateSystem: 'none'`)                                                                                      |
| `map`          | `MapChart`          | not needed — the geo panel draws its layers on `geo`; `src/lib/echarts/geo/basemap.ts` registers `GeoComponent`, `LinesChart` and the basemap          |

Adopting `dataset` for any series would additionally require registering
`DatasetComponent` (and `TransformComponent` if ECharts-side transforms such as
`boxplotTransform` are used).

## Unverified

Two items were checked but are recorded with reservations:

- **`gauge` `dataset` support — partially verified, behaviour unconfirmed.**
  `GaugeSeriesModel.prototype.getInitialData` calls
  `createSeriesDataSimply(this, ['value'])`, and `createSeriesDataSimply` reads
  `seriesModel.getSource()`, so the dataset chain _is_ resolved. But the array
  form of its `opt` argument bypasses the
  `extend({ encodeDefine: seriesModel.getEncode() }, opt)` branch, so
  `series.encode` is not applied. Whether a `dataset` + gauge combination
  actually renders sensibly end to end was not tested and is not documented.
- **`lines` `value` semantics — now resolved**, recorded here because the option
  reference still does not state it. `getInitialData` builds
  `new SeriesData(['value'], this)` — a single value dimension — with a custom getter
  that yields `NaN` for a bare coordinate-array item and reads `dataItem.value` for an
  object item. So `value` is tooltip/`visualMap` metadata only and never affects
  geometry, which comes exclusively from `coords`.
- **`treemap` parent auto-summing — verified in source, undocumented upstream.**
  Both `TreemapSeries.js` and `SunburstSeries.js` define a private
  `completeTreeValue(dataNode)` that post-order traverses the tree and, with the
  comment _"If value of none-leaf node is not set, calculate it by suming up the
  value of all children"_, assigns the child sum whenever a node's value is
  `null` or `NaN`. Array-valued nodes use element `0`. So a converter may leave
  interior node values unset.

## References

- ECharts option reference (all series): https://echarts.apache.org/en/option.html
- ECharts dataset handbook (dataset support list, `seriesLayoutBy` limitation):
  https://echarts.apache.org/handbook/en/concepts/dataset/
- Option reference source (verbatim text quoted above lives here):
  https://github.com/apache/echarts-doc/tree/master/en/option/series
- `series.themeRiver.data` "main river" note:
  https://github.com/apache/echarts-doc/blob/master/en/option/series/themeRiver.md
- `series.chord` (tagged version 6.0.0):
  https://github.com/apache/echarts-doc/blob/master/en/option/series/chord.md
- ECharts 6 upgrade guide (`grid.containLabel`, coordinate system changes):
  https://echarts.apache.org/handbook/en/basics/release-note/v6-upgrade-guide/
- Import-by-parts / modular registration:
  https://echarts.apache.org/handbook/en/basics/import
- ECharts 6.1.0 source (paths cited above are relative to the published package):
  https://github.com/apache/echarts/tree/6.1.0
- Grafana data plane contract: https://grafana.com/developers/dataplane/
