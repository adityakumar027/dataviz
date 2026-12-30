# Time series editor option parity

Covers the ECharts **Cartesian** module ([../module.tsx](../module.tsx)) rendering
`seriesType: line`, compared against core Grafana's **Time series** panel
([`public/app/plugins/panel/timeseries/module.tsx`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/timeseries/module.tsx)).

The Cartesian module is family-fixed: line/bar/scatter share one panel and are
selected per field via the `seriesType` override, so this doc, [barchart.md](./barchart.md),
and [xychart.md](./xychart.md) all describe the same module viewed through a
different render type.

## Design difference

Core Time series exposes the full graph field config (draw style, line width,
fill, points, stacking, per-axis config) plus the standard field-config set. This
module keeps the standard field-config set and most of the graph field config:
axis, line style, line interpolation, line width, fill opacity, gradient mode,
fill below to, bar alignment, points, stacking, Connect null values and Disconnect values. The module also reads the
core option paths,
so a switch from core Time series keeps the settings ([panelChange](../../../lib/grafana/panelChange/timeseries.ts)).

## Panel options

| Core Grafana option                                | ECharts equivalent                                                                                     | Status       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------ |
| Tooltip: mode (Single/All/Hidden)                  | `tooltip.mode`                                                                                         | Supported    |
| Tooltip: hover sort, hide zeros, max width         | `tooltip.sort`, `tooltip.hideZeros`, `tooltip.maxWidth` (React `VizTooltip`)                           | Supported    |
| Dashboard Graph tooltip: crosshair, tooltip        | Hover time on the panel event bus, both ways. A synced tooltip has the All rows. See "Notes / gaps"    | Partial      |
| Dashboard Graph tooltip: hovered series            | Series name on the panel event bus, both ways. See "Notes / gaps"                                      | ECharts-only |
| Legend: visibility, mode, placement, width, values | Grafana legend via `addLegendOptions`                                                                  | Supported    |
| Legend: series show/hide + color (interactive)     | `VizLegend` writes `hideFrom`/color field-config overrides                                             | Supported    |
| Legend: series visibility filter (names, labels)   | `legend.enableFacetedFilter` (`LegendSeriesFilter`). No pin to sidebar, collapsed groups or Select all | Partial      |
| Axis: time zone editor                             | `timezone`: the first zone sets the time axis and the tooltip time. See "Notes / gaps"                 | Partial      |
| Annotations: points and regions                    | `data.annotations` drawn as a dashed `markLine` (points, region edges) and a `markArea` band (regions) | Partial      |
| Annotations: markers and tooltip                   | A `custom` series draws the markers under the plot; its item tooltip shows the annotation              | Partial      |
| Annotations: add from the chart                    | Tooltip "Add annotation" button, ctrl/cmd + click (point), ctrl/cmd + drag (region), editor form       | Partial      |
| Annotations: Hide lines and areas                  | Custom switch on `options.annotations`: `lines.width` and `regions.opacity`                            | Supported    |
| Annotations: Enable multi-row annotations          | `options.annotations.multiLane`: a row of markers for each annotation frame                            | Supported    |
| Annotations: Enable annotation clustering          | `options.annotations.clustering`: the markers of a frame at 24 px or less join into one region         | Partial      |
| Exemplars                                          | `data.annotations` frames named `exemplar`: a `custom` series draws the markers, with an item tooltip  | Supported    |
| —                                                  | `editorMode` radio (Default / Advanced editor tiers)                                                   | ECharts-only |
| —                                                  | Advanced: `performance.downsampling` (LTTB), `animation.enabled` (off by default)                      | Advanced     |

## Graph styles (core custom field config)

