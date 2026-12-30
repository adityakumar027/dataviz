import {
  type DisplayProcessor,
  type Field,
  type FieldConfigSource,
  formattedValueToString,
  getDisplayProcessor,
  type GrafanaTheme2,
} from '@grafana/data';
import {
  AxisPlacement,
  type GraphFieldConfig,
  GraphGradientMode,
  StackingMode,
  TooltipDisplayMode,
} from '@grafana/schema';
import { type CustomSeriesOption, type CustomSeriesRenderItem, type LinearGradientObject } from 'echarts';
import { type TopLevelFormatterParams } from 'echarts/types/dist/shared';
import { type XAXisOption, type YAXisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { buildCartesianYAxes, getAxisGridSpacing } from 'lib/echarts/axes/yAxes';
import { getCoreYAxisTicks } from 'lib/echarts/axes/yTicks';
import { type HistogramModel, isOrdinalHistogram } from 'lib/echarts/converters/histogram';
import { getCartesianGrid, OUTER_BOUNDS_GRID, X_AXIS_SPACE } from 'lib/echarts/grid/grid';
import { clipRectByRect } from 'lib/echarts/options/binnedHeatmap';
import { getBarFillColor } from 'lib/echarts/options/bars';
import { getScaleGradientStops } from 'lib/echarts/extensions/plotGradient';
import {
  type GradientStop,
  getHueGradientStops,
  getOpacityGradientStops,
  getSchemeGradient,
  type SchemeGradient,
} from 'lib/grafana/fields/gradientColors';
import {
  getHistogramFieldStyles,
  getHistogramStackingGroups,
  type HistogramFieldStyle,
  type HistogramStackingGroup,
} from 'lib/grafana/fields/histogramStyle';
import { getXTickSpacing } from 'lib/echarts/axes/xTickSpacing';
import {
  cartesianCategoryDefaultOptions,
  getCartesianAxisStyle,
  getXTickRotate,
  mergeAxisStyle,
} from 'lib/echarts/options/cartesian';
import { resolveEChartsLegend } from 'lib/echarts/options/legend';
import { isRect } from 'lib/echarts/options/narrowing';
import { type EChartCartesianSeriesOption } from 'lib/echarts/charts/types';
import { getSeriesColor } from 'lib/echarts/style';
import { seriesTooltip } from 'lib/echarts/tooltip/option';
import { type TooltipModel, type TooltipRow, type TooltipSink } from 'lib/echarts/tooltip/types';
import { getFieldConfigFromField } from 'lib/grafana/fields/fieldConfig';
import { getHiddenSeriesNames } from 'lib/grafana/fields/seriesConfig';
import { type PanelOptions } from 'types';

// The core Histogram panel draws each bucket as a bar from its lower to its upper bound, on a linear x axis.
// When the first two buckets have different sizes and every bound is above 0, the x axis is a log axis with base 2
// (`getLogXRange`). Exponential buckets with a zero or negative bound go on a log-linear symlog axis (`getSymlogScale`).
// Buckets with names (heatmap-rows `le` buckets) go on an ordinal x axis: bucket `i` is from position `i` to
// `i + 1`, and the tick at position `i` has the name of the lower bound of bucket `i`.
// Core source: https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/Histogram.tsx
// The bars are a `custom` series, because an ECharts `bar` series has one width for all bars.
// https://echarts.apache.org/en/option.html#series-custom

/** Dimensions of one bar: `[xMin, xMax, base, top, count]`. */
const X_MIN = 0;
const X_MAX = 1;
const BASE = 2;
const TOP = 3;
const COUNT = 4;

/** Smallest space between two x tick labels, in px, as the uPlot default of a horizontal axis. */
const X_TICK_MIN_SPACE = 60;

/** The most x ticks. With no plot width, a small bucket size on a wide x range can give millions of ticks. */
const MAX_X_TICKS = 50;

/** Space on the right of the plot, in px, for the right half of the last x label. */
const X_LABEL_OVERHANG = 16;
// `outerBounds` holds a rotated label in full, so the grid needs only the default 8 px padding on the right.
const ROTATED_RIGHT_PADDING = 8;

/** The tolerance of the check that an x bound is a multiple of the bucket size, as a part of the bucket size. */
const X_TICK_TOLERANCE = 1e-6;

/** The relative tolerance of the bucket factor of a symlog axis. */
const SYMLOG_FACTOR_TOLERANCE = 1e-6;

export interface HistogramOptionInput {
  model: HistogramModel;
  theme: GrafanaTheme2;
  options: PanelOptions;
  fieldConfig: FieldConfigSource;
  isGrafanaLegend: boolean;
  plotWidth?: number;
  plotHeight?: number;
  tooltipSink?: TooltipSink;
}

/** The color of each count field: the classic palette counts only the count fields, as core `prepConfig`. */
export function getHistogramColors(model: HistogramModel, theme: GrafanaTheme2): string[] {
  return model.counts.map((field, seriesIndex) =>
    getSeriesColor({ ...field, state: { ...field.state, seriesIndex } }, theme)
  );
}

/** The ECharts option of a histogram: one custom series of bars for each count field. */
export function buildHistogramOption(input: HistogramOptionInput): EChartCartesianSeriesOption {
  const { model, theme, options, isGrafanaLegend } = input;
  const hidden = getHiddenSeriesNames(input.fieldConfig, model.names);
  const colors = getHistogramColors(model, theme);
  const styles = getHistogramFieldStyles(model.counts, options);
  const groups = getHistogramStackingGroups(model.counts, styles, (i) => hidden.has(model.names[i]));
  const percent = isPercentOnly(model, styles, hidden);
  const bounds = getBucketBounds(model);
  const scale = getXAxisScale(bounds);
  const range = getXAxisRange(model, bounds, scale);
  // A symlog axis uses the transformed bucket bounds. The raw bounds keep a bucket at the edge of the range.
  const barRange = scale.type === 'symlog' ? (getBucketXRange(bounds) ?? {}) : range;
  const rows = getBarRows(model, bounds, groups, barRange);
  const axisRows = scale.type === 'symlog' ? getSymlogRows(rows, scale) : rows;
  const axisStyle = getCartesianAxisStyle(theme);
  const countDisplay = getDisplay(model.counts[0], theme);
  const hoverOrder = getHoverOrder(model, rows, hidden);
  const topRange = getHistogramTopRange(
    rows,
    (i) => !hidden.has(model.names[i]),
    (j) => isBucketInRange(bounds, barRange, j)
  );
  // One count axis for all series: each count field gets the unit of the first and one Placement, so the fields are
  // one unit group. The first Placement that is not Auto wins, and the first count field gives the other Axis
  // options. A count axis includes zero, as a bar axis.
  const placement = model.counts
    .map((field) => getFieldConfigFromField(field).custom?.axisPlacement)
    .find((value) => value != null && value !== AxisPlacement.Auto);
  const countAxisFields = model.counts.map((field) => getCountAxisField(field, model.counts[0].config.unit, placement));
  const axes = buildCartesianYAxes({
    fields: countAxisFields,
    // A count is a whole number, so the count axis has no ticks between two whole numbers.
    // https://echarts.apache.org/en/option.html#yAxis.minInterval
    baseYAxis: { type: 'value', ...(percent ? {} : { minInterval: 1 }) },
    axisStyle,
    theme,
    fallbackFormatter: countDisplay,
    zlevel: options.zLevel?.axis,
    barFields: new Set(countAxisFields),
    percentFields: percent ? new Set(countAxisFields) : undefined,
    colorOf: () => colors[0],
  });
  // Core pads the count axis above the highest bar: `uPlot.rangeNum` of the bar tops, with a soft min of 0
  // (core `prepConfig`). `topRange` has only the shown fields and the buckets in the x range, as the uPlot scale
  // of core. A 100% axis has no pad.
  // ECharts puts a label on an axis end that is not on a tick, so the pad needs the tick values of core. They
  // need the plot height. Before the height is known, the axis ends at the highest bar.
  const countCustom: GraphFieldConfig = getFieldConfigFromField(countAxisFields[0]).custom ?? {};
  // With no bar (each count is 0), core `rangeNum` gives 0 to 100. The axis then stays as ECharts fits it.
  const countAxis =
    percent || !(topRange[1] > 0)
      ? undefined
      : getCoreYAxisTicks(
          {
            dataMin: topRange[0],
            dataMax: topRange[1],
            softMin: 0,
            softMax: countCustom.axisSoftMax ?? undefined,
          },
          (input.plotHeight ?? 0) - X_AXIS_SPACE
        );
  // Whole counts get no tick between two whole numbers. A frame that has buckets can have counts that are not
  // whole (rates). They get the ticks of core, with the decimals of the tick step.
  const whole = rows.every((bars, i) => hidden.has(model.names[i]) || bars.every((bar) => Number.isInteger(bar[TOP])));
  const countTicks = whole ? countAxis?.ticks?.filter(Number.isInteger) : countAxis?.ticks;
  const tickDecimals = whole ? undefined : countAxis?.decimals;
  // The axis is also the style argument, so its label, tick and grid line options stay.
  // https://echarts.apache.org/en/option.html#yAxis.axisTick.customValues
  const yAxis =
    countAxis && countTicks
      ? mergeAxisStyle<YAXisOption>(axes.yAxis[0], axes.yAxis[0], {
          max: countAxis.max,
          axisTick: { customValues: countTicks },
          axisLabel: {
            customValues: countTicks,
            // ECharts keeps space for the label of the axis end, which it does not draw. An empty label has no width.
            formatter: (value: number) =>
              countTicks.includes(value) ? formattedValueToString(countDisplay(value, tickDecimals)) : '',
          },
        })
      : axes.yAxis[0];
  const spacing = getAxisGridSpacing(axes);
  const hasAxisName = (axes.leftNameCount ?? 0) + (axes.rightNameCount ?? 0) > 0;

  const series: CustomSeriesOption[] = model.counts.flatMap((field, i) =>
    hidden.has(model.names[i])
      ? []
      : [
          {
            name: model.names[i],
            type: 'custom',
            coordinateSystem: 'cartesian2d',
            zlevel: options.zLevel?.series,
            renderItem: makeHistogramRenderItem(
              colors[i],
              styles[i],
              theme,
              hoverOrder[i],
              getHistogramScheme(field, theme),
              topRange
            ),
            // The x extent spans both bounds, and the y extent spans the base and the top of each bar.
            // https://echarts.apache.org/en/option.html#series-custom.encode
            encode: { x: [X_MIN, X_MAX], y: [BASE, TOP], tooltip: [COUNT] },
            data: axisRows[i],
            itemStyle: { color: colors[i] },
            tooltip: seriesTooltip(buildHistogramTooltip(input, colors, hidden, i), input.tooltipSink),
          },
        ]
  );
  const { interval, customValues } = getXTickInterval(bounds, input.plotWidth, scale, range);

  return {
    ...cartesianCategoryDefaultOptions,
    legend: resolveEChartsLegend(isGrafanaLegend, options.legend, theme),
    // The last x label is on the right edge of the plot. `containLabel` does not keep space for its right half.
    // A rotated label is longer than that space, so the grid then holds each label in full (`outerBounds`).
    grid: {
      ...getCartesianGrid(isGrafanaLegend ? undefined : options.legend, {
        left: spacing.left,
        right: spacing.right + (options.xTickRotate ? ROTATED_RIGHT_PADDING : X_LABEL_OVERHANG),
      }),
      // `containLabel` keeps no space for an axis name. With a name, the grid holds the labels and the name, as
      // `getTimeCartesianGrid`. https://echarts.apache.org/en/option.html#grid.outerBoundsContain
      ...((hasAxisName || options.xTickRotate) && OUTER_BOUNDS_GRID),
    },
    xAxis: mergeAxisStyle<XAXisOption>(
      {
        // https://echarts.apache.org/en/option.html#xAxis.logBase
        ...(scale.type === 'log' ? { type: 'log' as const, logBase: 2 } : { type: 'value' as const }),
        ...range,
        ...(interval != null && { interval }),
      },
      axisStyle,
      {
        zlevel: options.zLevel?.axis,
        // The grid lines follow the `axisTick` values.
        ...(customValues && { axisTick: { customValues } }),
        // Hide a label that overlaps another, as core drops labels by their measured width (`values`).
        // https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/Histogram.tsx
        axisLabel: {
          ...getXTickSpacing({ plotWidth: undefined, labelWidth: undefined }).axisLabel,
          ...getXTickRotate(options.xTickRotate),
          ...(customValues && { customValues }),
          formatter: getXLabelFormatter(model, bounds, theme, scale),
        },
      }
    ),
    yAxis,
    series,
  };
}

/**
 * The field that `buildCartesianYAxes` reads for the count axis. The field min and max are the x range of a
 * histogram, so they do not go to the count axis. A log axis cannot draw a bar from 0, and a count is never
 * negative, so Scale, Centered zero and Soft min are removed (the editor hides them, see
 * `hideUnreadFieldConfigInHistogram`). `unit` is the unit of the first count field and `axisPlacement` is the
 * Placement of the count axis, so all fields are on one axis (a Right field else has its own axis).
 */
function getCountAxisField(field: Field, unit: string | undefined, axisPlacement: AxisPlacement | undefined): Field {
  const { min: _min, max: _max, ...config } = getFieldConfigFromField(field);
  const custom = {
    ...config.custom,
    axisPlacement,
    scaleDistribution: undefined,
    axisCenteredZero: false,
    axisSoftMin: undefined,
  };
  return { ...field, config: { ...config, unit, custom } };
}

/**
 * True when each shown field stacks with 100%. Then the count axis is 0 to 100%. Else it shows the counts.
 */
function isPercentOnly(model: HistogramModel, styles: HistogramFieldStyle[], hidden: Set<string>): boolean {
  const shown = styles.filter((_, i) => !hidden.has(model.names[i]));
  return shown.length > 0 && shown.every((style) => style.stacking === StackingMode.Percent);
}

/**
 * The bar rows of each count field, as core `preparePlotData2` with the stacking groups. A stacked bar starts on
 * the top of the bars of the same bucket before it in its group. 100% stacking divides by the total of the
 * bucket in the group. A field in no group starts at 0. A bucket out of the x range gets a row with no bar, so
 * its count does not change the count axis, as the uPlot scale of core.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/utils.ts
 */
function getBarRows(
  model: HistogramModel,
  bounds: BucketBounds,
  groups: HistogramStackingGroup[],
  range: { min?: number; max?: number }
): number[][][] {
  const buckets = model.xMin.values.length;
  const countOf = (i: number, j: number) => Number(model.counts[i].values[j]) || 0;
  const groupOf = (i: number) => groups.find((group) => group.fields.includes(i));
  const totals = groups.map((group) =>
    Array.from({ length: buckets }, (_, j) => group.fields.reduce((sum, i) => sum + countOf(i, j), 0))
  );
  const bases = groups.map(() => new Array<number>(buckets).fill(0));
  return model.counts.map((_, i) => {
    const group = groupOf(i);
    const g = group ? groups.indexOf(group) : -1;
    return Array.from({ length: buckets }, (_, j) => {
      const count = countOf(i, j);
      const height = group?.mode === StackingMode.Percent ? (totals[g][j] > 0 ? count / totals[g][j] : 0) : count;
      const base = group ? bases[g][j] : 0;
      if (group) {
        bases[g][j] += height;
      }
      const [xMin, xMax] = [bounds.mins[j], bounds.maxs[j]];
      if (!isBucketInRange(bounds, range, j)) {
        return [xMin, xMax, 0, 0, 0];
      }
      return [xMin, xMax, base, base + height, count];
    });
  });
}

/** True when a part of bucket `j` is in the x range. */
function isBucketInRange(bounds: BucketBounds, range: { min?: number; max?: number }, j: number): boolean {
  return bounds.maxs[j] > (range.min ?? -Infinity) && bounds.mins[j] < (range.max ?? Infinity);
}

/**
 * The hover order of each bar, as core: the cursor focus of uPlot selects the bar with the lowest top at or above
 * the cursor (`focus: { prox: 1e6, bias: 1 }` in core `prepConfig`). On a tie, the first series wins. Thus the
 * bar with the lowest top gets the highest order, and the first series gets the higher order on a tie. The bars of one
 * stacking group do not overlap. The bars of two groups overlap as the bars of two unstacked series.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/Histogram.tsx
 */
function getHoverOrder(model: HistogramModel, rows: number[][][], hidden: Set<string>): number[][] {
  const shown = model.counts.map((_, i) => i).filter((i) => !hidden.has(model.names[i]));
  const order = model.counts.map(() => new Array<number>(model.xMin.values.length).fill(0));
  for (let j = 0; j < model.xMin.values.length; j++) {
    const sorted = [...shown].sort((a, b) => rows[b][j][TOP] - rows[a][j][TOP] || b - a);
    sorted.forEach((i, rank) => (order[i][j] = rank + 1));
  }
  return order;
}

/**
 * Draw one bar from `xMin` to `xMax` and from its base to its top, clipped to the grid. As core, a bucket with
 * a count of 0 draws no bar. The fill and the border come from the field style (`getHistogramFill`).
 * An invisible copy of the bar on top of all bars is the hover area. Its `z2` is the hover order of the bar, so
 * the tooltip shows the bar that core shows. ZRender does not draw an invisible element, but it hit-tests it.
 * https://echarts.apache.org/en/option.html#series-custom.renderItem
 * https://echarts.apache.org/en/option.html#series-custom.renderItem.return_rect.invisible
 */
function makeHistogramRenderItem(
  color: string,
  style: HistogramFieldStyle,
  theme: GrafanaTheme2,
  hoverOrder: number[],
  scheme: SchemeGradient | undefined,
  topRange: [number, number]
): CustomSeriesRenderItem {
  const { lineWidth } = style;
  // The last scheme gradient: all bars of a draw have the same gradient, so one draw builds it one time.
  let last: { key: string; value: ReturnType<typeof getHistogramSchemeFill> } | undefined;
  return (params, api) => {
    if (!Number(api.value(COUNT)) || !isRect(params.coordSys)) {
      return;
    }
    const plot = params.coordSys;
    const colorStyle = () => {
      if (!scheme) {
        return getHistogramFill(color, style, theme, plot);
      }
      // The count axis is linear, so the px of the counts 0 and 1 give the px of each count, and the axis range.
      const zero = api.coord([api.value(X_MIN), 0])[1];
      const step = api.coord([api.value(X_MIN), 1])[1] - zero;
      const key = `${zero}|${step}|${plot.y}|${plot.height}`;
      if (last?.key !== key) {
        const axisRange: [number, number] = [(plot.y + plot.height - zero) / step, (plot.y - zero) / step];
        const toPx = (count: number) => zero + count * step;
        last = { key, value: getHistogramSchemeFill(scheme, style.fillOpacity, axisRange, topRange, toPx) };
      }
      return last.value;
    };
    const start = api.coord([api.value(X_MIN), api.value(TOP)]);
    const end = api.coord([api.value(X_MAX), api.value(BASE)]);
    const shape = clipRectByRect(
      {
        x: Math.min(start[0], end[0]),
        y: Math.min(start[1], end[1]),
        // 1 px or more, so a bucket that is thinner than 1 px shows (the zero bucket of a native histogram).
        width: Math.max(Math.abs(end[0] - start[0]), 1),
        height: Math.abs(end[1] - start[1]),
      },
      params.coordSys
    );
    if (!shape) {
      return;
    }
    return {
      type: 'group',
      children: [
        { type: 'rect', shape, style: { ...colorStyle(), lineWidth } },
        { type: 'rect', shape, style: { fill: color }, invisible: true, z2: hoverOrder[params.dataIndex] },
      ],
    };
  };
}

/**
 * The fill and the border of the bars of a field, as core `UPlotSeriesBuilder` (`getFill`, `getLineColor`):
 * - None (and Scheme of a color scheme with no colors): the color at the fill opacity, and a solid border.
 * - Opacity: a gradient from the color at the fill opacity to transparent, and a solid border.
 * - Hue: a gradient of hues at the fill opacity. The border is the same gradient, solid.
 * Core draws one gradient over the plot, from its top to its bottom, so each bar shows a part of it.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/config/UPlotSeriesBuilder.ts
 */
export function getHistogramFill(
  color: string,
  { fillOpacity, gradientMode }: HistogramFieldStyle,
  theme: GrafanaTheme2,
  plot: { y: number; height: number }
): { fill: string | LinearGradientObject; stroke: string | LinearGradientObject } {
  const opacity = Math.min(Math.max(fillOpacity, 0), 100) / 100;
  switch (gradientMode) {
    case GraphGradientMode.Opacity:
      return { fill: plotGradient(getOpacityGradientStops(color, opacity), plot), stroke: color };
    case GraphGradientMode.Hue:
      return {
        fill: plotGradient(getHueGradientStops(color, opacity, theme.isDark), plot),
        stroke: plotGradient(getHueGradientStops(color, 1, theme.isDark), plot),
      };
    default:
      return { fill: getBarFillColor(color, fillOpacity), stroke: color };
  }
}

/**
 * The range of the bar tops of the shown fields, as core `getDataRange`: the range of a scheme with no min or max.
 * `shown` tells if the field at an index of `rows` is shown. `inRange` tells if a bucket is in the x range: a
 * bucket out of the range has a row with a top of 0 and no bar, so it is not in the range of the tops. An empty
 * bucket in the x range is in it.
 */
export function getHistogramTopRange(
  rows: number[][][],
  shown: (index: number) => boolean,
  inRange: (bucket: number) => boolean
): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  // A loop, not `Math.min(...tops)`: a spread of many buckets can exceed the call stack.
  rows.forEach((fieldRows, i) => {
    if (shown(i)) {
      fieldRows.forEach((row, j) => {
        if (inRange(j)) {
          min = Math.min(min, row[TOP]);
          max = Math.max(max, row[TOP]);
        }
      });
    }
  });
  return [min, max];
}

