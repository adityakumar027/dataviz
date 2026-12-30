import { type Field, getFieldDisplayName } from '@grafana/data';
import { BarAlignment, StackingMode } from '@grafana/schema';
import { type CartesianSingleValueSeriesType, type HeatmapSeriesType, type SeriesType } from 'editor/types';
import { isNumberXScatter } from 'lib/echarts/charts/narrowing';
import {
  type CartesianContextWithOverlay,
  type ChartContext,
  type EChartSingleValueCartesianSeries,
} from 'lib/echarts/charts/types';
import {
  getFieldStackId,
  resolveFieldBarAlignment,
  resolveFieldSeriesType,
  resolveFieldGradientMode,
  resolveFieldLineInterpolation,
  resolveFieldLineDash,
  resolveFieldSpanNulls,
  resolveFieldStack,
  resolveFieldStyleOptions,
  resolveFieldXYStyle,
} from 'lib/echarts/converters/fieldOverrides';
import {
  findColorByField,
  constantValues,
  isConstant,
  resolveDrawnPositions,
  resolveSeriesValues,
} from 'lib/echarts/converters/cartesianValues';
import { forEachTimeSeriesField, framesHaveTimeField, type TimeSeriesFieldRef } from 'lib/echarts/converters/frames';
import { isSpanNullsThreshold, spannedRows } from 'lib/echarts/converters/spanNulls';
import { type DrawnSeries, stackedLineSeries } from 'lib/echarts/converters/stackedLines';
import { type CartesianLayout } from 'lib/echarts/converters/types';
import { resolvePanelStacking } from 'lib/echarts/options/bars';
import { buildCartesianSeries } from 'lib/echarts/options/cartesian';
import { getSeriesDensity, getSeriesPerfOptions } from 'lib/echarts/performance/resolvers';
import { getCartesianSeriesColor, getValueFormatter } from 'lib/echarts/style';
import { type SeriesPoints } from 'lib/echarts/tooltip/proximity';
import { type SyncedSeries } from 'lib/echarts/tooltip/synced';
import { getSchemeGradient } from 'lib/grafana/fields/gradientColors';
import { isTimeField } from 'lib/grafana/narrowing';
import { type TimeSpan } from 'lib/grafana/time/outsideRange';

/**
 * Convert Grafana time series DataFrames into ECharts series data.
 *
 * Data is emitted as inline `[time, value]` tuples.
 *
 * Series carry the type-aware performance props from `getSeriesPerfOptions`
 * (symbols off / LTTB for dense lines; `large` for dense scatter/bar), computed
 * once from the whole frame set so a dense chart switches every series onto the
 * fast path consistently.
 */