| Core Grafana option                                                        | ECharts equivalent                                                                                                    | Status    |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------- |
| Style (lines/bars/points), line interpolation                              | `seriesType` (line/bar/scatter); per-field `lineInterpolation` -> ECharts `smooth` / `step`                           | Supported |
| Line width, fill opacity                                                   | `lineWidth`, `fillOpacity` (panel options, Default tier, and per field) -> `lineStyle.width`, `areaStyle.opacity`     | Supported |
| Line style (solid, dash, dots)                                             | per-field `lineStyle` (`LineStyleEditor`)                                                                             | Supported |
| Gradient mode                                                              | per-field `gradientMode`: None, Opacity, Hue and Scheme on line series. Bars draw no gradient                         | Partial   |
| Fill below to                                                              | per-field `fillBelowTo` (override only): a band of two hidden stacked line series; not for stacked series or two axes | Partial   |
| Bar alignment                                                              | per-field `barAlignment`: a bar series of Before or After is on a hidden x axis, moved by the ECharts `barGap`        | Supported |
| Bar width factor                                                           | panel `barWidth` (a percent); per-field `barWidthFactor` (override only); a stack has the width of its first field    | Partial   |
| Transform (Constant, Negative Y)                                           | per-field `transform`; Constant is a `markLine` at the first value. See "Notes / gaps"                                | Supported |
| Connect null values                                                        | per-field `spanNulls` (Default tier): `true` -> `connectNulls`; a threshold (ms) spans shorter gaps                   | Supported |
| Disconnect values                                                          | per-field `insertNulls`: a threshold (ms) adds a null row at each longer gap between two rows (`insertNullRows`)      | Supported |
| Show points, point size                                                    | `showPoints` -> `series.showSymbol`, `pointSize` -> `symbolSize` (Default tier, and per field)                        | Supported |
| Show values                                                                | panel `showValues` (Auto / Always / Never) and per-field `showValues` (override only): on is Always, off is Never     | Partial   |
| Stack series                                                               | panel `stacking` (none/normal/percent), per-field `stackSeries` and `stackGroup` (bars; lines on a time axis)         | Supported |
| Axis placement                                                             | per-field `axisPlacement`                                                                                             | Supported |
| Axis: label, width, soft min/max, centered zero, color, border, grid lines | `commonOptionsBuilder.addAxisConfig`, read in `buildCartesianYAxes`                                                   | Supported |
| Axis: scale (linear, log, symlog)                                          | per-field `scaleDistribution`; symlog draws symlog positions on a value axis (`axes/symlog.ts`)                       | Supported |
| Show thresholds (thresholds style)                                         | per-field `thresholdsStyle.mode`, for each y axis; percentage steps of stacked series differ from core                | Partial   |
| Hide in area (viz/legend/tooltip)                                          | `custom.hideFrom` (via `addHideFrom`)                                                                                 | Supported |

Connect null values follows core `nullToUndefThreshold`. A threshold leaves the connected null rows out of the
ECharts series data, and the tooltip maps each point back to its frame row. The frame values do not change. On a
category axis, a threshold is not supported: the line breaks at each null, and the panel shows a warning notice.
Dashboard: [cartesian-span-nulls.json](../../../../provisioning/dashboards/cartesian/cartesian-span-nulls.json)
(ECharts and core pairs). Tests: `span-nulls.canvas.test.tsx`, `span-nulls.integration.test.tsx`, `spanNulls.test.ts`.

Disconnect values follows core `applyNullInsertThreshold`, with these differences. The chart adds one null row for
each gap, and core adds one for each threshold in the gap: the line is the same. The interval of the query is not a
threshold. The fields of one frame share their rows, so the smallest threshold of the frame breaks each line of the
frame, where core ignores different thresholds in one frame. Connect null values then decides if the line connects
across the new null row, as in core. Dashboard:
[cartesian-disconnect-values.json](../../../../provisioning/dashboards/cartesian/cartesian-disconnect-values.json)
(ECharts and core pairs). Tests: `insertNulls.test.ts`, `insert-nulls.integration.test.tsx`,
`insert-nulls.canvas.test.tsx`.

Show thresholds follows core `UPlotThresholds`. The chart draws the steps one time for each y axis
(`attachThresholdMarks`). The steps are those of the first field of the axis that has a Show thresholds style and
steps (`findThresholdField`). The lines are 2 px wide, the dashes are 10 px, and the area alpha is 0.15. The lines
and bands are below the series, so a tall bar hides them.

A percentage step is a part of a range: `min + (percent / 100) * (max - min)` (`getThresholdPercentRange`, as core
`getGradientRange`). Each end of the range is the Min or Max option, then the soft limit, then the smallest or
largest value of the fields on the axis. For values from 10 to 95, the step 50% is at 52.5. With a soft min of 0
and a soft max of 200, it is at 100.

The differences from core: with stacked series, core uses the stack totals for the range, and the chart uses the
field values. When all the values are equal, core uses the range of the y scale, and the chart puts each step at
that value. Core draws an opaque line color with an alpha of 0.7, and the chart draws it opaque. When all the
series of an axis are "Constant" lines, the threshold lines are above the bars of the other axis, and core draws
them below.