/**
 * The scheme gradient of a count field (`getSchemeGradient`). The count axis is always linear, as core Histogram,
 * so a Scale that the field has from another series type does not apply: a Symlog scale gives no scheme there.
 */
export function getHistogramScheme(field: Field, theme: GrafanaTheme2): SchemeGradient | undefined {
  const config = getFieldConfigFromField(field);
  return getSchemeGradient(
    { ...field, config: { ...config, custom: { ...config.custom, scaleDistribution: undefined } } },
    theme
  );
}

/**
 * The fill and the border of the bars of a field with the gradient mode Scheme, as core `getScaleGradientFn`: the
 * colors of the color scheme at counts of the count axis, in px of the canvas (`global: true`). The fill has the
 * fill opacity, and the border is solid. `axisRange` is the range of the count axis, `topRange` is the range of
 * the bar tops, and `toPx` gives the px of a count.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/config/gradientFills.ts
 */
export function getHistogramSchemeFill(
  scheme: SchemeGradient,
  fillOpacity: number,
  axisRange: [number, number],
  topRange: [number, number],
  toPx: (count: number) => number
): { fill: LinearGradientObject; stroke: LinearGradientObject } {
  // Bars of one height, or no bars: the range of the axis, as the line series (`registerLinePlotGradients`).
  const dataRange = topRange[1] > topRange[0] ? topRange : axisRange;
  const { from, to, colorStops } = getScaleGradientStops(scheme, axisRange, () => dataRange, toPx);
  const stroke: LinearGradientObject = { type: 'linear', x: 0, y: from, x2: 0, y2: to, colorStops, global: true };
  const fill = colorStops.map((stop) => ({ ...stop, color: getBarFillColor(stop.color, fillOpacity) }));
  return { fill: { ...stroke, colorStops: fill }, stroke };
}

