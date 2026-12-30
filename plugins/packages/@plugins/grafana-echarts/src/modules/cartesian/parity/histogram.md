# Histogram editor option parity

Covers the `histogram` Series type of the ECharts **Cartesian** module ([../module.tsx](../module.tsx)), compared
with the core Grafana **Histogram** panel
([`public/app/plugins/panel/histogram/module.tsx`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/module.tsx)).
Tested with Grafana 13.2.

## Design

The panel keeps the raw frames. At each render, it makes the buckets with the steps of core `HistogramPanel`:

1. One frame, or only heatmap frames: the chart uses the bucket fields of the data (`xMin`, `xMax`). If one of the
   two fields is not there, `getHistogramFields` of `@grafana/data` finds it from the bucket size.
2. Else, `buildHistogram` of `@grafana/data` buckets the numeric fields with the bucket options.

The user transformations of the panel run before the buckets, because Grafana gives the transformed frames to the
panel. Each bucket is one bar from its lower bound to its upper bound, on a linear x axis. The bars are an ECharts
`custom` series (`lib/echarts/options/histogram.ts`). A field override of the Series type has no effect.

The panel has no migration from the older `histogram` switch, because the panel plugin is not released. The
Renderer reads `histogram: true` of a viz spec as the Series type `histogram` (`src/renderer/adapters/echarts/histogramOption.ts`),
because the `histogram` chart row of the contract sets it.

When the first two buckets have different sizes, the x axis is a log axis with base 2, as core `useLogScale`. The
exponential buckets of a Prometheus native histogram (a sparse heatmap-cells frame) are such buckets. The range is
the range of core `uPlot.rangeLog`: the min rounds down and the max rounds up to a power of 2.

When the exponential buckets have a zero or negative bound, a log axis cannot draw them. The x axis is then a
log-linear symlog axis. The threshold is the smallest nonzero bound of the exponential buckets, not the edge of the
zero bucket. The threshold maps to 1, each bucket factor is one axis unit, and a bound below the threshold maps
to 0. Thus the exponential buckets have equal widths, and the ticks sit on their bounds. Uniform buckets stay
linear, even when their ratios are close to 1. ECharts has no symlog axis, so the panel uses a value axis with the
transformed bounds.

Buckets with names (heatmap-rows `le` buckets, from `getHistogramFields`) go on an ordinal x axis, as core
`isOrdinalX`. Bucket `i` is from position `i` to `i + 1`. Each position has a tick with the name of the lower bound
of its bucket. The axis ends at the lower bound of the last bucket, the empty `+Inf` bucket that core adds.

The provisioned dashboard `provisioning/dashboards/cartesian/cartesian-histogram-parity.json` shows each case of the
gdev Histogram dashboard next to a core Histogram twin. The tests are
`src/lib/echarts/converters/histogram.test.ts` (the buckets against `buildHistogram`),
`src/lib/components/histogram.integration.test.tsx` (the drawn bars against the core buckets) and
`src/lib/components/histogram.canvas.test.tsx`.

## Panel options

| Core Grafana option | ECharts equivalent                                                            | Status       |
| ------------------- | ----------------------------------------------------------------------------- | ------------ |
| Bucket count        | `bucketCount`, given to `buildHistogram`. A value of 0 uses the default       | Supported    |
| Bucket size         | `bucketSize`, given to `buildHistogram`. A value of 0 uses the automatic size | Supported    |
| Bucket offset       | `bucketOffset`, given to `buildHistogram`                                     | Supported    |
| Combine series      | `combine`: one `Count` series                                                 | Supported    |
| Legend              | Legend options of the panel. The calcs reduce the raw values of each field    | Supported    |
| Tooltip             | "Bucket" header with the range, and the counts. Hidden mode draws no tooltip  | Supported    |
| —                   | "X tick rotation" (`xTickRotate`): rotates the bucket labels on the x axis    | ECharts-only |

## Field config