export function timeSeriesToEChartsOption(
  ctx: CartesianContextWithOverlay,
  layout: CartesianLayout = { horizontal: false }
): EChartSingleValueCartesianSeries[] | null {
  const { frames, theme, options, timeRange } = ctx;

  // Density (total points + densest series) drives the fast-path props; computed
  // once over the whole frame set so every series resolves against the same
  // numbers and a chart never renders half on the fast path.
  const density = getSeriesDensity(frames);

  const { refs, sources } = getTimeSeriesSources(ctx);
  if (refs.length === 0) {
    return null;
  }
  const cartesian = sources.filter((_, i) => refs[i].type !== 'heatmap');
  const hasTimeField = framesHaveTimeField(frames);
  const barXs = cartesian.filter((source) => source.isBar).map((source) => source.xs);
  const axisXs = cartesian.map((source) => source.xs);
  const bandCount = getBarBandCount(barXs, axisXs, timeRange.to.valueOf() - timeRange.from.valueOf(), hasTimeField);
  const resolved = resolveSeriesValues(
    cartesian,
    { horizontal: false, bandCount, plotLength: layout.plotLength, overlapBars: true },
    options,
    theme
  );

  let cartesianIndex = 0;
  return refs.map(({ frame, field, timeField, type }, i) => {
    const { color } = sources[i];
    const name = ctx.seriesNames?.get(field) ?? getFieldDisplayName(field, frame, frames);
    const zlevel = options.zLevel?.series;

    // A heatmap-overlay field is not a cartesian series type (`series.type` is
    // omitted), so it keeps the minimal color-only style rather than the Advanced
    // cartesian options — and gets no fast-path props, which are all cartesian.
    // It still captures hover events so the tooltip can read it.
    if (type === 'heatmap') {
      return {
        name,
        type: undefined,
        data: timeField.values.map((time, row) => [time, field.values[row] ?? null]),
        itemStyle: { color },
        lineStyle: { color },
        zlevel,
        triggerEvent: true,
      };
    }

    // Type-aware fast-path props (symbols/sampling for line; large for
    // scatter/bar). `values` lets the symbol decision spare a series that draws
    // no line, which would otherwise render as nothing at all. `hover` arms the
    // tooltip seam — `triggerEvent` plus, on symbol types, the scaled emphasis
    // marker the `highlight` dispatch drives.
    const connectNulls = type === 'line' && resolveFieldSpanNulls(field) === true;
    const drawnValues = sources[i].drawnValues ?? sources[i].values;
    // The field style (line width, fill opacity, point size and show points) wins over the panel option.
    const seriesOptions = resolveFieldStyleOptions(field, options);
    const xyStyle = isNumberXScatter(type, hasTimeField) ? resolveFieldXYStyle(field) : undefined;
    const perf = getSeriesPerfOptions({
      type,
      density,
      options: seriesOptions,
      // A connected line draws a segment between each two values, so the symbol check skips the nulls.
      values: connectNulls ? drawnValues.filter((value) => value != null) : drawnValues,
    });
    return buildCartesianSeries(
      {
        name,
        color,
        zlevel,
        formatValue: sources[i].formatValue,
        ...resolved[cartesianIndex++],
        perf,
        hover: true,
        ...(sources[i].stackId ? { stack: sources[i].stackId } : {}),
        ...(connectNulls ? { connectNulls } : {}),
        lineInterpolation: resolveFieldLineInterpolation(field),
        ...(type === 'line' || xyStyle ? resolveFieldLineDash(field) : undefined),
        xyStyle,
        gradientMode: resolveFieldGradientMode(field),
        schemeGradient: getSchemeGradient(field, theme),
      },
      type,
      seriesOptions,
      theme
    );
  });
}

/** The bar series of one hidden x axis of "Bar alignment": one series, or the series of one bar stack. */
export interface BarAlignmentAxis {
  seriesIndexes: number[];
  alignment: BarAlignment;
}

/**
 * Core "Bar alignment" and "Bar width factor": the hidden x axes for the bar series that are not at the center of
 * their time, or that have their own bar width. ECharts
 * draws a bar at the center of its x value and has no option to move it. Thus each series of Before or After (or
 * each bar stack of them) is alone on a hidden x axis with the range of the time axis. The option builder puts an
 * empty bar series next to it and moves the bar with the gap between the two (`buildTimeOption`). The bars of one
 * x axis with different widths have the same left edge (`getOverlapBarGaps`), so only the last one is at the center
 * of its time. Thus a Center series with its own width is alone on a hidden x axis too. Each bar keeps
 * its time as its x value, and all the x axes have the same range, so the tooltip reads the same time on each.
 * ECharts: https://echarts.apache.org/en/option.html#series-bar.xAxisIndex
 */