/**
 * A vertical gradient from the top to the bottom of the plot, in px of the canvas (`global: true`).
 * https://echarts.apache.org/en/option.html#color
 */
function plotGradient(colorStops: GradientStop[], plot: { y: number; height: number }): LinearGradientObject {
  return { type: 'linear', x: 0, y: plot.y, x2: 0, y2: plot.y + plot.height, colorStops, global: true };
}

/** The x positions of the buckets. On an ordinal axis, the positions are the bucket indexes. */
interface BucketBounds {
  mins: number[];
  maxs: number[];
  ordinal: boolean;
}

/**
 * The x position of each bucket. On an ordinal axis, bucket `i` is from `i` to `i + 1`, as the core bars with
 * `align: 1` and `size: [1, Infinity]`.
 */
function getBucketBounds(model: HistogramModel): BucketBounds {
  if (isOrdinalHistogram(model)) {
    const mins = model.xMin.values.map((_: unknown, i: number) => i);
    return { mins, maxs: mins.map((i: number) => i + 1), ordinal: true };
  }
  return { mins: toNumbers(model.xMin), maxs: toNumbers(model.xMax), ordinal: false };
}

/** The x scale of the numeric buckets. ECharts has no symlog axis, so a symlog axis is a value axis with a transform. */
type HistogramXScale =
  | { type: 'linear' }
  | { type: 'log'; range: { min: number; max: number } }
  | { type: 'symlog'; range: { min: number; max: number }; threshold: number; factor: number };

