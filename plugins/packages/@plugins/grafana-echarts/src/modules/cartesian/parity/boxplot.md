# Box plot editor option parity

Covers the ECharts **Cartesian** module ([../module.tsx](../module.tsx)) rendering
`seriesType: boxplot`.

## No core Grafana equivalent

Grafana core has **no box plot panel**, so there is no parity target. This doc
records the ECharts-only status rather than comparing option-for-option.

## Current support status

Box plot is a **multi-value** cartesian render type: each x position carries
the five-number summary (min, Q1, median, Q3, max). The render path is
`buildMultiValueOption` in
[../../../lib/echarts/charts/cartesian.ts](../../../lib/echarts/charts/cartesian.ts),
fed by
[../../../lib/echarts/converters/multiValueCartesian.ts](../../../lib/echarts/converters/multiValueCartesian.ts).

The panel-level Series type option selects it. When the frames have the five-number
shape, the option offers only candlestick and boxplot (`framesLookMultiValue`). The
per-field `seriesType` override does not offer it.

Each frame (query) with the five fields is one series. ECharts puts the series
side by side in each category. The series name is the frame name, then the refId.
If a name repeats, the labels of the frame are added to it. A name that still
repeats gets a number, from 2, so each name is unique.
The x-axis has the categories of all frames, in the order they are first seen
(time categories are in time order). A frame with no row for a category leaves a
gap. If no frame has the five fields, the frames are joined on their time or
category field and drawn as one series.

### Raw values

If no number field has one of the five names, the data is raw values. The panel
calculates the whiskers, Q1, median and Q3 of each number field of all frames, and
draws one series with one box for each field. The x-axis label is the display
name of the field. A query grouped by a tag returns one series for each tag, so
it draws one box for each tag over the dashboard time range.

- Each whisker ends at the last value that is not more than 1.5 times the
  interquartile range (Q3 minus Q1) from the box. This is the rule of Tukey, the
  default of matplotlib and R. The values after the whiskers are outliers, and
  each outlier draws as a point (equal outliers are one point). Without outliers, the whiskers are the min and
  the max. A whisker does not go into the box.
- The tooltip of a box names the whiskers "Lower whisker" and "Upper whisker".
  The tooltip of an outlier shows its value.
- The option **Show mean** (Graph styles) draws the mean of each field as a
  diamond marker, with the mean in its tooltip. A five-number frame has no raw
  values, so it has no outliers and no mean marker.
- With the tooltip mode All, the tooltip shows only one of the outliers of the
  hovered box.
- The outliers and the mean markers have no legend item. They hide with their
  series.
- Rows outside the dashboard time range and null, NaN and infinite values are
  not used.
- A field with no value keeps its label and draws no box. A field with one value
  draws a flat line.
- The quartiles use linear interpolation (the calculation of `number.quantile`
  of ECharts, the default of numpy and R). The core reducers "25th %" and "75th %" take the
  nearest value, so Q1 and Q3 can differ from a Stat panel on the same data:
  1, 2, 3, 4 gives Q1 1.75 here and 2 in a Stat panel.
- Each tooltip value has the unit and decimals of its raw field. A box has no
  data links, because it comes from all rows of the field.
- If only some of the five names are present, the panel shows the missing-field
  error.
- The output of the core Reduce transformation (Min, 25th %, Median, 75th %,
  Max) has three of the five names, so the panel shows the error "Field q1 is
  missing". Rename `25th %` to `q1` and `75th %` to `q3` with Organize fields to
  draw it as a summary.
- The output of the core Group by transformation (`value (min)`, `value (p25)`
  and so on) has none of the five names, so it is read as raw values: the panel
  draws one box for each calculation, and each box mixes the groups, with no
  error. Rename the fields to `min`, `q1`, `median`, `q3` and `max` with
  Organize fields to draw it as a summary.
- All boxes share one value axis, with the unit of the first number field. A
  field with a different unit and a much smaller range draws as a flat line.
  The time series of this plugin give each unit its own axis.
- All boxes are one series, so they share one color: the color of the first raw
  field. A color override on one raw field does not change its box. A color
  override on the series name changes all boxes. The series name is the refId
  when all boxes come from one query, and `Boxplot` when they come from more
  than one query or the refId is empty.

Unlike candlestick's OHLC convention, box plot has **no Grafana-native field
convention**; the five-number mapping is defined entirely by this plugin's
converter.

