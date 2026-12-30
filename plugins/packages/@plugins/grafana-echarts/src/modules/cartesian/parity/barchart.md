# Bar chart editor option parity

Covers the ECharts **Cartesian** module ([../module.tsx](../module.tsx)) rendering
`seriesType: bar`, compared against core Grafana's **Bar chart** panel
([`public/app/plugins/panel/barchart/module.tsx`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/barchart/module.tsx)).

See [timeseries.md](./timeseries.md) for the shared-module note: bar is one render
type of the family-fixed Cartesian panel, selected per field via `seriesType`.

## Design difference

Core Bar chart adds bar-specific panel options (orientation, bar and group
width, radius, value labels, x tick handling) on top of the graph field config.
This module has the core-parity options (Stacking, Orientation, Show values,
"Color by field", tick spacing, and the bar geometry and style options) in every
editor mode (#404). Only the value label position is in the **Advanced** editor tier. Two provisioned dashboards show
the options: `cartesian-bar-options.json` has one panel for each option, and
`cartesian-barchart-parity.json` shows each rule next to a core Bar chart twin.
The rendered tests of each option are in
`src/lib/components/integration-tests/bars/`.

## Panel options

| Core Grafana option                    | ECharts equivalent                                                                                                              | Status       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| X Axis field picker                    | `xField`: the field gives the categories. Unset, x is the time field, else the first string field                               | Supported    |
| Orientation (auto/horizontal/vertical) | `orientation`: category y-axis with `inverse`, value axes on x. Category x-axis and bar panels only                             | Supported    |
| Rotate x tick labels                   | `xAxis.axisLabel.rotate` (`xTickRotate`)                                                                                        | Supported    |
| X tick label max length                | `xTickLabelMaxLength`: label formatter cuts rotated labels, as core                                                             | Supported    |
| X-axis labels minimum spacing          | `xTickLabelSpacing`: `axisLabel.interval` from the category width. Category x-axis only                                         | Supported    |
| Show values (auto/always/never)        | `series.label` with the field display text. Auto labels bars only, with `labelLayout.hideOverlap`                               | Supported    |
| Stacking (none/normal/percent)         | `stacking`; percent draws each stack as shares of its total. A per-field `stackSeries` override opts out                        | Supported    |
| Group width                            | `groupWidth` as `barCategoryGap`, for two or more bars. No effect with `barWidth`, a field `barWidthFactor` or a time axis      | Supported    |
| Bar width                              | core default as `barGap`; `barWidth` sets a width in % of the category, not of the slot in the group                            | Partial      |
| Bar radius                             | `barRadius` in px, on the value end of unstacked bars and of the top stacked bar                                                | Partial      |
| Highlight full area on hover           | `fullHighlight`: a `shadow` axis pointer on the category axis                                                                   | Supported    |
| Color by field                         | `colorByField`: each bar takes the display color of that field in the same row                                                  | Supported    |
| Tooltip: mode                          | `tooltip.mode`; All uses the `axis` trigger on the category axis too                                                            | Supported    |
| Legend                                 | Grafana legend via `addLegendOptions`                                                                                           | Supported    |
| —                                      | Annotations and exemplars on the time x-axis (core Bar chart has none), see [timeseries.md](./timeseries.md)                    | ECharts-only |
| Animation                              | `animation.enabled` (Advanced, **off by default** for every family)                                                             | Supported    |
| Text size: value                       | `text.valueSize`; unset fits the label in 65% of the bar thickness, 8 px to 14 px                                               | Supported    |
| —                                      | `editorMode` radio (Default / Advanced editor tiers)                                                                            | ECharts-only |
| —                                      | Advanced: `performance.downsampling` (line-only). Bar uses `large` at 2,000+ points. Show points is Default tier (Graph styles) | Advanced     |

## Graph styles (core custom field config)

| Core Grafana option                     | ECharts equivalent                                                                    | Status        |
| --------------------------------------- | ------------------------------------------------------------------------------------- | ------------- |
| Fill opacity                            | `barFillOpacity` (default 80): fill color alpha; the border stays solid               | Supported     |
| Line width                              | `lineWidth`: bar border width, default 1 px                                           | Supported     |
| Gradient mode                           | none                                                                                  | Not supported |
| Transform: negative Y                   | `custom.transform`: the bar draws below zero; labels and tooltip show the field value | Supported     |
| Transform: constant                     | none: the Transform option has Constant, and a bar series ignores it                  | Not supported |
| Show thresholds (thresholds style)      | per-field `thresholdsStyle.mode` (vertical marks on horizontal bars)                  | Supported     |
| Axis placement                          | per-field `axisPlacement`; a Right field has its own axis. See "Axis placement" below | Partial       |
| Axis: label, width, grid, color, border | `addAxisConfig`: axis `name`, label `width`, `splitLine`, series color, `axisLine`    | Supported     |
| Axis: scale, centered zero, soft limits | log axis, symlog positions on a value axis, symmetric range, `min`/`max` functions    | Supported     |
| Hide in area                            | `custom.hideFrom`: `viz`, `legend` and `tooltip` each hide the series from that area  | Supported     |

## Presets

Data with a string field and no time field gets the core Bar chart preset Palette classic, and with two or more number
fields also Palette classic stacked ([presets.ts](../presets.ts)). Data with a time field gets the
[Time series presets](./timeseries.md#presets). The differences from core are:

- Fixed purple hue and Viridis hue are left out: they set a gradient, and a bar series draws none.
- `barRadius` is 2 px. Core sets 0.05 of the bar width.
- The presets do not set the bar width, because `barWidth` is a percent of the category and not of the slot in the group.
- The presets do not set the X axis field. Core sets a field named `time`.

## Standard (field-config) options

Both keep the full standard field-config set. Thresholds and colored value
mappings color each bar, as core. Note the per-field `stackSeries` switch is shown
only when a field's `seriesType` override is `bar`.

## Axis placement

Core rules are in `prepConfig`
([`barchart/utils.ts`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/barchart/utils.ts)).

| Rule                                      | Core Bar chart                               | This panel                                                     | Status   |
| ----------------------------------------- | -------------------------------------------- | -------------------------------------------------------------- | -------- |
| One axis for each unit                    | yes                                          | yes                                                            | Same     |
| Right field with the unit of other fields | own axis and range on the right              | own axis and range on the right                                | Same     |
| Left, Right                               | that side                                    | that side                                                      | Same     |
| Horizontal bars                           | Left is the bottom, Right is the top         | Left is the bottom, Right is the top                           | Same     |
| Auto                                      | always the left side                         | left until an axis is on the left, then right (as Time series) | Accepted |
| Hidden on one field of a unit             | the axis shows while one field is not hidden | the first field with a placement that is not Auto decides      | Accepted |
| Hidden on the x field                     | hides the category axis                      | no effect                                                      | Accepted |

The row "Right field with the unit of other fields" is the same as core `main` only. The core change is
[grafana/grafana#138441](https://github.com/grafana/grafana/pull/138441), merged on 2026-12-07. Grafana 13.4.0
and earlier draw one shared axis on the right for these fields. A stacked Right field stacks only with the other
Right fields of its unit, because a stack is on one axis.

The status stays Partial because of the three accepted differences. The Auto rule is deliberate: this panel is
also the Time series panel, and a second unit on the right keeps the tick labels of the two units apart.

## Change of the panel type

From core Bar chart, the panel change handler ([panelChange.ts](../panelChange.ts)) keeps the options, the field
settings and the overrides. Test: [panelChange.test.ts](../panelChange.test.ts). These options are different:

- `showValue` goes to `showValues`.
- `xTickLabelRotation` goes to `xTickRotate` with the opposite sign: core turns a positive angle clockwise, and
  ECharts turns it counterclockwise. With the orientation Horizontal, `xTickRotate` is 0: core rotates the labels of the
  value axis, and this panel rotates the category names. The names then have no max length, because this panel cuts
  only rotated labels. With the orientation Auto, the handler does not know the direction of the bars, so it keeps the
  angle. In a panel taller than wide, the category names are then rotated.
- With a time field on the x-axis, core draws the bars of the series side by side. This panel draws them on top of each
  other, as core Time series.
- `barWidth` and `barRadius` are not copied, because the units are different (see "Panel options").

To core Bar chart, no panel option and no custom field setting goes to core: Grafana clears them, and the handler of
core Bar chart reads only the old Graph panel. The standard field options stay.

## Notes / gaps

- A bar axis includes zero unless Min or Max is set, as core. A line-only axis
  fits the data, as core Time series.
- "Soft min" and "Soft max" replace the zero of a bar axis on their end, as core
  `prepConfig`. "Centered zero" makes the data range symmetric first, then the soft
  limits apply, as core `UPlotScaleBuilder`: a soft limit farther from zero than
  the data moves only its own end. Accepted difference: core adds 10% of padding
  to an end that fits the data. Here that end is the data value or the ECharts
  tick fit.
- The classic palette counts only the value fields, as core
  `setClassicPaletteIdxs`. A label column does not move the series colors.
- Stacked bars from several time frames join on time first, as core, so each
  stack sums the values at one timestamp.
- Deliberate differences, because this panel is also the Time series panel:
  a time x-axis stays continuous (core Bar chart makes it ordinal), a time field
  is the x-axis before a string field, and a second unit draws its axis on the
  right (core Bar chart draws all Auto axes on the left).
- Accepted difference (#911): bar radius is in px. Core sets it as a share of the
  bar width, 0 to 0.5. ECharts `itemStyle.borderRadius` of a bar takes only px,
  and the panel has only an estimate of the bar width before layout. The drawn
  radius is the smallest of `barRadius`, half the bar width and the bar length.
  Thus a bar narrower than twice the radius, and not shorter than half its width,
  has the same half circle as core 0.5. With percent stacking, core draws square
  bars and this panel rounds the top bar. A relative radius can come later and
  keep the px values of saved dashboards: a second option for the share, or a
  unit that `setMigrationHandler` sets to px for saved values. The work that
  stays is to calculate the radius from the drawn bar width after layout and
  after each resize.
- Auto label size cannot measure the space above the tallest bar before layout,
  so the grid keeps one label row above the bars. Core hides the labels when no
  space is left.
- Interactive legend: clicking a legend item shows/hides its series and the legend
  color picker sets a fixed color; color persists as a `byName` override and
  visibility as the core `hideSeriesFrom` system override.
- **Annotations** draw on the time x-axis, with the code of Time series
  ([timeseries.md](./timeseries.md)). On a category x-axis, bars draw no annotations,
  as core Bar chart (it has no annotation support). Tests:
  [canvas baseline](../../../lib/components/annotations.canvas.test.tsx),
  [integration](../../../lib/components/annotations.integration.test.tsx).
- Per-field `seriesType` / `stackSeries` overrides apply on the **category** x-axis
  as well as the time axis, so a categorical bar chart can carry a line or scatter
  overlay (e.g. actuals as bars with a target as a line).
- **Exceeds core here:** core Bar chart requires a single frame and errors on more.
  This module merges every frame on the category axis, joining series by category
  label (union of labels in first-appearance order; a category a frame has no row
  for renders as a gap). That is what lets a scatter overlay come from its own
  query rather than a joined column.

## ECharts API support

High-level [ECharts option](https://echarts.apache.org/en/option.html) components
used by this render path. See [cartesian.ts](../../../lib/echarts/families/cartesian.ts) for
the registered runtime surface.

| ECharts API                                                                                    | Status          | Notes                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `series` (bar)                                                                                 | Supported       | `seriesType: bar`; normal and percent stacking.                                                                                                                                                      |
| `grid`                                                                                         | Supported       | Single cartesian grid; spacing adapts to stacked y-axes and legend.                                                                                                                                  |
| `xAxis` / `yAxis`                                                                              | Supported       | X follows the data (time or category); one y-axis per field unit.                                                                                                                                    |
| `tooltip`                                                                                      | Supported       | Rendered by a React `@grafana/ui` `VizTooltip` overlay; mode maps to `trigger` (item / axis / none). Supports pin, data links, ad-hoc filters. Bars opt out of proximity hover (see the note below). |
| Tooltip: click-to-pin, data links, ad-hoc filters                                              | Supported       | React `VizTooltip` footer                                                                                                                                                                            |
| `axisPointer`                                                                                  | Partial         | Crosshair via `tooltip.axisPointer`; shared on the time axis, per-item on category axes.                                                                                                             |
| `brush`                                                                                        | Partial         | `lineX` drag maps to the dashboard time range; time axis only.                                                                                                                                       |
| `markLine` / `markArea`                                                                        | Supported       | Threshold lines / regions on the shared value axis.                                                                                                                                                  |
| `legend`                                                                                       | Supported       | Grafana DOM legend (`addLegendOptions`); native legend hidden. Interactive show/hide + color persist as field-config overrides.                                                                      |
| `animation`                                                                                    | Supported       | Off by default for every family; opt in via the Advanced `animation.enabled` switch.                                                                                                                 |
| `color` / `textStyle`                                                                          | Supported       | Derived from the Grafana theme.                                                                                                                                                                      |
| `visualMap`                                                                                    | Not implemented | Registered for the heatmap family only.                                                                                                                                                              |
| `dataZoom`                                                                                     | Not implemented | Range zoom is delegated to `brush` -> dashboard time range.                                                                                                                                          |
| `toolbox` / `dataset` / `title` / `graphic` / `timeline` / `aria`                              | Not implemented | Not registered.                                                                                                                                                                                      |
| Other coordinate systems (`polar` / `parallel` / `singleAxis` / `geo` / `calendar` / `matrix`) | Not implemented | Cartesian `grid` only.                                                                                                                                                                               |