/** The x range of all finite bucket bounds. */
function getBucketXRange({ mins, maxs }: BucketBounds): { min: number; max: number } | undefined {
  const values = [...mins, ...maxs].filter(Number.isFinite);
  if (!values.length) {
    return undefined;
  }
  // A loop, not `Math.min(...values)`: a spread of many buckets can exceed the call stack.
  return {
    min: values.reduce((a, b) => Math.min(a, b)),
    max: values.reduce((a, b) => Math.max(a, b)),
  };
}

/** The x scale of the buckets: log, symlog or linear. */
function getXAxisScale(bounds: BucketBounds): HistogramXScale {
  const logRange = getLogXRange(bounds);
  if (logRange) {
    return { type: 'log', range: logRange };
  }
  const symlog = getSymlogScale(bounds);
  return symlog ? { type: 'symlog', ...symlog } : { type: 'linear' };
}

/**
 * The x range. A log or symlog scale gives the range. Else, with no field min and max, it spans the lower bound of
 * the first bucket to the upper bound of the last bucket, as core. The field min and max of the first count field
 * set the range for buckets of one size, as core `prepConfig`: the min rounds up and the max rounds down to a
 * multiple of the bucket size. A max that is the lower bound of the last bucket gives the upper bound of that
 * bucket.
 * On an ordinal axis, core ends the axis at the last position (`incrRoundDn(wantedMax, 1)`), and it does not read
 * the field min and max. The last bucket of heatmap-rows is an empty bucket for `+Inf`, so the axis ends at its
 * lower bound.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/Histogram.tsx
 */
