# Multi-value cartesian

Multi-value cartesian charts carry **several aligned numeric dimensions per x
position** instead of the single value of a line or bar:

- **Candlestick** — `[open, close, low, high]` per point
  (https://echarts.apache.org/en/option.html#series-candlestick.data)
- **Boxplot** — `[min, Q1, median, Q3, max]` per point
  (https://echarts.apache.org/en/option.html#series-boxplot.data)

- Converter: `multiValueCartesianToEChartsOption` —
  `src/lib/echarts/converters/multiValueCartesian.ts`
- Chart family: the **cartesian** panel (`seriesType` of `candlestick` or
  `boxplot`)

## Grafana data plane equivalent

There is **no dedicated data plane type** for OHLC or five-number-summary data.
A candlestick frame is structurally a **`TimeSeriesWide`** frame (a time field
plus several numeric fields), and a categorical boxplot is structurally the
**Numeric** kind. See https://grafana.com/developers/dataplane/timeseries and
https://grafana.com/developers/dataplane/numeric.

For a candlestick, the converter joins the frames that have a time field
(`resolveCandlestick`). A boxplot reads each frame. Both map fields by **name
convention** rather than turning every numeric field into its own series. The
Candlestick options can select a field for each value.

## How a frame is read

Fields are resolved by a case-insensitive name convention:

| Series      | Field names (detection order)                              | Fallback                                                                                     |
| ----------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| candlestick | `open`/`o`, `high`/`h`/`max`, `low`/`l`/`min`, `close`/`c` | the next open, the previous close, or the open field, as core ([parity][candlestick-parity]) |
| boxplot     | `min`, `q1`, `median`, `q3`, `max`                         | calculated from raw number fields, see below                                                 |

[candlestick-parity]: ../src/modules/cartesian/parity/candlestick.md#field-mapping

- Each row becomes one item: the aligned dimension array
  (`field.values[row] ?? null` per field).
- A candlestick frame is a **single series**, named from `frame.name` (falling
  back to `"OHLC"`), colored from the `close` field.
- Each boxplot frame with the five fields is **one series**, colored from the
  `median` field. The name is `frame.name`, then the refId, then `"Boxplot"`. If
  a name repeats, the labels of the frame are added to it. A name that still
  repeats gets a number, from 2, so each name is unique. If no frame has the
  five fields, the frames are joined on their time or category field and drawn
  as one series.
- If no number field has one of the five boxplot names, the data is **raw
  values**. Each number field of all frames (a **`TimeSeriesMulti`** or
  **`TimeSeriesWide`** response, or the Numeric kind) becomes one item of one
  series: `[lower whisker, Q1, median, Q3, upper whisker]` of its values
  (`rawBoxplotStats`). Each whisker ends at the last value that is not more
  than 1.5 times the interquartile range from the box. The values after the
  whiskers are outliers, and they draw as points of a scatter series. The "Show
  mean" option draws the mean of each field as a marker of a second scatter
  series. The
  category is the display name of the field, and the series name is the refId
  when all frames have the same one, then `"Boxplot"`. The series has the color
  of the first raw field. Rows outside the dashboard `timeRange`,
  and null, NaN and infinite values are not used. A field with no value gives five
  nulls. The quartiles use linear interpolation.
- Before mapping, fields that are not string, numeric, or time are stripped
  (`filterUnsupportedFields`, `src/lib/grafana/filtering.ts`).

### Detection order is not emit order (candlestick)

The names above are the plugin's **detection** convention — the order of
`CANDLESTICK_FIELDS` in `src/lib/echarts/converters/multiValueCartesian.ts`,
which reads OHLC as `['open', 'high', 'low', 'close']`. That is _not_ the order
ECharts wants.

An ECharts candlestick item is **OCLH**: `[open, close, lowest, highest]`, so
index 1 is `close` and index 3 is `high`. `buildCandlestick` therefore reorders
on emit, mapping each row through `rowValues([open, close, low, high], row)`.
Anywhere you compare the two lists, remember the detection array is name-lookup
order and the emitted array is ECharts value order.

Boxplot has no such mismatch: `BOXPLOT_FIELDS`
(`min`/`q1`/`median`/`q3`/`max`) is both the detection order and the ECharts
value order, so it is emitted as resolved.

The alternative to reordering in the converter is to leave the source columns
alone and let ECharts remap them: with a dataset whose columns are
`[x, open, high, low, close]`, `encode.y: [1, 4, 3, 2]` picks open, close,
lowest, highest in the order the series expects. This plugin builds `series.data`
directly rather than using `dataset`, so it reorders instead.

### X axis (categories)

The chart draws on a **category** x-axis (one category per rendered row):

- **With a time field**, each row is labelled by its timestamp (ISO string) and
  rows outside the dashboard `timeRange` are dropped, so the panel tracks the
  time window (matching Grafana's native candlestick).
- **Without a time field** (e.g. a categorical boxplot), the shared
  string/row-index [categories](./categorical.md) are used and every row is kept.
- **With several boxplot frames**, the axis has the categories of all frames, in
  the order they are first seen (time categories are in time order). A frame with
  no row for a category leaves a gap.

## Divergences from the data plane spec

- **Candlestick: one series.** Several frames with a time field are joined on
  time into one candle series. A boxplot draws one series for each frame.
- **Name-convention field mapping.** Candlestick uses the default names of core
  Candlestick, and returns `null` when a value has no field. Boxplot has no Grafana-native
  convention, so it uses `min`/`q1`/`median`/`q3`/`max` names — a plugin
  convention, not a spec. Without these names, it calculates the five values
  from the raw number fields.
- **Category axis, not a continuous time axis.** Even for time-based candlesticks
  the x-axis is categorical; time-range tracking is emulated by dropping
  out-of-range rows rather than pinning the axis extent.
- **Timezone-naive labels.** Timestamps are formatted as ISO strings at convert
  time; timezone-aware rendering is a separate render-step concern.
- Bullish/bearish (candlestick) styling is not derived from the data; a single
  fallback color is used.

Returns `null` when no usable multi-value data can be derived, so callers can
fall back to a no-data view.