export function getBarAlignmentAxes(ctx: CartesianContextWithOverlay): BarAlignmentAxis[] {
  // The field has its own bar width: its "Bar width factor" is not the panel "Bar width".
  const ownWidth = (field: Field) => resolveFieldStyleOptions(field, ctx.options).barWidth !== ctx.options.barWidth;
  // Most panels have no alignment and no bar width of a field: do not make the sources for them.
  if (
    !ctx.frames.some((frame) => frame.fields.some((field) => resolveFieldBarAlignment(field) !== 0 || ownWidth(field)))
  ) {
    return [];
  }
  const axes = new Map<string, BarAlignmentAxis & { ownWidth: boolean }>();
  getTimeSeriesSources(ctx).sources.forEach((source, i) => {
    if (!source.isBar) {
      return;
    }
    const alignment = resolveFieldBarAlignment(source.field);
    // The bars of one stack are one column, so they are on one axis. ECharts gives the column the width of its
    // first series (`getAlignmentBarWidth`).
    const key = source.stackId === undefined ? `series ${i}` : `stack ${alignment} ${source.stackId}`;
    const axis = axes.get(key) ?? { seriesIndexes: [], alignment, ownWidth: ownWidth(source.field) };
    axis.seriesIndexes.push(i);
    axes.set(key, axis);
  });
  return [...axes.values()]
    .filter((axis) => axis.alignment !== BarAlignment.Center || axis.ownWidth)
    .map(({ seriesIndexes, alignment }) => ({ seriesIndexes, alignment }));
}

/**
 * The points that the proximity hover tests, one entry for each series of `timeSeriesToEChartsOption`,
 * with the same data indexes. `y` is the position where the series draws the point: the drawn value
 * (see `resolveDrawnPositions`). A point with no field value is a gap.
 */
export function timeSeriesHoverPoints(ctx: CartesianContextWithOverlay): SeriesPoints[] {
  const { refs, sources } = getTimeSeriesSources(ctx);
  const cartesian = sources.filter((_, i) => refs[i].type !== 'heatmap');
  const positions = resolveDrawnPositions(cartesian, resolvePanelStacking(ctx.options));

  let cartesianIndex = 0;
  return refs.map(({ field, timeField, type }, i) => {
    if (type === 'heatmap') {
      return { x: timeField.values, y: field.values };
    }
    const position = positions[cartesianIndex++];
    return { x: sources[i].xs, y: sources[i].values.map((value, point) => (value == null ? null : position[point])) };
  });
}

export function timeSeriesSyncedSeries(ctx: CartesianContextWithOverlay): SyncedSeries[] {
  const { refs, sources } = getTimeSeriesSources(ctx);
  // The times where a series of each stack has a value.
  const stackTimes = new Map<string, Set<number>>();
  for (const { stackId, xs, values } of sources) {
    if (stackId !== undefined) {
      const times = stackTimes.get(stackId) ?? new Set();
      values.forEach((value, point) => value != null && times.add(xs[point]));
      stackTimes.set(stackId, times);
    }
  }
  return refs.map(({ frame, field, timeField }, i) => {
    const { color, xs, rows, isBar, stackId } = sources[i];
    // A frame can have its newest row first. Core sorts it by time (`maybeSortFrame`).
    const dataIndexes = Array.from(xs.keys()).sort((a, b) => xs[a] - xs[b]);
    const x = dataIndexes.map((index) => xs[index]);
    // The drawn values have `null` for an `undefined` cell, and `seriesAtTime` needs the difference.
    const values = dataIndexes.map(
      (index): number | null | undefined => sources[i].values[index] ?? field.values[rows[index]]
    );
    const times = stackId === undefined ? undefined : stackTimes.get(stackId);
    return {
      name: ctx.seriesNames?.get(field) ?? getFieldDisplayName(field, frame, ctx.frames),
      color,
      x,
      dataIndexes,
      frameTimes: timeField.values,
      values,
      stackedValues: times && values.map((value, point) => value ?? (times.has(x[point]) ? 0 : value)),
      nulls: isBar ? 'retain' : resolveFieldSpanNulls(field) === true ? 'remove' : 'expand',
    };
  });
}