function getXAxisRange(
  model: HistogramModel,
  bounds: BucketBounds,
  scale: HistogramXScale
): { min?: number; max?: number } {
  if (bounds.ordinal) {
    return bounds.mins.length ? { min: 0, max: Math.max(1, bounds.mins.length - 1) } : {};
  }
  if (scale.type !== 'linear') {
    return scale.range;
  }
  const bucketRange = getBucketXRange(bounds);
  if (!bucketRange) {
    return {};
  }
  const { min, max } = bucketRange;
  const size = getUniformBucketSize(bounds);
  const { min: fieldMin, max: fieldMax } = model.counts[0]?.config ?? {};
  if (size == null) {
    return { min, max };
  }
  // Core adds one bucket when the max is the lower bound of the last bucket, so that bucket is drawn.
  const lastMin = bounds.mins[bounds.mins.length - 1];
  const toMax = (value: number) => (value === lastMin ? max : round(Math.floor(value / size) * size));
  return {
    min: Number.isFinite(fieldMin) ? round(Math.ceil(fieldMin! / size) * size) : min,
    max: Number.isFinite(fieldMax) ? toMax(fieldMax!) : max,
  };
}

/**
 * The x range of a log axis with base 2, or `undefined` for another scale. As core `prepConfig`, the axis is a log
 * axis when the first two buckets have different sizes (`useLogScale`), as the exponential buckets of a Prometheus
 * native histogram. The range is `uPlot.rangeLog(min, max * bucketFactor, 2, true)` of the lower bounds: the min
 * rounds down and the max rounds up to a power of 2. Core does not read the field min and max on a log axis.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/Histogram.tsx
 */