| Core Grafana setting        | ECharts equivalent                                                                                              | Status    |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- | --------- |
| Unit, decimals of the field | The x axis labels and the tooltip header                                                                        | Supported |
| Color scheme                | Classic palette over the count fields, as core `prepConfig`                                                     | Supported |
| Stacking (field)            | `custom.stacking`: Off, Normal and 100%, with the stacking groups of core                                       | Supported |
| Fill opacity                | `custom.fillOpacity` of each field                                                                              | Supported |
| Line width                  | `custom.lineWidth` of each field: the width of the border of the bars                                           | Supported |
| Gradient mode               | `custom.gradientMode`: None, Opacity, Hue and Scheme                                                            | Supported |
| Hide in area                | The legend toggle hides the bars. The hidden field still counts for the buckets                                 | Supported |
| Min, max (x range)          | The x range, rounded to the bucket size, as core                                                                | Supported |
| X scale (not an option)     | Linear. Log 2 for different bucket sizes, as core. Symlog for exponential buckets with a zero or negative bound | Supported |

The field settings Stacking, Fill opacity, Line width and Gradient mode have no default value in the cartesian
panel. A field with no setting uses the panel options `stacking` and `barFillOpacity`, and then the core defaults
(Off and 80). A field with no Line width uses the core default 1: a histogram does not read the panel `lineWidth`. The fields of one stacking group have the same mode, group name and scale, as core
`getStackingGroups`. The count axis is 0 to 100% only when each shown field stacks with 100%. The gradients of
Opacity and Hue go from the top to the bottom of the plot, as core `gradientFills.ts`. The gradient of Scheme has
the colors of the color scheme at counts of the count axis: the steps of "From thresholds", or the colors of a
scheme over the range of the bar tops. A fixed color has no scheme, so Scheme draws as None.

For the `histogram` Series type, the editor hides the options that the bars do not read:

- The panel option Line width of Graph styles. The bars do not read it. The field setting Line width of the
  Histogram category sets the border, as in core Histogram.
- The field settings Line style (with its dash pattern), Connect null values, Disconnect values and Line interpolation. Core
  Histogram does not have them. Grafana 13.2 and older do not give the panel options to a field setting, so
  they stay in view there.
- The "Add override property" picker does not offer the field options that the bars do not read: Series type,
  Stacking and Stack group of the other modes, Transform, Line style, Connect null values, Disconnect values, Fill below to, Line
  interpolation, Bar alignment, Show thresholds, Point size, Show points and Show values (`hideUnreadFieldConfigInHistogram`).
  Grafana 13.3 gives the panel options to `showIfOverride`. Before 13.3 the picker offers them, and the bars
  ignore them. An override that is already saved stays in the editor and keeps its value.

## Axis options

Core Histogram has no Axis options. The cartesian panel has the Axis options of core Time series, and the
histogram mode uses them for the count axis. All series are on one count axis. As the fields of one unit in the
other modes (`buildCartesianYAxes`), the Placement of the first field that has one (not Auto) sets the side, and
the first count field sets the other options. Thus an override of Label on a second series does nothing.

| Axis option                                | Histogram mode                                                             | Status    |
| ------------------------------------------ | -------------------------------------------------------------------------- | --------- |
| Placement                                  | The count axis on the left (Auto, Left) or on the right. Hidden draws none | Supported |
| Label                                      | The name of the count axis                                                 | Supported |
| Width                                      | The maximum width of the tick labels. A longer label is cut                | Supported |
| Show grid lines                            | The grid lines of the count axis. Auto shows them                          | Supported |
| Color                                      | Series: the axis has the color of the first series                         | Supported |
| Show border                                | The line and the ticks of the count axis                                   | Supported |
| Soft max                                   | The count axis includes the value. Not with only 100% stacking             | Supported |
| Range (not an option)                      | 0 to the highest bar plus the pad of core (`uPlot.rangeNum`, 10%)          | Supported |
| Scale (with Log base and Linear threshold) | A log axis cannot draw a bar, because each bar starts at 0                 | Hidden    |
| Centered zero                              | A count is never negative, so the axis has nothing below 0                 | Hidden    |
| Soft min                                   | The count axis starts at 0, and a count is never less than 0               | Hidden    |