export function timeSeriesSpans({ frames, seriesType }: Pick<ChartContext, 'frames' | 'seriesType'>): TimeSpan[] {
  const spans: TimeSpan[] = [];
  forEachTimeSeriesField(frames, ({ field, timeField }) => {
    if (!isTimeField(timeField) || isConstant(field, resolveFieldSeriesType(field, seriesType) === 'bar')) {
      return;
    }
    let first = Infinity;
    let last = -Infinity;
    for (let row = 0; row < field.values.length; row++) {
      const time = timeField.values[row];
      if (Number.isFinite(time) && Number.isFinite(field.values[row])) {
        first = Math.min(first, time);
        last = Math.max(last, time);
      }
    }
    if (first <= last) {
      spans.push([first, first], [last, last]);
    }
  });
  return spans;
}

/** The fields of the time-axis series, in series order, and the value source of each of them. */
function getTimeSeriesSources(ctx: CartesianContextWithOverlay) {
  const { frames, theme, options, seriesType, timeZone } = ctx;
  const stackAll = resolvePanelStacking(options) !== StackingMode.None;

  const refs: Array<TimeSeriesFieldRef<unknown> & { type: CartesianSingleValueSeriesType | HeatmapSeriesType }> = [];
  forEachTimeSeriesField(frames, (ref) => refs.push({ ...ref, type: resolveFieldSeriesType(ref.field, seriesType) }));

  // Cartesian fields share the value, label and bar rules of the category
  // converter; a heatmap-overlay field has no source.
  const drawn = getDrawnSeries(refs, stackAll);
  const sources = refs.map(({ frame, field, timeField, type }, i) => {
    const isBar = type === 'bar';
    // The frame rows that the series draws, and the drawn values (see `getDrawnSeries`). The field
    // keeps its values.
    const { rows, values, drawnValues, connected } = drawn[i];
    const stacked = isTimeSeriesStacked(field, type, stackAll);
    return {
      field,
      values,
      drawnValues,
      connected,
      rows,
      // No time field: the frames are those of a scatter on a number x axis (see `isNumberXScatter`).
      color: getCartesianSeriesColor(field, frames, theme, !framesHaveTimeField(frames)),
      xs: rows.map((row) => timeField.values[row]),
      isBar,
      stacked,
      ...(stacked ? { stackId: getFieldStackId(field, isBar) } : {}),
      formatValue: getValueFormatter(field, theme, timeZone),
      colorField: findColorByField(frame, frames, options),
    };
  });
  return { refs, sources };
}

/**
 * Whether a time-axis field stacks: a bar or a line series (a line with a fill is an area), as core
 * Time series. The field override wins over the panel Stacking option (`resolveFieldStack`).
 */
export function isTimeSeriesStacked(field: Field, type: SeriesType, stackAll: boolean): boolean {
  // A "Constant" series is one line across the plot, so it is not in a stack.
  return (
    (type === 'bar' || type === 'line') && !isConstant(field, type === 'bar') && resolveFieldStack(field, stackAll)
  );
}

/**
 * The frame rows that the series of each field draws, in order, and the value that it draws at each
 * row. The tooltip maps an ECharts `dataIndex` back to its frame row with `rows`.
 *
 * - The stacked line series of one time field and one stack group: the null rules of a stack (see
 *   `stackedLineSeries`).
 * - A `line` series with a numeric "Connect null values": the nulls that the line connects over are
 *   left out (see `spannedRows`).
 * - Other series: each row, with the field values.
 */
