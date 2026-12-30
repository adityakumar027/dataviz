# XY chart (scatter) editor option parity

Covers the ECharts **Cartesian** module ([../module.tsx](../module.tsx)) rendering
`seriesType: scatter` / `effectScatter`, compared against core Grafana's **XY
Chart** panel
([`public/app/plugins/panel/xychart/module.tsx`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/xychart/module.tsx)).

See [timeseries.md](./timeseries.md) for the shared-module note: scatter is one
render type of the family-fixed Cartesian panel, selected per field via
`seriesType`.

## Design difference

Core XY Chart is built around explicit **series mapping**: the user maps X and Y
(and optional size/color) fields per series, either automatically or manually.
This module has the same `mapping` and `series` options (`applySeriesMapping`), but
no editor for `series` (#526). A `series` value comes only from the dashboard
JSON. A change from a core XY chart panel does not keep `mapping` and `series`
(#530).

In Auto mode, a saved frame, X field or Y field of a series applies, as core, also
on the time axis. When they match no series, the panel shows No data. With no
saved X field:

- The frames have no time field: the first number field of each frame is X, on a
  number x axis. Each other number field is one series. A string field does not
  change the rule. The x tick labels and the X row of the tooltip have the unit
  and the decimals of the X field. The name of the X field is below the axis. The
  X field takes no palette color, so the first series has the first color. With
  two or more frames, the axis is that of the X field of the first series. The X
  field stays when the legend hides the other fields. When no frame has a second
  number field, the panel shows a message in place of the chart.
- A frame has a time field: the chart keeps the time axis. Core uses the first
  number field as X there too. To get that, use Manual mode.

In Manual mode, each entry of `series` is one series: its frame (by index), its X
field and its Y field. An X field of the type time gives the time axis. An entry
with no frame, no X field or no Y field draws no series. With no series, the panel
shows No data.

The legend, the tooltip and the chart show the series names without the words
that all names start with and end with, as core `autoNameSeries`. The overrides
and a legend click use the full name of the field. When a name has only common
words, all names stay full. Core then shows an empty name. A scatter on a time
axis in Auto mode with no saved frame or field keeps the full names. A field that a Hide in area: Viz override
hides does not count for the short names and takes no palette color, as core. A
legend click does not change the names or the colors.

The mapping applies when the panel series type is `scatter` or `effectScatter`. A
`scatter` field override on a bar panel or a line panel stays on the category
axis of that panel.

The tooltip shows the point below the pointer, as core. Annotations have a time,
so the number x axis draws none.

On the number x axis, the legend does not list a field that a Hide in area: Viz
override hides, as core. A series that a legend click hides stays grey in the
legend. The Renderer lists both, because its user can show each of them with the
legend.

## Tooltip of a point on the number x axis

As core `XYChartTooltip`
([source](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/xychart/XYChartTooltip.tsx)):

- The header is the series name, with a round marker in the solid color of the
  point. The fill opacity does not change the marker.
- The rows are the X field, the Y field, and then the other fields of the same
  row in frame order. The other series of the frame are not rows. A number field
  that Hide in area hides from the chart only is a row. A label has no series
  name in it (`stripSeriesName` of core).
- Each value is the display value of the field: unit, decimals, value mappings.
  An empty cell shows the No value text of the field, or nothing when it has
  none.
- Hide in area: Tooltip removes the row of the field. The value comes from the
  defaults and the overrides, not from the legend (`decoupleHideFromState` of
  core). Thus a legend click does not remove the X row. When the Y field is
  hidden, the header and the other rows stay.
- The pinned footer has the data links of the Y field only. A one-click link of
  the Y field shows "Click to open" on hover, and a click on the point opens it.
- The All mode draws as Single. Core offers Single and Hidden only.

Differences:

- Core shows no header marker for a color scheme other than Classic palette and
  Single color. The ECharts header marker has the color of the point.
- The actions of the Y field need the actions in the shared tooltip footer
  (#590).
- The size row and the color row need the size field (#527) and the color field
  (#528). In Auto mode, a saved size field or color field draws as a series.

## Panel options

| Core Grafana option                            | ECharts equivalent                                                                                                                                                                                                     | Status        |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Series mapping (auto/manual)                   | `mapping`, with the core values and default. With a time field, Auto keeps the time axis                                                                                                                               | Supported     |
| Series editor (per-series X/Y/size/color/name) | none; the chart reads the frame, X, Y and name of a saved `series`                                                                                                                                                     | Not supported |
| Point size / size field                        | `pointSize` (one size for each point, Default tier); no size field                                                                                                                                                     | Partial       |
| Color by field                                 | none (Color field config)                                                                                                                                                                                              | Partial       |
| Tooltip: mode                                  | `tooltip.mode`; on the number x axis, All draws as Single, as core                                                                                                                                                     | Supported     |
| Legend                                         | Grafana legend via `addLegendOptions`; interactive show/hide + color persist as field-config overrides                                                                                                                 | Supported     |
| —                                              | `editorMode` radio (Default / Advanced editor tiers)                                                                                                                                                                   | ECharts-only  |
| —                                              | Advanced: `performance.downsampling` (line-only), `animation.enabled` (off by default); `scatter` auto-enables `large` at 2,000+ points/series (`effectScatter` untouched). Show points is Default tier (Graph styles) | Advanced      |

## Standard (field-config) options

Both keep the full standard field-config set; this module customizes Color, and
data links have the One click switch, as core XY chart and Time series.

The series on the number x axis read these field settings, with the core paths,
values and defaults. A scatter on a time axis or a category axis ignores them.

- `show`: Points (default), Lines or Both. A line connects the points in row
  order. ECharts draws Lines and Both as one `line` series, so an `effectScatter`
  has no ripple there. The line joins the points on each side
  of a null value, as core.
- `pointShape`: Circle (default) or Square.
- `pointStrokeWidth`: 0 to 10, default 1.
- `fillOpacity`: 0 to 100, default 50. It is in the Histogram category.
- `lineWidth`: default 2. It is in the Histogram category.
- `lineStyle`: solid, dash or dots. It is in the Graph styles category.

The panel options Line width and Fill opacity do not change these series.

## Notes / gaps

- Core shows the common words of the series names as the Y axis label. The chart
  does not.
- A bar field override on the number x axis ignores "Bar alignment" and "Bar
  width factor".
- `effectScatter` (animated points) is an ECharts-only render type with no core
  Grafana counterpart.

## ECharts API support

High-level [ECharts option](https://echarts.apache.org/en/option.html) components
used by this render path. See [cartesian.ts](../../../lib/echarts/families/cartesian.ts) for
the registered runtime surface.

| ECharts API                                                                                    | Status          | Notes                                                                                                                                          |
| ---------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `series` (scatter / effectScatter)                                                             | Supported       | `seriesType: scatter` / `effectScatter`; the X/Y mapping is in the frames, not in `dataset` / `encode`.                                        |
| `grid`                                                                                         | Supported       | Single cartesian grid; spacing adapts to stacked y-axes and legend.                                                                            |
| `xAxis` / `yAxis`                                                                              | Supported       | X follows the data and the series mapping (a time axis, or a `value` axis for a number field); one y-axis per field unit.                      |
| `tooltip`                                                                                      | Supported       | Rendered by a React `@grafana/ui` `VizTooltip` overlay; mode maps to `trigger` (item / axis / none). Supports pin, data links, ad-hoc filters. |
| `axisPointer`                                                                                  | Partial         | Crosshair via `tooltip.axisPointer`; shared on the time axis, per-item on category axes.                                                       |
| `brush`                                                                                        | Partial         | `lineX` drag maps to the dashboard time range; time axis only.                                                                                 |
| `markLine` / `markArea`                                                                        | Supported       | Threshold lines / regions on the shared value axis.                                                                                            |
| `legend`                                                                                       | Supported       | Grafana DOM legend (`addLegendOptions`); native legend hidden. Interactive show/hide + color persist as field-config overrides.                |
| `animation`                                                                                    | Supported       | Off by default for every family; opt in via the Advanced `animation.enabled` switch.                                                           |
| `color` / `textStyle`                                                                          | Supported       | Derived from the Grafana theme.                                                                                                                |
| `visualMap`                                                                                    | Not implemented | Registered for the heatmap family only.                                                                                                        |
| `dataZoom`                                                                                     | Not implemented | Range zoom is delegated to `brush` -> dashboard time range.                                                                                    |
| `dataset`                                                                                      | Not implemented | No `dataset` / `encode`; `applySeriesMapping` maps X and Y.                                                                                    |
| `toolbox` / `title` / `graphic` / `timeline` / `aria`                                          | Not implemented | Not registered.                                                                                                                                |
| Other coordinate systems (`polar` / `parallel` / `singleAxis` / `geo` / `calendar` / `matrix`) | Not implemented | Cartesian `grid` only.                                                                                                                         |