Grafana 13.3 and later give the panel options to the field config editor, so the hidden options do not show there
(`hideUnreadFieldConfigInHistogram`). In Grafana before 13.3, the three hidden options stay in the editor and do nothing.
The field Min and Max are the x range, not the range of the count axis (see Field config).

## Change to core Histogram

Core keeps the settings in its own panel change handler
([`migrations.ts`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/migrations.ts)).
The handler reads the option names of this panel and the value `histogram` of `seriesType`, so do not rename them.
We changed a saved panel in the panel editor, saved it, and read the dashboard JSON (2026-12-29):

| Setting                                                                                  | Grafana 13.4.1 | Nightly `13.4.0-52416019446` |
| ---------------------------------------------------------------------------------------- | -------------- | ---------------------------- |
| Bucket count, Bucket size, Bucket offset, Combine series, Legend, Tooltip                | Lost           | Kept                         |
| Stacking, Fill opacity, Line width, Gradient mode, in the field defaults                 | Lost           | Lost                         |
| Fill opacity in a field override (a standard property of the same override, Unit, stays) | Lost           | Lost                         |
| The panel options Stacking (`stacking`) and Bar fill opacity (`barFillOpacity`)          | Lost           | Lost                         |

The options of the first row need [grafana/grafana#141239](https://github.com/grafana/grafana/pull/141239). The field settings also need
[grafana/scenes#1736](https://github.com/grafana/scenes/pull/1736), which is in Scenes 9.5.0. Core uses Scenes 9.3.4.
The two panel options stay lost with these changes, because core Histogram has only the field settings and its handler
does not read the panel names.
There is no e2e test yet: a nightly build has a lower version than 13.4.1, so a version range cannot select it.

## Known differences

- When each count is a whole number, the count axis has ticks only on whole numbers. Core also draws ticks
  between them for small counts, for example 0, 0.5, 1, 1.5, 2. Counts that are not whole numbers get the ticks
  of core.
- When each count is 0, the count axis is the axis that ECharts fits (0 to 1). Core draws no count labels.
- Before the panel knows the plot height, the count axis ends at the highest bar, with no pad.
- With a bucket offset, core starts the x axis at the first multiple of the bucket size above the first lower
  bound, so core cuts the first bucket. ECharts starts the x axis at the first lower bound. The tick labels are
  the same.
- A bucket option that is not valid does not show an error, as core. A negative size, or a size that is not a
  finite number, uses the automatic size, as core. A negative count, or a count that is not a finite number, uses
  the default count. For a negative count, core uses the smallest bucket size that is not less than the smallest
  gap between two values. An offset that is not a finite number is removed. Core gives `NaN` buckets for it.
- The panel shows an error view for more than 10000 buckets (`MAX_HISTOGRAM_BUCKETS`). Core has no limit.
- The x axis has 50 ticks or fewer before the plot width is known.
- Buckets of different sizes that are not exponential, with a lower bound of 0 or less, stay on a linear x axis,
  because a log axis cannot draw them. Core sets the log axis for them.
- Exponential buckets with a zero or negative bound use a symlog x axis. Core draws an empty plot for a native
  histogram (a heatmap-cells frame) with a bucket that starts below 0, because `getHistogramFields` of
  `@grafana/data` gives 1000 buckets between the two bounds of the first bucket, and no other bucket. Prometheus
  gives such a frame: the zero bucket is from the negative zero threshold to the positive zero threshold, and
  negative values have negative buckets. The Prometheus data source copies each bucket to `yMin` and `yMax`. On the
  linear x axis, the small exponential buckets were too thin to read: with buckets from 0.001 to 64, one zero
  bucket put 8 of 16 buckets in about 2 px at the left edge. The symlog axis gives each exponential bucket one
  width. A bound below the threshold maps to its value divided by the threshold, so a zero bucket that extends
  below the threshold keeps its width. The threshold is the smallest nonzero bound of the exponential buckets.
  The default Prometheus zero threshold (2^-128) is much smaller than that bound, so its zero bucket is 1 px wide.
- A histogram with a bucket that starts at 0 and exponential buckets above 1 also uses a symlog x axis. Core keeps
  a linear axis for this frame.