export function getDrawnSeries(
  refs: Array<{ field: Field; timeField: Field; type: SeriesType }>,
  stackAll: boolean
): DrawnSeries[] {
  // The stacks of lines, by time field and by stack id.
  const stacks = new Map<Field, Map<string, Field[]>>();
  for (const { field, timeField, type } of refs) {
    if (type === 'line' && isTimeSeriesStacked(field, type, stackAll)) {
      const byId = stacks.get(timeField) ?? new Map<string, Field[]>();
      const id = getFieldStackId(field, false);
      byId.set(id, [...(byId.get(id) ?? []), field]);
      stacks.set(timeField, byId);
    }
  }
  const stacked = new Map<Field, DrawnSeries>();
  stacks.forEach((byId, timeField) =>
    byId.forEach((fields) => {
      const series = stackedLineSeries(timeField.values, fields);
      fields.forEach((field, i) => stacked.set(field, series[i]));
    })
  );

  return refs.map(({ field, timeField, type }) => {
    const inStack = stacked.get(field);
    if (inStack) {
      return inStack;
    }
    const spanNulls = resolveFieldSpanNulls(field);
    const rows =
      type === 'line' && isSpanNullsThreshold(spanNulls)
        ? spannedRows(timeField.values, field.values, spanNulls)
        : Array.from(field.values, (_, row) => row);
    const values: ArrayLike<number | null | undefined> = field.values;
    const drawn = rows.map((row) => values[row] ?? null);
    return isConstant(field, type === 'bar') ? { rows, ...constantValues(drawn) } : { rows, values: drawn };
  });
}

/**
 * The bands on the x axis of a chart: the distance the axis shows divided by the smallest gap between two bars,
 * plus one, because the axis adds about half a bar at each end. A time axis shows the dashboard range. A number
 * x axis shows the X values of every series, and the bars are counted from the X values of every bar series at
 * once, sorted, because the axis puts them all on one scale and a number X field arrives in any row order
 * (issue #1175).
 */
export function getBarBandCount(
  barXs: Array<ArrayLike<unknown>>,
  axisXs: Array<ArrayLike<unknown>>,
  timeSpan: number,
  hasTimeField: boolean
): number {
  if (hasTimeField) {
    return getTimeBandCount(barXs, timeSpan);
  }
  const span = getNumberSpan(axisXs);
  const { gap, count } = getBarGaps(barXs);
  if (count === 0) {
    return 0;
  }
  if (!(span > 0)) {
    // One X value: the axis holds the bar and the room of a bar at each end.
    return 1;
  }
  if (!Number.isFinite(gap) || gap <= 0) {
    return 0;
  }
  return Math.round(span / gap) + 1;
}

/**
 * The span of the X values of a number x axis: the largest value less the smallest, over every series, because
 * the axis spans all of them. A null cell is skipped rather than read as zero.
 */
export function getNumberSpan(seriesXs: Array<ArrayLike<unknown>>): number {
  let min = Infinity;
  let max = -Infinity;
  for (const values of seriesXs) {
    for (const value of Array.from(values)) {
      if (value == null) {
        continue;
      }
      const number = Number(value);
      if (Number.isFinite(number)) {
        min = Math.min(min, number);
        max = Math.max(max, number);
      }
    }
  }
  return Number.isFinite(min) ? max - min : 0;
}

/** The smallest gap between two bars of a number x axis, over every bar series at once, and how many bar X
 * values there are. ECharts puts the X values of all the bar series on one axis, so the gap between a bar of one
 * series and a bar of another counts too. The X values arrive in any row order, so they are sorted first. */
function getBarGaps(seriesXs: Array<ArrayLike<unknown>>): { gap: number; count: number } {
  const values: number[] = [];
  for (const series of seriesXs) {
    for (const value of Array.from(series)) {
      if (value == null) {
        continue;
      }
      const number = Number(value);
      if (Number.isFinite(number)) {
        values.push(number);
      }
    }
  }
  values.sort((a, b) => a - b);
  let gap = Infinity;
  for (let i = 1; i < values.length; i++) {
    const step = values[i] - values[i - 1];
    if (step > 0 && step < gap) {
      gap = step;
    }
  }
  return { gap, count: values.length };
}

export function getTimeBandCount(times: Array<ArrayLike<unknown>>, span: number): number {
  let gap = Infinity;
  for (const values of times) {
    for (let i = 1; i < values.length; i++) {
      const step = Number(values[i]) - Number(values[i - 1]);
      if (step > 0 && step < gap) {
        gap = step;
      }
    }
  }
  return Number.isFinite(gap) && span > 0 ? span / gap : 0;
}