function getLogXRange({ mins, maxs, ordinal }: BucketBounds): { min: number; max: number } | undefined {
  if (ordinal || mins.length < 2) {
    return undefined;
  }
  const size = round(maxs[0] - mins[0]);
  const size1 = round(maxs[1] - mins[1]);
  const min = mins.reduce((a, b) => Math.min(a, b));
  const max = mins.reduce((a, b) => Math.max(a, b)) * (size1 / size);
  // A lower bound of 0 or less has no log. `getSymlogScale` handles these buckets when they are exponential.
  if (size === size1 || !(size > 0 && size1 > 0 && min > 0 && Number.isFinite(max))) {
    return undefined;
  }
  return { min: 2 ** Math.floor(Math.log2(min)), max: 2 ** Math.ceil(Math.log2(max)) };
}

/**
 * The log-linear symlog scale of exponential buckets with a zero or negative bound, or `undefined`.
 * Exponential buckets have different sizes and the same factor, `max / min` for a positive bucket or `min / max` for
 * a negative bucket, as the buckets of a Prometheus native histogram. Uniform buckets stay linear, even when their
 * ratios are close to 1. The threshold is the smallest nonzero bound of those buckets. On the axis, the threshold
 * maps to 1, each factor step maps to one unit, and a bound below the threshold maps to 0. Thus each exponential
 * bucket has the same width, and the positive buckets start at 1.
 * ECharts has no symlog axis, so the option uses a value axis and these bounds.
 */
