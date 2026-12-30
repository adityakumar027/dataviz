# Multivariate (radar + parallel coordinates) editor option parity

Covers the ECharts **Multivariate** module ([module.tsx](./module.tsx)), which
renders `seriesType: radar` or `seriesType: parallel` — chosen via the "Chart
type" picker — from the shared multivariate model.

## No core Grafana equivalent

Grafana core has **no radar or parallel-coordinates panel**, so there is no
option-for-option parity target. This doc records what the module exposes and
compares against ECharts semantics rather than a core panel.

## Shared data model

Both render types read the multivariate model (`converters/multivariate.ts`):

- Each **number field** is one **axis** (a radar indicator / a parallel axis).
- Each **row** is one **polygon** (radar) or one **polyline** (parallel). Its name
  joins the non-empty values of all string fields with a space (`prod web-01`), as
  core pie names its "All values" rows. With no string value, the name is the row
  index. The name is the key of the legend toggle and of a `byName` color override.

This is the usual shape of a query result: one row for each item, one number field
for each metric. ECharts uses the same shape
([`radar.indicator`](https://echarts.apache.org/en/option.html#radar.indicator),
[`series-parallel.data`](https://echarts.apache.org/en/option.html#series-parallel.data)),
and so does the viz contract (`registry/chart-types.json`). The data plane calls it
[numeric long](https://grafana.com/developers/dataplane/numeric). Only the first
frame with a number field is read.

The panel also reads the series shape: one number field for each series, with the
labels on the field (numeric multi and numeric wide). The data is this shape when
each frame with a number field has at most one row and no string field. One frame
with no labels, or where no label set has a value on two axes, stays the wide shape with one row: each
field is one axis. The Reduce transformation gives that frame. `seriesToWideFrame` changes it to the wide shape:

- Each **query** and **metric name** (the `__name__` label, else the field name) is
  one **axis**. The axis takes the metric name when each axis has its own, else the
  name of the query. To name an axis, rename the query.
- Each **label set** is one **row**. Its name is the values of the labels that are
  different between the series.
- A label set with no series on an axis has a null value on that axis. A radar draws it at the center of the web. A parallel line skips that axis: it goes straight from the axis before to the axis after.
- The unit and the decimals of an axis come from the first series of the axis.
- More than 10,000 cells (axes × rows, `MULTIVARIATE_MAX_CELLS`) are not drawn. The
  panel shows a data issue that tells you to filter the query.

Because both render types draw the same rows over the same axes, the legend
(`buildRadarLegendItems`, one item for each row) and the tooltip (`dataIndex` → row,
`dimensionIndex` → axis) are shared, and toggling radar↔parallel on a panel draws the
same data.

Radar derives a per-indicator `max` (each axis's outer bound) from the visible rows;
parallel omits it so every axis auto-scales independently (each `parallelAxis` is a
value axis). The standard Min and Max options of a field replace these bounds on its axis.

### Shaping your query

| Query                                                                  | Route                                                                                                            |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| SQL `GROUP BY service`, Elasticsearch terms + metrics, a JSON array    | Works as returned                                                                                                |
| Prometheus instant queries, Format: Time series, one query per metric  | Works as returned. Each query is one axis, with the name of the query. Each label set is one polygon or line     |
| Prometheus / Loki instant queries, Format: Table, one query per metric | Add the **Merge** (or **Join by field**) transformation, so the queries share one frame. The data issue names it |
| Key/value data (`metric,value`) for one item                           | Add the **Transpose** transformation. The data issue names it                                                    |

The dashboard
[multivariate-use-cases.json](../../../lgtm/provisioning/dashboards/multivariate-use-cases.json)
has one panel for each route, on real datasources. To open it, run
`pnpm run server:lgtm` (see [lgtm/README.md](../../../lgtm/README.md)).

The panel does not transpose data by itself: the shape alone cannot show the
orientation (3 rows × 3 number fields are valid either way), and a wrong guess draws
the wrong chart with no error.

## Editor options

| Area                                                                              | ECharts Multivariate                                                                                  | Notes                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chart type                                                                        | "Chart type" picker (Radar / Parallel)                                                                | Panel-level `seriesType`; the radar and parallel option groups gate on the selection (`isRadarSelected` / `isParallelSelected`)                                                                                                                                                                    |
| Color by                                                                          | "Color by" select (`colorByField`), Default tier                                                      | The number field whose value colors each row, for radar and parallel. The values are the axis names. See [Standard options](#standard-field-config-options). Plotly does the same with `line.color` and `colorscale`                                                                               |
| Legend                                                                            | Grafana legend via `addLegendOptions` (no Values)                                                     | One item for each row (polygon / polyline); interactive show/hide (`hideSeriesFrom`) + color (`byName`) persist as field-config overrides on the row name. No calc values: a calc over the axes of one row mixes their units                                                                       |
| Tooltip: mode                                                                     | `tooltip.mode` (Single/Hidden)                                                                        | Maps to the ECharts tooltip trigger. A hover lists every axis of one row, each with the unit of its own field. **All is withdrawn**: it would add nothing to that                                                                                                                                  |
| Axes                                                                              | derived from the multivariate model                                                                   | Number fields become radar indicators / parallel axes; rows become polygons / polylines                                                                                                                                                                                                            |
| Radar shape (Default: Fill area; Advanced: Shape, Line width, Symbol size, Rings) | `series.areaStyle`, `radar.shape`, `series.lineStyle.width`, `series.symbolSize`, `radar.splitNumber` | Each omitted at its default; shown only when Radar is selected                                                                                                                                                                                                                                     |
| Radar tick labels (Advanced: Tick labels)                                         | [`radar.indicator.name`](https://echarts.apache.org/en/option.html#radar.indicator.name)              | Off by default. The name of each axis shows the maximum of that axis on a second line, with the unit and the decimals of its field. The panel makes room for it as for the name. The rings have no labels, because the labels of all axes overlap at the center. Shown only when Radar is selected |
| Parallel style (Default: Smooth; Advanced: Layout, Line width, Line opacity)      | `series.smooth`, `parallel.layout`, `series.lineStyle.width`, `series.lineStyle.opacity`              | Shown only when Parallel is selected. Omitted at their defaults except Line opacity, which defaults to fully opaque rather than ECharts' faint 0.45                                                                                                                                                |
| Animation                                                                         | `animation.enabled` (Advanced)                                                                        | **Off by default** for every family; opt in via the Advanced switch or panel JSON                                                                                                                                                                                                                  |

## Presets

Open Presets in the panel editor to select a starting point ([presets.ts](./presets.ts)). Each preset sets
`seriesType` and all the style options: `radarFillArea`, `radarShape`, `radarLineWidth`, `radarSymbolSize`,
`radarSplitNumber`, `radarTickLabels`, `parallelSmooth`, `parallelLayout`, `parallelLineWidth`, `parallelLineOpacity`. A preset
does not change the field config or the animation option.

| Preset   | Options             | Data rule                                                                       |
| -------- | ------------------- | ------------------------------------------------------------------------------- |
| Radar    | Radar               | Shown for 3 axes or more. Fill area is on for 5 rows or fewer                   |
| Parallel | Parallel, Smooth on | Shown for 2 axes or more. Line opacity is 40 for more than 30 rows, else opaque |

The axes and rows are those of the [shared data model](#shared-data-model). A card shows only when the panel
draws its chart: the supplier asks `getMultivariateIssue`, the data issue function of the panel. Thus data with
no number field, with no rows, with only empty values, or with more cells than `MULTIVARIATE_MAX_CELLS`, has no
presets. Parallel sets Advanced editor mode when it sets Line opacity, because Default editor mode resets Line
opacity. [The preset unit tests](./presets.test.ts) pin these rules. The dashboard
[presets.json](../../../provisioning/dashboards/multivariate/presets.json) has one panel for each data rule
that gives a card. The dashboard
[multivariate-invalid-frames.json](../../../provisioning/dashboards/multivariate/multivariate-invalid-frames.json)
has the data that gives no card: one axis, and all values empty.

## Standard (field-config) options

Keeps the full standard field-config set (Color, Unit, Decimals, Min, Max,
Display name, No value, Thresholds, Value mappings, Data links), customizing only
Color (PaletteClassic, byValue + bySeries). Unit and Decimals apply to each axis,
because each axis is one field. Min and Max set the range of each axis: a `byName`
override on one field sets the bounds of that axis only. On radar, Min is the center
and Max is the outer ring. A value outside the range draws at the nearest end of the axis, and the tooltip shows the value of the field. When Max
is not set, radar uses the largest visible value, and parallel auto-scales. When that
largest value is not above Min, each polygon draws at the center of that radar axis.

The color of a row is the first of these that applies:

1. A `byName` fixed-color override on the name of the row.
2. The color that the Color scheme gives to the value of the Color by field in the row. This applies
   only when the scheme colors by value: From thresholds, or a continuous scheme. Value mappings with
   a color apply too. When Color by is not set, the first number field colors the rows. When Color by
   names no axis, for example after a rename of the field, this rule does not apply. A row with no
   value on that field keeps its palette color.
3. The classic palette color of the row index.

Thus a panel with the classic palette draws the same with and without Color by. The legend shows the
color of each row. A continuous scheme uses the Min and Max of the Color by field. When they are not
set, it uses the range of the values of that field, as each parallel axis does. This is different from
the core panels, which use the range of all the number fields unless Field min/max is on. With that
range, one axis with large values gives each row the same color.

A "Hide in area" (`custom.hideFrom.viz`) override on a number field has
no effect, because that field is an axis, not a polygon. Hide a row from the legend
instead. The Legend and Tooltip toggles apply only in an override with the "Fields with
name" matcher. `custom.hideFrom.legend` on the name of a row removes the legend item of
that row. `custom.hideFrom.tooltip` on the name of a row removes the tooltip of that row.
`custom.hideFrom.tooltip` on the name of a number field removes the tooltip row of that
axis.

Reverse (`custom.axisReverse`) is an option of this panel, not a standard option. It shows
only in an override. On a parallel chart, it sets
[`parallelAxis.inverse`](https://echarts.apache.org/en/option.html#parallelAxis.inverse) on
the axis of the field: the direction of the axis is reversed. Use it when a small value is good
(latency), so that the good end of each axis points the same way. A radar axis has no
`inverse` in ECharts, so the option has no effect on a radar. The dashboard
[parallel-basic.json](../../../provisioning/dashboards/multivariate/parallel-basic.json) has a
panel with one reversed axis.

## Options reviewed and not added

The spike [grafana/dataviz#861](https://github.com/grafana/dataviz/issues/861) compared
the editor with ECharts and with radar and parallel charts in other tools. These
options are not in the editor, each for the reason given.

| Option                                    | ECharts API                                                                                              | Reason                                                                                                                                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Axis expand (parallel)                    | [`parallel.axisExpandable`](https://echarts.apache.org/en/option.html#parallel.axisExpandable)           | ECharts suggests it for more than 50 axes. It uses a click, which the tooltip pin uses. Remove axes with the Organize fields transformation.                                                                                                    |
| Axis selection style or switch (parallel) | [`parallelAxis.areaSelectStyle`](https://echarts.apache.org/en/option.html#parallelAxis.areaSelectStyle) | The selection is always on. A switch or a style option adds nothing. Known defects: a refresh removes the selection, and the selection box has a fixed light blue color ([grafana/dataviz#881](https://github.com/grafana/dataviz/issues/881)). |
| Show or hide the axis names (radar)       | [`radar.axisName.show`](https://echarts.apache.org/en/option.html#radar.axisName.show)                   | A radar with no axis names cannot be read.                                                                                                                                                                                                      |
| Split area switch (radar)                 | [`radar.splitArea.show`](https://echarts.apache.org/en/option.html#radar.splitArea.show)                 | The panel draws no bands, because no core Grafana panel has them. A switch to show them adds no data.                                                                                                                                           |
| Symbol shape (radar)                      | [`series-radar.symbol`](https://echarts.apache.org/en/option.html#series-radar.symbol)                   | Symbol size sets or hides the points, and color separates the rows.                                                                                                                                                                             |
| Value labels (radar)                      | [`series-radar.label`](https://echarts.apache.org/en/option.html#series-radar.label)                     | Too many labels with more than two polygons. The tooltip shows the values.                                                                                                                                                                      |
| Start angle and direction (radar)         | [`radar.startAngle`](https://echarts.apache.org/en/option.html#radar.startAngle), `radar.clockwise`      | No effect on how the data reads.                                                                                                                                                                                                                |
| Sort the rows                             | None                                                                                                     | The order sets the draw order, the legend order, and the palette color of each row, because a row takes the color of its row index. A `byName` color override or the Color by option keeps a color on its row. Use the Sort by transformation.  |
| Row limit                                 | None                                                                                                     | Use the Limit transformation. The panel stops at 10,000 cells (`MULTIVARIATE_MAX_CELLS`).                                                                                                                                                       |
| String fields as category axes (parallel) | [`parallelAxis.type`](https://echarts.apache.org/en/option.html#parallelAxis.type) `category`            | The string fields name the rows, so this changes the data model.                                                                                                                                                                                |
| Log axes (parallel)                       | `parallelAxis.type` `log`                                                                                | No use case yet.                                                                                                                                                                                                                                |
| Drag to change the axis order (parallel)  | None                                                                                                     | ECharts has no support. The Organize fields transformation sets the order.                                                                                                                                                                      |

## Notes / gaps

- Data model: see [Shared data model](#shared-data-model) — radar and parallel
  share the multivariate model, so a panel toggles between them on one dataset.
- Editor mode: each type's Advanced options reset to their defaults in Default
  editor mode (`applyRadarEditorModeDefaults` / `applyParallelEditorModeDefaults`),
  so an untouched panel renders unchanged.
- Parallel per-line color rides on each data item's `lineStyle.color` (ECharts has
  no per-line `itemStyle` for parallel), resolved from the color of the row.
- **A hover highlights one row.** A hover on a polygon or a polyline dims the other
  rows (`series.emphasis.focus: 'self'`). A hover on a legend row does the same for
  each visible row with that name (`getLegendHighlightTargets`). With Shared crosshair
  or Shared tooltip, a hover on a series of that name in another panel does it too
  ([timeseries](../cartesian/parity/timeseries.md#notes--gaps)). Rows can have the
  same name, and the legend hover gives only the name. A pinned tooltip
  keeps its row highlighted while the cursor moves to other rows. There is no
  editor option.
- **A legend hover on a row outside a parallel axis selection shows no row.** A drag
  on a parallel axis selects a value range, and ECharts does not draw the rows
  outside the range. A hover on the legend row of such a row dims the drawn rows,
  and the row itself stays not drawn. The rows come back when the pointer leaves
  the legend. The chart module cannot read the axis selection.
- **No proximity hover** for either render type — hovering _near_ a polygon or
  polyline does nothing; you must be on it. This is by design, not a gap. The
  proximity gate (`tooltip/proximity.ts`) admits only `line` / `scatter` /
  `effectScatter`, and the family fails three of its structural preconditions:
  `findHoveredPoint` opens with `containPixel({ gridIndex: 0 })` and neither
  coordinate system builds a `grid`; ECharts' `Parallel` implements no
  `convertToPixel` / `convertFromPixel` (and `Radar`'s are `Not implemented.`
  stubs), which the snap and the y-distance test both call; and proximity keys on
  `seriesIndex`-per-series, while this family emits _one_ series whose polygons /
  polylines are `dataIndex` entries. The "snap on x, pick on y" rule is also
  meaningless here — a parallel cursor sits _between_ N axes, so the honest hit
  test is perpendicular distance to a polyline segment, a different algorithm.
  Both types therefore rely on ECharts' native `trigger: 'item'` hit-testing.
- **Parallel data links need a click on the line**, and re-pinning costs an extra
  one. The data-link footer only renders while the tooltip is pinned, and the pin
  path replays the click into ECharts as `showTip { seriesIndex, dataIndex }`.
  ECharts cannot service that for a parallel coordinate system — it resolves the
  point through `findPointFromSeries`, which calls `coordSys.dataToPoint(values)`
  with one argument, while `Parallel.prototype.dataToPoint(value, dim)` needs the
  dimension and throws without it. (Radar sidesteps this by defining
  `getTooltipPosition`, checked first; parallel defines neither.) `replayTip`
  swallows the throw, so the pin still lands on the content the preceding hover
  produced. The cost is that clicking straight from one pinned line to another
  finds the model already cleared by the dismiss, so that click leaves the
  tooltip unpinned; moving the cursor re-hovers and the next click pins. The
  positional form of `showTip` is not a workaround — it emits nothing for a
  parallel coordinate system even when `findHover` lands on the polyline.
- Parallel sizes its own layout box (`getParallelComponent`) rather than a
  `grid`, and there is no `containLabel` for this coordinate system, so label
  room is reserved in literal px. ECharts' defaults (80/80/60/60) spent about
  two-thirds of a panel on padding. The horizontal and vertical boxes are not
  rotations of each other: with `vertical`, ECharts draws each axis name past the
  _right_ end of its axis and left-aligned, making that side a name column.
- Label allowances in both families are deliberately generous rather than
  minimal. ECharts anchors tick labels and axis names with
  `textBaseline: 'middle'`, so half the line box overhangs the anchor — and the
  jsdom canvas these values are measured against reports where the anchor landed,
  not how far the glyphs reach from it. Sizing the parallel name row from the
  anchor plus half the font looked correct in the measurements and still clipped
  the top of the axis names in a real browser; the same miss clipped radar's top
  indicator on short panels. Hence `LABEL_HALF_LINE` and the tightened
  `RADAR_AXIS_NAME_GAP`. Measure anchors in jsdom, but budget for glyphs it
  cannot see.
- **Radar cannot be fitted to the canvas as precisely as parallel.** It takes no
  layout box — `RadarModel` declares no `layoutMode = 'box'`, so
  `left`/`top`/`right`/`bottom` are ignored — and its `radius` is a percentage of
  `min(canvas width, canvas height) / 2`, with the indicator names hanging
  _outside_ that radius. Because the names cost a fixed number of px while the
  radius is a proportion, no single percentage is ideal at every panel shape:
  wide panels (what Grafana mostly renders) are limited by the cheap vertical
  name gap, near-square ones by the wide side labels. `RADAR_OUTER_RADIUS` is set
  to 75% — matching `PIE_OUTER_RADIUS`, and up from ECharts' 50%, which drew the
  web at a quarter of the panel's smaller dimension. Fitting the labels exactly
  would mean giving the option build the panel's pixel size, which
  `useChartOption` deliberately memoizes away so a resize does not rebuild the
  option; that trade is not worth making for one family.
- Radar also has no way to reserve space for a _native_ ECharts legend (again,
  no box), so it shrinks its radius instead. The default Grafana DOM legend needs
  none of this — `VizLayout` sizes the canvas before the chart mounts.

## ECharts API support

High-level [ECharts option](https://echarts.apache.org/en/option.html) components
used by this module. See [multivariate.ts](../../lib/echarts/families/multivariate.ts) for the
registered runtime surface.

| ECharts API                                                                       | Status          | Notes                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `series` (radar)                                                                  | Supported       | `seriesType: radar`; Advanced area / line width / symbol size.                                                                                                                                                                                |
| `series` (parallel)                                                               | Supported       | `seriesType: parallel`; Default smooth + Advanced line width / opacity; per-line color via each data item's `lineStyle`.                                                                                                                      |
| `radar` (coordinate system)                                                       | Supported       | One indicator per number field; web radius sized past ECharts' default and themed web and indicator names. The alternating bands are off. No box layout — see Notes.                                                                          |
| `parallel` / `parallelAxis` (coordinate system)                                   | Supported       | One value axis per number field (auto-scaling); Advanced `parallel.layout` (Horizontal / Vertical). Layout box and themed axis labels/names via `parallel.parallelAxisDefault`.                                                               |
| `legend`                                                                          | Supported       | Grafana DOM legend (`addLegendOptions`); native legend hidden. One item per row. Interactive show/hide + color persist as field-config overrides on the row name.                                                                             |
| `tooltip`                                                                         | Supported       | Rendered by a React `@grafana/ui` `VizTooltip` overlay; one row per axis, each with its field's formatter and data links at the hovered row (shared by radar and parallel). Single/Hidden only.                                               |
| `animation`                                                                       | Supported       | Off by default for every family; opt in via the Advanced switch or `animation.enabled` in panel JSON.                                                                                                                                         |
| `color` / `textStyle`                                                             | Supported       | Derived from the Grafana theme.                                                                                                                                                                                                               |
| `grid` / `xAxis` / `yAxis`                                                        | Not implemented | Radar and parallel use their own coordinate systems, not cartesian.                                                                                                                                                                           |
| `parallelAxis.areaSelectStyle` (axis range selection)                             | Supported       | On by default in ECharts. A drag on an axis selects a range, and the lines out of the range fade. The panel sets no style for it, and a refresh removes the selection ([grafana/dataviz#881](https://github.com/grafana/dataviz/issues/881)). |
| `visualMap`                                                                       | Not implemented | The Color by option colors the rows with the Grafana Color scheme, so the panel does not use it.                                                                                                                                              |
| `markLine` / `markArea` / `axisPointer` / `brush` / `dataZoom`                    | Not implemented | Components for cartesian coordinates (`brush` also for geo). Not applicable here.                                                                                                                                                             |
| `toolbox` / `dataset` / `title` / `graphic` / `timeline` / `aria`                 | Not implemented | Not registered.                                                                                                                                                                                                                               |
| Other coordinate systems (`polar` / `singleAxis` / `geo` / `calendar` / `matrix`) | Not implemented | —                                                                                                                                                                                                                                             |