The schema value `series` draws nothing in the chart and in core, because core has no option and no renderer for
it.

Gradient mode follows core `UPlotSeriesBuilder` and `gradientFills.ts`. Opacity fills the area with a gradient from
the series color at the fill opacity to transparent, and the line is solid. Hue draws the line and the fill with a
gradient of hues. Each gradient is from the top to the bottom of the plot, so a series shows only a part of it
(`registerLinePlotGradients`). The points and the tooltip keep the series color. Core draws the points of Hue with
the gradient. Scheme draws the line and the fill with the colors of the color scheme at values of the y axis, as core
`getScaleGradientFn`. The color scheme "From thresholds" gives one color band for each threshold step: at the value
of the step, or at a percent of the gradient range. A continuous color scheme gives its colors, spread evenly over the
gradient range. The gradient range is the Min and Max of the field, then the soft min and max, then the data range of
the series on the same y axis. On a log axis, a color at 0 or below is one decade below the axis minimum, as uPlot.
Scheme with a fixed color draws as None, as core, and Scheme on a symlog axis draws as
None. Bars draw no gradient. A Fill below to band has the gradient of its series.
With Opacity and no Fill opacity, the band is the series color at 35. Core draws a gradient from 35 to
transparent. Dashboard:
[cartesian-gradient-mode.json](../../../../provisioning/dashboards/cartesian/cartesian-gradient-mode.json) (ECharts
and core pairs). Tests: `gradient-mode.canvas.test.tsx`, `gradient-mode.integration.test.tsx`, `cartesian.test.ts`,
`plotGradient.test.ts`, `gradientColors.test.ts`.

Fill below to moves the fill of a line series from the axis to another series, as the uPlot band of core. ECharts has
no band between two series, so the chart adds two hidden line series in one stack: the values of the target, and the
difference to the source with the fill. With no Fill opacity, the band uses 35, as core. The band has a fill only
where the source is above the target. A source whose target is not in the data has no fill, as core.

The band has a point at each time of the source and of the target. At a time that only one series has, the value of
the other series is the value on its line (straight or stepped). Thus two queries with different times get a band
that follows the two lines, as the joined frame of core. The band has no value before the first point or after the
last point of a series, and at a null that the line does not connect.

The chart cannot draw a band for a series in a stack, a series on a category axis, a bar or point series, and a
source and a target on different y-axes. Such a series keeps its fill to the axis. Dashboard:
[cartesian-fill-below-to.json](../../../../provisioning/dashboards/cartesian/cartesian-fill-below-to.json) (ECharts
and core pairs). Tests: `fill-below-to.canvas.test.tsx`, `fill-below-to.integration.test.tsx`, `fillBelowTo.test.ts`.

The edge of the band can be a small distance from its line in these cases:

- Smooth lines. The chart calculates the value at a time that only one series has, and the point where the lines
  cross, on the straight segment between two points, not on the curve. Thus two queries with different times, or
  lines that cross, show the distance also with no null. A null in one of the two series starts a new piece of the
  band, and ECharts makes the curve of that piece from the points of the piece only.
- A smooth line with a stepped line. The band has straight segments, so its edge does not follow the curve of the
  smooth line.
- A dense line that the chart samples (LTTB). The band keeps each point.

The option shows for a field that has no `seriesType` override, also in a bar or point panel, where it has no effect:
the `showIf` of a field config sees only the config of the field.