function getSymlogScale({
  mins,
  maxs,
  ordinal,
}: BucketBounds): { range: { min: number; max: number }; threshold: number; factor: number } | undefined {
  if (ordinal || getUniformBucketSize({ mins, maxs, ordinal }) != null) {
    return undefined;
  }
  const factors: number[] = [];
  let threshold = Infinity;
  for (let i = 0; i < mins.length; i++) {
    const min = mins[i];
    const max = maxs[i];
    if (!(Number.isFinite(min) && Number.isFinite(max)) || max <= min) {
      continue;
    }
    if (min > 0) {
      factors.push(max / min);
      threshold = Math.min(threshold, min);
    } else if (max < 0) {
      factors.push(min / max);
      threshold = Math.min(threshold, -max);
    }
  }
  // One bucket gives no factor. A factor of 1 is a linear axis.
  if (factors.length < 2 || !(threshold > 0) || !Number.isFinite(threshold)) {
    return undefined;
  }
  const factor = factors[0];
  if (
    !(factor > 1 + SYMLOG_FACTOR_TOLERANCE) ||
    !factors.every((value) => Math.abs(value - factor) <= factor * SYMLOG_FACTOR_TOLERANCE)
  ) {
    return undefined;
  }
  const bucketRange = getBucketXRange({ mins, maxs, ordinal });
  if (!bucketRange) {
    return undefined;
  }
  const min = toSymlog(bucketRange.min, threshold, factor);
  const max = toSymlog(bucketRange.max, threshold, factor);
  // A tick sits on each bucket factor. The min rounds down to a whole step, including the linear part below the
  // threshold, and the max stays on its bound, so ECharts shows the last bound as the last label.
  const axisMin = Math.floor(round(min));
  if (!(Number.isFinite(axisMin) && Number.isFinite(max)) || max <= axisMin) {
    return undefined;
  }
  return { range: { min: axisMin, max }, threshold, factor };
}

/** The symlog position of a bound. A bound below the threshold is in the linear part, relative to the threshold. */
function toSymlog(value: number, threshold: number, factor: number): number {
  const magnitude = Math.abs(value);
  if (magnitude < threshold) {
    return value / threshold;
  }
  return (value < 0 ? -1 : 1) * (1 + Math.log(magnitude / threshold) / Math.log(factor));
}

/** The bound of a symlog position. */
function fromSymlog(value: number, threshold: number, factor: number): number {
  const magnitude = Math.abs(value);
  if (magnitude < 1) {
    return value * threshold;
  }
  return (value < 0 ? -1 : 1) * threshold * factor ** (magnitude - 1);
}

/** The bars with the symlog positions of their x bounds. The other dimensions do not change. */
function getSymlogRows(rows: number[][][], { threshold, factor }: { threshold: number; factor: number }): number[][][] {
  return rows.map((series) =>
    series.map(([min, max, base, top, count]) => [
      toSymlog(min, threshold, factor),
      toSymlog(max, threshold, factor),
      base,
      top,
      count,
    ])
  );
}

/** The size of the buckets of a number axis when all buckets have one size that is more than 0. */
function getUniformBucketSize(bounds: BucketBounds): number | undefined {
  if (bounds.ordinal) {
    return undefined;
  }
  const sizes = new Set(bounds.mins.map((min, i) => round(bounds.maxs[i] - min)));
  const [size] = [...sizes];
  return sizes.size === 1 && size > 0 ? size : undefined;
}

/**
 * The x tick labels. A number bound uses the display of the field. A symlog position uses the inverse transform.
 * On an ordinal axis, the tick at position `i` is the name of the lower bound of bucket `i`, with no format, as core
 * (`values: (u, splits) => splits`).
 */
function getXLabelFormatter(model: HistogramModel, bounds: BucketBounds, theme: GrafanaTheme2, scale: HistogramXScale) {
  if (bounds.ordinal) {
    return (value: number) => String(model.xMin.values[value] ?? '');
  }
  const display = getDisplay(model.xMin, theme);
  if (scale.type === 'symlog') {
    return (value: number) => {
      const bound = fromSymlog(value, scale.threshold, scale.factor);
      // The inverse transform has float error at the power bounds. Twelve significant digits round it away.
      return formattedValueToString(display(Number(bound.toPrecision(12))));
    };
  }
  return (value: number) => formattedValueToString(display(value));
}

/**
 * Put the x ticks on the bucket bounds, as core `xSplits`: one tick every `skip` buckets, so the labels are
 * at least `X_TICK_MIN_SPACE` px apart, and there are no more than `MAX_X_TICKS` ticks. Only buckets of one size,
 * a log axis and a symlog axis get this. Else ECharts selects the ticks. Buckets of one size with a bucket offset
 * get the ticks as `customValues`, on multiples of the bucket size.
 * https://echarts.apache.org/en/option.html#xAxis.interval
 */
