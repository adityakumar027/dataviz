# Candlestick editor option parity

Covers the ECharts **Cartesian** module ([../module.tsx](../module.tsx)) rendering
`seriesType: candlestick`, compared against core Grafana's **Candlestick** panel
([`public/app/plugins/panel/candlestick/module.tsx`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/candlestick/module.tsx)).

## Current support status

Candlestick is a **multi-value** cartesian render type: each x position carries
several aligned dimensions (OHLC). The render path is `buildMultiValueOption` in
[../../../lib/echarts/charts/cartesian.ts](../../../lib/echarts/charts/cartesian.ts),
fed by
[../../../lib/echarts/converters/multiValueCartesian.ts](../../../lib/echarts/converters/multiValueCartesian.ts).

The panel-level Series type option selects it. When the frames have the OHLC shape,
the option offers only candlestick and boxplot (`framesLookMultiValue`). The per-field
`seriesType` override does not offer it. The mode, candle style and color options of
core have no equivalent.

## Field mapping

The Candlestick options have a field picker for open, high, low, close and volume, with the
paths of core (`fields.open` and so on). The pickers show when the Series type option is
candlestick, and not for Auto. `findCandlestickFields` and `fillCandlestickFields` in the
converter find the fields as core
[`prepareCandlestickFields`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/candlestick/fields.ts):

1. The selected field, by display name or field name.
2. A default name, in upper or lower case: `open`/`o`, `high`/`h`/`max`, `low`/`l`/`min`,
   `close`/`c`.
3. With no open and no close, the first number field is open. With only open, close is the
   next open. With only close, open is the previous close. With no high or no low, the open
   field is used.

The rows are sorted by time first, as in core, so the next open and the previous close are
correct for data with the newest row first.

If a selected field is not in the data and no default name matches, step 3 does not fill that
value, as in core. The panel then shows a data issue that names the value. Open has one
exception, also as in core: if there is no close, the first number field is open, and the panel
draws. For example, with `fields.open: "gone"` and only a `volume` field, the candles use
`volume`.

Differences from core:

- `high` is used before `h` and `max`, also when `max` is an earlier field. Core uses the
  first field that has one of the names. The same applies to the other values.
- Auto selects candlestick only for the full names `open`, `high`, `low` and `close`. For
  other names, set the Series type option to candlestick.