On a time axis, line and area series stack as in core Time series (`preparePlotData2`), in a group apart from the
bars. A null in one line, at a row where another line of the stack has a value, adds 0: the line draws on the line
below it. At a row where each line is null, Connect null values decides. A line with a threshold breaks at a row
where another line of the stack breaks, where core connects it (#440). Dashboard:
[cartesian-stacked-lines.json](../../../../provisioning/dashboards/cartesian/cartesian-stacked-lines.json) (ECharts
and core pairs). Tests: `stacked-lines.canvas.test.tsx`, `stacked-lines.integration.test.tsx`, `stackedLines.test.ts`.

As in core `getStackingGroups`, a stack holds only fields with the same unit (the scale key). A field with another
unit goes on its own y-axis and does not stack on the fields of the other unit. Tests:
`stacking.integration.test.tsx`, `timeSeries.test.ts`.

## Presets

Open Panel styles in the panel editor to select a preset ([presets.ts](../presets.ts)). The presets have the names,
the values and the data rules of the core Time series presets. Data with a time field gets these presets:

| Data                           | Presets                                                    |
| ------------------------------ | ---------------------------------------------------------- |
| One frame, less than 80 rows   | Single fill, Smooth scheme, Dashed threshold and Step fill |
| One frame, 80 rows or more     | Line fill, Line hue, Line scheme and Threshold scheme      |
| More frames, less than 80 rows | Lines with points, Stacked lines and Stacked bars          |
| More frames, 80 rows or more   | Lines with points, Stacked lines and Stacked 100%          |

The core presets Bars and Bars scheme are left out: they set a gradient, and a bar series draws none. A preset sets
the series type, the style options and the color scheme. It clears the line, fill, point, bar width and stacking
values of the field defaults, because a field value wins over the panel option. It keeps the field overrides.
Grafana replaces the full `performance` object, so a preset sets the Advanced option Downsampling to on again. A
candlestick or box plot frame gets no preset. Tests: `presets.test.ts`. Dashboard:
[cartesian-presets.json](../../../../provisioning/dashboards/cartesian/cartesian-presets.json).

## Standard (field-config) options

Both core Time series and this module keep the full standard field-config set
(Color, Unit, Decimals, Min, Max, Display name, No value, Thresholds, Value
mappings, Data links). This module customizes only Color (PaletteClassic,
byValue + bySeries).

## Notes / gaps

- Axis scale: the fields of one unit share one axis, and the first field of the unit sets its scale. Core gives a
  field with a different scale its own axis. Thus an override that sets Symlog or Logarithmic on only the second
  field of a unit has no effect. A symlog axis with a base of 10 has no ticks between the powers of 10 (core has
  the ticks 2 to 9 with no label). Percent stacking keeps the percent axis, with no symlog scale.
- Transform: Constant draws one line across the plot at the first value of a line or point series, with the
  color, width and dash of the series. The tooltip shows the first value at each time, as core.
  Differences from core: a bar series ignores Constant, and a Constant series is not in a stack. In core, a bar
  series draws the line and no bars, and the stack adds the value at one time only. Core also shows the value in
  the tooltip at the times of the other frames. The chart shows it only at the times of the frame of the series.
  With a fill opacity, core fills the area below the line across the plot. The chart draws only the line.
- Axis width: the labels of the y axis are in a box, so the plot starts at the same position with short and long
  labels, and at the position of core with the same width, also with an axis on the right or an axis label.
  Tests: `gutter-sync.integration.test.tsx`, `axis.canvas.test.tsx`.
- ECharts-only: with the dashboard setting Shared crosshair or Shared tooltip, the plots of the ECharts panels of
  one dashboard column start and end at the same positions. See
  [docs/plot-alignment.md](../../../../docs/plot-alignment.md).
- ECharts-only: a single panel can mix cartesian render types per field (e.g. one
  field as `bar` over others as `line`) via the `seriesType` override.
- Bar width factor: a field with its own bar width is on a hidden x axis, as a bar of Before or After, so the bar
  stays at the center of its time. The bars of one stack are one column, and ECharts gives the column one width:
  the width of the first field of the stack. Core draws each stacked field with its own width.
- Bar alignment and Bar width factor: each x axis draws its own cursor line in the All tooltip mode. The lines are at the same time when
  the series have the same times, so they look as one line. Series with different times can show two lines.
- Show values: as core, a line draws the values only where it draws the points. The differences from core: the
  label of a negative point is above the point (core: below), bars show each value (core: only when each bar has
  30 px), and the font size comes from the panel text size (core: 12 px).
- The remaining gaps are the gradient mode Scheme on a symlog axis and the Show thresholds differences.
  The source of truth for a switch from core Time series is
  [capabilities/timeseries.json](../../../lib/grafana/panelChange/capabilities/timeseries.json).
- **Time zone** differs from core in three ways:
  - Core draws one time axis row for each zone of the list. This chart draws one time axis, with the first zone.
    The editor names the zones that the chart does not draw.
  - The tooltip time uses the zone of the option. In core, the tooltip time stays in the dashboard zone.
  - A field with a date unit (for example `dateTimeAsIso`) does not use the option. Grafana formats the values of
    the Y axis and the legend with the dashboard zone before the panel reads them. Core shows the browser zone there.
- **Dashboard Graph tooltip** (Shared crosshair, Shared tooltip). A hover publishes its time on the panel event bus,
  and the height of the pointer on the plot in `point.panelRelY`, as core. The time of another panel draws a dashed
  vertical line, and a dashed horizontal line at the height of the pointer on that panel, as core. In Shared tooltip
  mode, the tooltip with the All rows shows at the crossing of the two lines, also when the panel tooltip is Single,
  as core. After new data, the lines draw again, and a hovered panel publishes the time under the pointer again, as
  core. A panel that sends no height, for example Logs or Table, puts the horizontal line at half of the plot height,
  as core does for a time from the bus. Core publishes a hover only when the pointer gets to another point, also for
  a move up or down. Thus, for a core panel, the horizontal line follows the pointer on its plot (`u-over`). While a
  click pins the core tooltip, core locks its cursor, and the line stays at the height of the click. A click that pins
  no tooltip, for example when the tooltip is off, does not stop the line. Differences from core:
  - Series with different time steps: core shows each series at its own nearest point. The panel shows only the
    series that have a point at the nearest time, as its All tooltip. For example, with one series every 10 minutes
    and one every hour, at 04:30 core shows `dense 21` and `sparse 30`, and the panel shows `dense 21`.
  - Core panels draw the horizontal line of a hover of this panel at half of the plot height, because
    `EventBusPlugin` does not read `point.panelRelY`.
  - A drag does not sync. Core shows the selected band on the other core panels through the cursor sync of uPlot,
    not through the event bus. The zoom after the drag changes all panels.
  - The vertical line follows a core panel at most 10 times in each second, from point to point: core publishes
    through `throttle(..., 100)`, with the time of the nearest point.
  - uPlot keeps the last pointer event of a core panel (`cursor.event`), and core does not reset it for a time from
    the bus. Thus, after a hover of its own, a core panel shows its tooltip box in Shared crosshair mode for the time
    of an ECharts panel. Core to core does not. Also, the first time of an ECharts panel after such a hover hides the
    cursor of the core panels until a later move of the pointer, because core dispatches the kept event again when
    its tooltip opens (`TooltipPlugin2`). See [grafana/grafana#140776](https://github.com/grafana/grafana/issues/140776).
- ECharts-only: **the hovered series in the other panels**. With Shared crosshair or Shared tooltip, a hover on a mark
  publishes a `DataHoverEvent` with `dataId` set to the legend label of its series, and a `DataHoverClearEvent` with the
  same `dataId` when the pointer leaves the mark. A cartesian panel emphasises its series with that name, a relations
  panel its node, and a radar or parallel panel its rows. The hover has no time, so core panels ignore it. The clear has
  the tag `uplot`: without the tag, core Time series removes the shared crosshair while the pointer is still on the
  plot. While a click pins the tooltip, the other panels keep its series. A hover on a legend row of the panel
  emphasises its series with each setting. A legend row of another panel does it only with a shared setting. Core Time
  series emphasises nothing on a legend hover. Tests:
  [integration](../../../lib/components/series-hover.integration.test.tsx). Dashboard:
  `provisioning/dashboards/series-hover.json`. Notes:
  - The match is by display name. A touch publishes no series, because it has no leave.
  - A line has 1 px more width in the emphasis state, also for a hover on the panel itself: the wide line is the line of
    the tooltip. The default emphasis of ECharts changes only the color a little, which you cannot see on a line with no
    points.
  - ECharts draws no emphasis on a bar or scatter series in large mode (2,000 points or more), because it has no element
    for each mark. On a scatter chart with more than 3,000 points, the emphasis changes only the color
    (`hoverLayerThreshold`).
- **Hide in area** has three toggles, as core. `viz` removes the series from the
  chart, and the series stays grey in the legend. `legend` removes the legend
  item. `tooltip` removes the tooltip row. A click on a legend item sets the
  same `viz` state.
- **Annotations** draw on the time axis (line, bar and scatter) and on the candlestick
  axis ([candlestick.md](./candlestick.md)). A point is a
  dashed vertical line. A region is a band with a dashed line at each edge. The dash is
  5 px, as core. Each
  event has its own color (`getColorByName`, default `DEFAULT_ANNOTATION_COLOR`). Marks
  out of the time range do not draw, and regions are clipped to it. A legend click that
  hides a series keeps the marks. Tests: [canvas baseline](../../../lib/components/annotations.canvas.test.tsx),
  [integration](../../../lib/components/annotations.integration.test.tsx). Dashboard:
  `provisioning/dashboards/cartesian/cartesian-annotations.json`.
- **Annotation options** use the core paths of `options.annotations` (`VizAnnotations`
  in `@grafana/schema`), so the fallback map copies them unchanged (viz contract 10.4).
  `lines.width` sets the line width (default 2 px), and `regions.opacity` sets the band
  opacity (default 0.1). As core, the lines and the bands draw only when both values are
  more than 0. The "Hide lines and areas" switch sets both to 0, or back to the defaults.
  Unlike core, the switch keeps `multiLane` and `clustering`. "Enable multi-row
  annotations" (`multiLane`) draws the markers of each annotation frame in its own row,
  7 px under the row before it. With 2 or more frames, the time labels move down by 7 px
  for each frame, as core. Core also draws the grid lines down through the marker rows.
  This panel does not. As core, multi-row hides the lines and the bands until the panel
  sets them. The editors
  show only when the panel has annotation frames (multi-row: two or more), as core.
  Tested on Grafana 13.2.0. Tests:
  [canvas baseline](../../../lib/components/annotation-options.canvas.test.tsx),
  [integration](../../../lib/components/annotation-options.integration.test.tsx).
  Dashboard: `provisioning/dashboards/cartesian/cartesian-annotations.json`.
- **Annotation markers** draw under the plot, as core `AnnotationMarker`: a 10 x 5 px
  triangle at a point, and a 5 px bar under a region, in the event color. A bar is 5 px
  wide or more, as core `getAnnoRegionBoxStyle`, so a short region and a cluster of
  annotations at one time have a marker. A hover on a
  marker shows the annotation tooltip in Single and All mode: the time (a range for a
  region), the title and the text as sanitized HTML, and the tags. A click pins the
  tooltip. The markers are a `custom` series after the data series, so they are not in
  the legend or in the All tooltip rows. The panel sets `setDataSupport({ annotations: true })`,
  as core does. Without it, a Scenes dashboard removes `data.annotations` (tested on Grafana
  13.1.0). Tests:
  [canvas baseline](../../../lib/components/annotation-markers.canvas.test.tsx),
  [integration](../../../lib/components/annotation-markers.integration.test.tsx).
- **Exemplars** draw on the time axis (line, bar and scatter) and on the candlestick axis
  ([candlestick.md](./candlestick.md)), as core `ExemplarsPlugin`: a diamond at the time and the value of each
  exemplar of each query, on the first y-axis. A marker has the color of the first series of its query with its
  labels, else of the first series of its query. When the legend hides a series of the query, only the exemplars
  with the labels of a drawn series show. A value out of the y range is at the edge of the plot, and the y-axis does not change. A hover on a marker shows
  the fields of the exemplar and its data links in each tooltip mode, also Hidden, and a click pins the tooltip.
  A number x-axis and a category x-axis draw none. Differences from core:
  - The center of the diamond is at the value. In core, the top of the diamond is at the value.
  - Core reads each annotation frame with the fields `Time` and `Value`. This panel reads the frames named `exemplar`.
  - An exemplar belongs to the series with its `refId`. Core compares only the labels, so two queries with the same
    labels share the color, and the exemplars of a hidden query show in the color of the other query. If no series
    has the `refId`, for example after a Merge transformation, this panel compares only the labels too.
  - Series with no labels show the exemplars. In core, they show none.
  - The markers are on the canvas, so the keyboard does not reach them. In core, a marker has a tab stop.
  - On a touch screen, ECharts takes the nearest mark in 22 px of the pointer, so a marker has a larger hover area.

  Tests: [integration](../../../lib/components/cartesian-exemplars.integration.test.tsx). Dashboard:
  `provisioning/dashboards/cartesian/cartesian-exemplars.json`.

- **Pan** the time range with a drag of the x-axis labels, as core `XAxisInteractionAreaPlugin`
  (viz contract 26). The x axis moves during the drag. On release, a drag of 5 px or more
  calls `onChangeTimeRange` with the range moved by the drag. The brush zoom stays in the
  plot area. Only on a time x-axis: candlestick and boxplot do not pan (#601). Dashboard:
  [cartesian-pan.json](../../../../provisioning/dashboards/cartesian/cartesian-pan.json)
  (ECharts and core pair). Tests: [integration](../../../lib/components/time-axis-pan.integration.test.tsx),
  [core formula](../../../lib/echarts/timePan.test.ts),
  [standalone](../../../standalone/renderPan.integration.test.tsx).
- **Data outside the time range** (line, bar, scatter, candlestick and boxplot). When all the values are before the
  time range, or all are after it, the panel shows "Data outside time range" and a "Zoom to data" button, as core
  `OutsideRangePlugin`. The button sets the time range from the first value to the last value. For one value, the new
  range has the width of the current range, with the value at its center. The texts are the translations of core
  (`grafana` namespace). Differences from core:
  - A series that the legend hides does not count. In core, it counts, and its values in the time range hide the
    message. A hidden boxplot series counts, as in core.
  - A Constant series does not count, because the chart draws its line at each time range.
  - A row of a candlestick counts only with all four values, because ECharts draws no candle without them. In
    core, one value or the volume is sufficient, and core draws it.
  - A drag to zoom can start on the text of the message. In core, the text stops the drag.

  Dashboard: [data-outside-time-range.json](../../../../provisioning/dashboards/data-outside-time-range.json)
  (ECharts and core pairs). Tests: [rules](../../../lib/echarts/options/panelOutsideDataRange.test.ts),
  [integration](../../../lib/components/outside-data-message.integration.test.tsx).

- **Add an annotation** from the chart, as core. The pinned tooltip has an "Add annotation"
  button, which adds a point at the cursor time. Ctrl or cmd + click adds a point, and
  ctrl or cmd + drag adds a region. A ctrl or cmd click does not pin the tooltip, and a
  ctrl or cmd drag does not zoom. The editor has a required description and tags. Save
  sends the event to `PanelContext.onAnnotationCreate`. All of this is only on a time
  x-axis (the tests and the browser check use a line chart), and only when
  `PanelContext.canAddAnnotations()` is true. The standalone renderer has no panel context, so it does not show the button.
  As in core, Grafana saves the panel id with the annotation, and the built-in layer
  shows it only on that panel. Differences from core: the editor opens at the cursor
  (core puts it under the plot), no marker shows the new annotation while the editor is
  open, and the tags input does not list the existing tags. Candlestick does not add
  annotations. Tests:
  [integration](../../../lib/components/annotation-create.integration.test.tsx). Tested
  on Grafana 13.2.0. Dashboard: `provisioning/dashboards/cartesian/cartesian-annotations.json`.
- **Edit and delete an annotation**, as core. The tooltip of a marker is under the marker, and
  the pointer can go onto it with no pin: the tooltip stays open while the pointer is on it, so
  the user can press its buttons and select its text. A click on a marker pins its tooltip. The
  header of the tooltip has an "Edit" button when `PanelContext.canEditAnnotations` is true, and
  a "Delete" button when `PanelContext.canDeleteAnnotations` is true. A button shows only when
  the panel context also has its handler (`onAnnotationUpdate`, `onAnnotationDelete`). As core, only an
  annotation that Grafana saved has the buttons: its event has an id that is not 0, and a
  `dashboardUID`. An event of an annotation query has no buttons, also when the query returns
  an `id` column. Edit
  opens the editor with the text and the tags, and Save sends the event to
  `PanelContext.onAnnotationUpdate`. Delete calls `PanelContext.onAnnotationDelete` with no
  confirmation, as core. The header is as core `AnnotationTooltipHeader` in Grafana 13.3: the
  time in the monospace font at the regular weight, with a line under it. Difference from
  core: the editor cannot change the time. The standalone renderer
  gives no permission, so it shows no buttons. Tests:
  [tooltip](../../../lib/components/tooltip/EChartsTooltip.test.tsx),
  [editor](../../../lib/components/annotations/AnnotationEditor.test.tsx). Dashboard:
  `provisioning/dashboards/cartesian/cartesian-annotations.json`.
- **Annotation clustering** ("Enable annotation clustering", `annotations.clustering`), as core
  `useAnnotationClustering`. The switch writes the core values: 24 for on, -1 for off. Each
  value more than 0 is on. In each annotation frame, a marker that starts 24 px or less after
  the latest end of the markers before it joins them. The cluster draws as one region from
  the first start to the latest end, in the color of the first annotation. Its tooltip is as
  core `AnnotationTooltipCluster` in Grafana 13.3. The header has the time range, and the
  number of annotations at its right. Under it, each annotation has its own header (its
  number, its time, and its "Edit" and "Delete" buttons) and its title, text and tags. The
  first annotation and each second one after it have a zebra background. The list scrolls
  when it is higher than 260 px. The 24 px are pixels of the plot without its axes, as core. The
  chart reads the plot width after each draw, so the first draw uses the chart width, and a
  panel resize calculates the clusters again. Candlestick joins the marks by their distance
  on its category axis, and the tooltip of its cluster shows the time of each annotation,
  not the time of the candle. Differences from core: each annotation of a cluster shows the
  data links of its own row of the annotation frame, under its content. Core shows only the
  links of the first row of the frame for a cluster. Core main has a new header since
  grafana/grafana#140019 (the count before the time range), which no Grafana release has
  yet. The heatmap panel has the same switch and the same rule. Tests:
  [rule](../../../lib/echarts/options/annotations.test.ts),
  [tooltip](../../../lib/components/tooltip/EChartsTooltip.test.tsx),
  [canvas baseline](../../../lib/components/annotation-options.canvas.test.tsx),
  [integration](../../../lib/components/annotation-options.integration.test.tsx).
  Dashboard: `provisioning/dashboards/cartesian/cartesian-annotations.json`.
- Annotations: not supported yet. The
  marker tooltip follows the cursor (core puts it under the marker),
  has no data links, and does not show when the tooltip mode is Hidden (core shows it).
  The standalone renderer (#261) does not draw annotations.

## ECharts API support

High-level [ECharts option](https://echarts.apache.org/en/option.html) components
used by this render path. See [cartesian.ts](../../../lib/echarts/families/cartesian.ts) for
the registered runtime surface.

| ECharts API                                                                                    | Status          | Notes                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `series` (line)                                                                                | Supported       | `seriesType: line`; a panel can mix bar/scatter per field.                                                                                                                                                                                   |
| `grid`                                                                                         | Supported       | Single cartesian grid; spacing adapts to stacked y-axes and legend.                                                                                                                                                                          |
| `xAxis` / `yAxis`                                                                              | Supported       | X follows the data (time or category); one y-axis per field unit.                                                                                                                                                                            |
| `tooltip`                                                                                      | Supported       | Rendered by a React `@grafana/ui` `VizTooltip` overlay; the (invisible) ECharts tooltip only drives hover + "All"-mode aggregation. Mode maps to `trigger` (item / axis / none). Supports pin, data links, ad-hoc filters, max width/height. |
| Tooltip: hover sort, hide zeros                                                                | Supported       | `tooltip.sort` / `tooltip.hideZeros` (Multi only)                                                                                                                                                                                            |
| Tooltip: max width / height + scroll                                                           | Supported       | `tooltip.maxWidth` / `maxHeight` (React `VizTooltip`)                                                                                                                                                                                        |
| Tooltip: click-to-pin, data links, ad-hoc filters                                              | Supported       | React `VizTooltip` footer (with "Add annotation")                                                                                                                                                                                            |
| `axisPointer`                                                                                  | Partial         | Crosshair via `tooltip.axisPointer`; shared on the time axis, per-item on category axes.                                                                                                                                                     |
| `brush`                                                                                        | Partial         | `lineX` drag maps to the dashboard time range; time axis only.                                                                                                                                                                               |
| `markLine` / `markArea`                                                                        | Supported       | Threshold lines / regions on the shared value axis. Annotation lines / bands on the time axis, in one series with no data.                                                                                                                   |
| `series` (custom)                                                                              | Partial         | Annotation markers under the plot, with an item tooltip. `clip: false`, and a `NaN` y value so the markers do not change the y-axis extent. The exemplar markers in the plot are a second series of this type.                               |
| `legend`                                                                                       | Supported       | Grafana DOM legend (`addLegendOptions`); native legend hidden. Interactive show/hide + color persist as field-config overrides.                                                                                                              |
| `animation`                                                                                    | Supported       | Off by default for every family; opt in via the Advanced `animation.enabled` switch.                                                                                                                                                         |
| `color` / `textStyle`                                                                          | Supported       | Derived from the Grafana theme.                                                                                                                                                                                                              |
| `visualMap`                                                                                    | Not implemented | Registered for the heatmap family only.                                                                                                                                                                                                      |
| `dataZoom`                                                                                     | Not implemented | Range zoom is delegated to `brush` -> dashboard time range.                                                                                                                                                                                  |
| `toolbox` / `dataset` / `title` / `graphic` / `timeline` / `aria`                              | Not implemented | Not registered.                                                                                                                                                                                                                              |
| Other coordinate systems (`polar` / `parallel` / `singleAxis` / `geo` / `calendar` / `matrix`) | Not implemented | Cartesian `grid` only.                                                                                                                                                                                                                       |