function getXTickInterval(
  bounds: BucketBounds,
  plotWidth: number | undefined,
  scale: HistogramXScale,
  range: { min?: number; max?: number }
): { interval?: number; customValues?: number[] } {
  // Core has a tick for each position of an ordinal axis (`incrs: [1]`).
  if (bounds.ordinal) {
    return { interval: 1 };
  }
  // A log axis has a tick on each power of the bucket factor, and a symlog axis on each factor step. ECharts reads
  // the interval of a log axis as an exponent. One tick every `skip` steps keeps the space and the tick limit.
  if (scale.type === 'log' || scale.type === 'symlog') {
    const { min, max } = scale.range;
    if (!(max > min)) {
      return {};
    }
    const powers = scale.type === 'log' ? Math.log2(max / min) : max - min;
    if (!(powers > 0) || !Number.isFinite(powers)) {
      return {};
    }
    const powerPx = plotWidth ? plotWidth / powers : X_TICK_MIN_SPACE;
    return { interval: Math.max(1, Math.ceil(X_TICK_MIN_SPACE / powerPx), Math.ceil(powers / MAX_X_TICKS)) };
  }
  const size = getUniformBucketSize(bounds);
  const { min, max } = range;
  if (size == null || min == null || max == null || max <= min) {
    return {};
  }
  const bucketPx = plotWidth ? (plotWidth * size) / (max - min) : X_TICK_MIN_SPACE;
  const skip = Math.max(1, Math.ceil(X_TICK_MIN_SPACE / bucketPx), Math.ceil((max - min) / size / MAX_X_TICKS));
  const step = size * skip;
  // Core starts the ticks at the multiple of the bucket size at or below the min (`firstSplit`).
  // The tolerance is a part of the bucket size, because a large bound has a float error that is larger than 1e-9.
  const tolerance = size * X_TICK_TOLERANCE;
  const first = Math.floor(min / size + X_TICK_TOLERANCE) * size;
  if (Math.abs(first - min) <= tolerance) {
    return { interval: step };
  }
  // With a bucket offset the min is not such a multiple. ECharts starts an interval at the axis min, so the
  // ticks are custom values. https://echarts.apache.org/en/option.html#xAxis.axisTick.customValues
  const customValues: number[] = [];
  for (let i = 0, tick = first; tick <= max + tolerance; i++, tick = first + i * step) {
    if (tick >= min - tolerance) {
      // Fifteen significant digits round away the float error of the product.
      customValues.push(Number(tick.toPrecision(15)));
    }
  }
  return { customValues };
}

/** The values of a field as numbers. */
function toNumbers(field: Field): number[] {
  return field.values.map((value: unknown) => Number(value));
}

/** Round away the float error of a subtraction, as core `roundDecimals(…, 9)`, and normalize -0 to 0. */
function round(value: number): number {
  const rounded = Math.round(value * 1e9) / 1e9;
  return rounded === 0 ? 0 : rounded;
}

/** The display processor of a field. Frames from a data source can have no `display` yet. */
function getDisplay(field: Field | undefined, theme: GrafanaTheme2): DisplayProcessor {
  return field?.display ?? getDisplayProcessor({ field: field ?? {}, theme });
}

/**
 * The tooltip of a bar, as core `HistogramTooltip`: the header is the bucket range, and the rows are the counts.
 * "All" lists the count of each shown series in the bucket. "Single" lists the hovered series.
 * Core changes a count of 0 to null before it draws (`preparePlotData` in `Histogram.tsx`). Thus the tooltip
 * shows the "No value" text of the field for a count of 0, and not a value mapping of 0. A field with no
 * "No value" text gets no row, as core `getFieldDisplayItems`.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/HistogramTooltip.tsx
 * https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/VizTooltip/utils.ts
 */
function buildHistogramTooltip(
  { model, theme, options }: HistogramOptionInput,
  colors: string[],
  hidden: Set<string>,
  seriesField: number
): (params: TopLevelFormatterParams) => TooltipModel {
  const formatMin = getDisplay(model.xMin.config.unit != null ? model.xMin : model.xMax, theme);
  const formatMax = getDisplay(model.xMax.config.unit != null ? model.xMax : model.xMin, theme);
  const multi = options.tooltip?.mode === TooltipDisplayMode.Multi;
  return (params) => {
    const item = Array.isArray(params) ? params[0] : params;
    const rowIndex = item?.dataIndex ?? 0;
    const value = (field: Field): unknown => field.values[rowIndex];
    const count = (i: number): unknown => (value(model.counts[i]) === 0 ? null : value(model.counts[i]));
    const row = (i: number): TooltipRow => {
      const field = model.counts[i];
      const raw = count(i);
      return {
        color: colors[i],
        label: model.names[i],
        value: formattedValueToString(getDisplay(field, theme)(raw)),
        emphasis: multi && i === seriesField,
        rawValue: typeof raw === 'number' ? raw : null,
        source: { field, rowIndex },
      };
    };
    const xMin = value(model.xMin);
    const indexes = (multi ? model.counts.map((_, i) => i) : [seriesField]).filter(
      (i) => !hidden.has(model.names[i]) && (count(i) != null || model.counts[i].config.noValue != null)
    );
    return {
      header: {
        label: 'Bucket',
        value: `${formattedValueToString(formatMin(xMin))} - ${formattedValueToString(formatMax(value(model.xMax)))}`,
        // The x of a bucket is its lower bound.
        ...(typeof xMin === 'number' &&
          Number.isFinite(xMin) && { coordinate: { type: 'number' as const, value: xMin } }),
      },
      rows: indexes.map(row),
      source: multi ? undefined : { field: model.counts[seriesField], rowIndex },
    };
  };
}