- The panel saves the volume field and does not draw it
  ([#491](https://github.com/grafana/dataviz/issues/491)).

## Several queries

Several frames with a time field are joined on time, as core does
([`fields.ts`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/candlestick/fields.ts)).
One candle can use fields from several queries. If two frames have a field with the same
name, the field of the first frame is used. The panel draws one candle series.

- A joined row without an OHLC value is not drawn, because the category axis has one slot
  for each row.
- The message "Data outside time range" and its button use only the times of the candles. The values of another
  query do not count, as in core.
- Automatic selection of the series type reads only the first query. If the OHLC fields
  are in different queries, set the Series type option to candlestick.

## Panel options

| Core Grafana option                       | ECharts equivalent                                                 | Status        |
| ----------------------------------------- | ------------------------------------------------------------------ | ------------- |
| Mode (Candles / Volume / Both)            | none                                                               | Not supported |
| Candle style (Candles / OHLC bars)        | none                                                               | Not supported |
| Color strategy (since open / prior close) | none                                                               | Not supported |
| Up color / down color                     | none                                                               | Not supported |
| Open/High/Low/Close field pickers         | `fields.open`, `fields.high`, `fields.low`, `fields.close`         | Supported     |
| Volume field picker                       | `fields.volume` (saved, not drawn)                                 | Partial       |
| Additional fields (ignore / include)      | none                                                               | Not supported |
| Tooltip: mode                             | `tooltip.mode`                                                     | Supported     |
| Legend                                    | Grafana legend via `addLegendOptions`                              | Supported     |
| Annotations: points and regions           | `data.annotations` at the nearest candle                           | Partial       |
| Annotations: Hide lines and areas         | `options.annotations` lines and bands                              | Supported     |
| Annotations: Enable multi-row annotations | `options.annotations.multiLane` hides the lines and bands, as core | Partial       |
| Annotations: Enable annotation clustering | `options.annotations.clustering`, by the distance between candles  | Partial       |
| Exemplars                                 | `data.annotations` frames named `exemplar`, at the nearest candle  | Partial       |
| —                                         | `editorMode` radio (Default / Advanced tiers)                      | ECharts-only  |
| —                                         | Advanced: `animation.enabled` (off by default)                     | Advanced      |

## Standard (field-config) options

The Cartesian module keeps the full standard field-config set (customizing only
Color), matching core Candlestick which uses the timeseries graph field config.

## Notes / gaps

- The candle mode and style, and the up and down colors, are not exposed.
- Show points and Advanced **Downsampling** do not show for candlestick (they are
  line-only). `converters/multiValueCartesian.ts` never calls `getSeriesPerfOptions`.
  ECharts supports `large`/`largeThreshold` on candlestick, so wiring that converter
  is an option. See [performance.md](../../../../docs/performance.md).
- **Annotations** use the code of the time axis ([timeseries.md](./timeseries.md)):
  a dashed line for a point, and a band with a dashed line at each edge for a region.
  Core Candlestick draws them on a time axis. This panel draws candles on a category
  axis, which rounds a value to a category index. Thus each annotation time moves to
  the nearest candle. A region with both edges nearest to one candle is one line.
  Marks before the first candle or after the last candle do not draw, and regions are
  clipped to the candles. Boxplot draws no annotations. The candlestick draws the
  markers under the plot (a triangle for a point, a bar for a region). A hover on a marker
  shows the annotation tooltip of the time axis, with the time of the annotation and not
  the time of its candle. The tooltip of a cluster shows each of its annotations. The
  annotation options (line width, band opacity, multi-row, clustering) apply as on the time
  axis ([timeseries.md](./timeseries.md)). Tests:
  [marker tooltip](../../../lib/components/annotation-markers.integration.test.tsx),
  [canvas baseline](../../../lib/components/annotations.canvas.test.tsx),
  [integration](../../../lib/components/annotations.integration.test.tsx),
  [options integration](../../../lib/components/annotation-options.integration.test.tsx). Dashboard:
  `provisioning/dashboards/cartesian/cartesian-annotations.json`.
- **Exemplars** use the markers and the tooltip of the time axis ([timeseries.md](./timeseries.md)), all in the
  color of the first number field, as core. As an annotation, each marker is at the candle nearest to its time, and
  an exemplar before the first candle or after the last candle does not draw. The tooltip shows the time of the
  exemplar. Boxplot draws none. Tests:
  [integration](../../../lib/components/cartesian-exemplars.integration.test.tsx).

## ECharts API support

High-level [ECharts option](https://echarts.apache.org/en/option.html) components
used by this render path. See [cartesian.ts](../../../lib/echarts/families/cartesian.ts) for
the registered runtime surface.

| ECharts API                                                                                    | Status                                                         | Notes                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `series` (candlestick)                                                                         | Supported                                                      | `seriesType: candlestick`, selected by the panel Series type when the frames have the OHLC shape.                                                                                                                                                                                                                                                |
| `grid`                                                                                         | Supported                                                      | Single cartesian grid; spacing adapts to the legend.                                                                                                                                                                                                                                                                                             |
| `xAxis` / `yAxis`                                                                              | Supported                                                      | Category x (ISO-timestamp labels); single shared value axis.                                                                                                                                                                                                                                                                                     |
| `tooltip`                                                                                      | Supported                                                      | Rendered by a React `@grafana/ui` `VizTooltip` overlay; category axis uses per-item `trigger`. One row per packed dimension (Open/Close/Low/High), each resolving its own field, so a pinned candle's footer unions their data links. Hide in area: Tooltip, in a "Fields with name" override that names a field, removes the row of that field. |
| Tooltip: click-to-pin, data links                                                              | React `VizTooltip` footer, unioned across the four OHLC fields | Supported                                                                                                                                                                                                                                                                                                                                        |
| `axisPointer`                                                                                  | Partial                                                        | Per-item crosshair only (category axis has no shared pointer).                                                                                                                                                                                                                                                                                   |
| `brush`                                                                                        | Partial                                                        | `lineX` drag maps category indices back to the dashboard time range.                                                                                                                                                                                                                                                                             |
| `markLine` / `markArea`                                                                        | Supported                                                      | Threshold lines / regions on the shared value axis. Annotation lines / bands at the nearest candle.                                                                                                                                                                                                                                              |
| `legend`                                                                                       | Supported                                                      | Grafana DOM legend (`addLegendOptions`); native legend hidden. Interactive show/hide (via the core `hideSeriesFrom` byNames override) + color (via `byName`) read directly (per series, not per field).                                                                                                                                          |
| `animation`                                                                                    | Supported                                                      | Off by default for every family; opt in via the Advanced `animation.enabled` switch.                                                                                                                                                                                                                                                             |
| `color` / `textStyle`                                                                          | Supported                                                      | Derived from the Grafana theme.                                                                                                                                                                                                                                                                                                                  |
| `visualMap`                                                                                    | Not implemented                                                | Registered for the heatmap family only.                                                                                                                                                                                                                                                                                                          |
| `dataZoom`                                                                                     | Not implemented                                                | Range zoom is delegated to `brush` -> dashboard time range.                                                                                                                                                                                                                                                                                      |
| `toolbox` / `dataset` / `title` / `graphic` / `timeline` / `aria`                              | Not implemented                                                | Not registered.                                                                                                                                                                                                                                                                                                                                  |
| Other coordinate systems (`polar` / `parallel` / `singleAxis` / `geo` / `calendar` / `matrix`) | Not implemented                                                | Cartesian `grid` only.                                                                                                                                                                                                                                                                                                                           |