## Options

| Area                          | Status                                            |
| ----------------------------- | ------------------------------------------------- |
| Render type selection         | Panel-level Series type (multi-value frames only) |
| Five-number field mapping     | By field name, or calculated; no editor UI        |
| Outliers (raw values)         | Always drawn; 1.5 × IQR, no editor UI             |
| Mean marker (raw values)      | `boxplotShowMean` switch (Show mean)              |
| Tooltip mode                  | `tooltip.mode`                                    |
| Legend                        | Grafana legend via `addLegendOptions`             |
| Standard field-config options | Full set kept (Color customized)                  |
| Editor mode                   | `editorMode` radio (Default / Advanced)           |
| Performance overrides         | Not shown (line-only), see below                  |

## Notes / gaps

- Purely ECharts-side. There is no core panel to reach parity with; any future
  work is about documenting the five-number field convention.
- Show points and Advanced **Downsampling** do not show for boxplot (they are
  line-only). `converters/multiValueCartesian.ts` has no `showSymbol`/`sampling`
  equivalent to drive. `animation.enabled` does apply. See
  [performance.md](../../../../docs/performance.md).

## ECharts API support

High-level [ECharts option](https://echarts.apache.org/en/option.html) components
used by this render path. See [cartesian.ts](../../../lib/echarts/families/cartesian.ts) for
the registered runtime surface.

| ECharts API                                                                                    | Status          | Notes                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `series` (boxplot)                                                                             | Supported       | `seriesType: boxplot`, selected by the panel Series type when the frames have the five-number shape.                                                                                                                                                                                                                                            |
| `series` (scatter)                                                                             | Supported       | The outliers and the mean markers of a boxplot of raw values.                                                                                                                                                                                                                                                                                   |
| `grid`                                                                                         | Supported       | Single cartesian grid; spacing adapts to the legend.                                                                                                                                                                                                                                                                                            |
| `xAxis` / `yAxis`                                                                              | Supported       | Category x (ISO-timestamp labels); single shared value axis.                                                                                                                                                                                                                                                                                    |
| `tooltip`                                                                                      | Supported       | Rendered by a React `@grafana/ui` `VizTooltip` overlay; category axis uses per-item `trigger`. One row per packed dimension (Min/Q1/Median/Q3/Max), each resolving its own field, so a pinned item's footer unions their data links. Hide in area: Tooltip, in a "Fields with name" override that names a field, removes the row of that field. |
| Tooltip: click-to-pin, links                                                                   | Supported       | React `VizTooltip` footer, unioned across the five fields                                                                                                                                                                                                                                                                                       |
| `axisPointer`                                                                                  | Partial         | Per-item crosshair only (category axis has no shared pointer).                                                                                                                                                                                                                                                                                  |
| `brush`                                                                                        | Partial         | `lineX` drag maps category indices back to the dashboard time range.                                                                                                                                                                                                                                                                            |
| `markLine` / `markArea`                                                                        | Supported       | Threshold lines / regions on the shared value axis.                                                                                                                                                                                                                                                                                             |
| `legend`                                                                                       | Supported       | Grafana DOM legend (`addLegendOptions`); native legend hidden. Interactive show/hide (via the core `hideSeriesFrom` byNames override) + color (via `byName`) read directly (per series, not per field).                                                                                                                                         |
| `animation`                                                                                    | Supported       | Off by default for every family; opt in via the Advanced `animation.enabled` switch.                                                                                                                                                                                                                                                            |
| `color` / `textStyle`                                                                          | Supported       | Derived from the Grafana theme.                                                                                                                                                                                                                                                                                                                 |
| `visualMap`                                                                                    | Not implemented | Registered for the heatmap family only.                                                                                                                                                                                                                                                                                                         |
| `dataZoom`                                                                                     | Not implemented | Range zoom is delegated to `brush` -> dashboard time range.                                                                                                                                                                                                                                                                                     |
| `toolbox` / `dataset` / `title` / `graphic` / `timeline` / `aria`                              | Not implemented | Not registered.                                                                                                                                                                                                                                                                                                                                 |
| Other coordinate systems (`polar` / `parallel` / `singleAxis` / `geo` / `calendar` / `matrix`) | Not implemented | Cartesian `grid` only.                                                                                                                                                                                                                                                                                                                          |
