import { getDuplicateFieldIssue, getFieldShapeIssue, getTextNumberIssue } from './dataShape';
import { type DataFrame, type Field, getFieldDisplayName } from '@grafana/data';
import { BarAlignment, StackingMode, TooltipDisplayMode } from '@grafana/schema';
import { type BarSeriesOption, type LineSeriesOption, type MarkLineComponentOption } from 'echarts';
import {
  type CartesianAxisOption,
  type XAXisOption,
  type YAXisOption,
} from 'echarts/types/src/coord/cartesian/AxisModel';
import {
  type CartesianSingleValueSeriesType,
  type EChartsGraphFieldConfig,
  type MultiValueSeriesType,
  type SeriesType,
} from 'editor/types';
import { toSymlog } from 'lib/echarts/axes/symlog';
import { buildCartesianYAxes, getAxisGridSpacing, getSymlogThresholds } from 'lib/echarts/axes/yAxes';
import {
  isCartesianSingleValueSeriesType,
  isMultiValueSeriesType,
  isNumberXScatter,
} from 'lib/echarts/charts/narrowing';
import { categoryCartesianToEChartsOption, categoryPoints } from 'lib/echarts/converters/categoryCartesian';
import { categoryCartesianFields } from 'lib/echarts/converters/categoryCartesianModel';
import {
  resolveFieldSeriesType,
  resolveFieldSpanNulls,
  resolveFieldStack,
} from 'lib/echarts/converters/fieldOverrides';
import {
  collectTimeSeriesFields,
  forEachTimeSeriesField,
  framesHaveTimeField,
  joinStackedFieldsOnTime,
  resolveTimeField,
} from 'lib/echarts/converters/frames';
import { isHistogramPanel } from 'lib/echarts/converters/histogram';
import { isSpanNullsThreshold } from 'lib/echarts/converters/spanNulls';
import {
  getBoxplotDataIssue,
  getCandlestickDataIssue,
  multiValueCartesianToEChartsOption,
  multiValueSpans,
  resolveMultiValueSources,
} from 'lib/echarts/converters/multiValueCartesian';
import { applyFillBelowTo, resolveFillBelowTo } from 'lib/echarts/converters/fillBelowTo';
import {
  getBarAlignmentAxes,
  getDrawnSeries,
  isTimeSeriesStacked,
  timeSeriesHoverPoints,
  timeSeriesSpans,
  timeSeriesSyncedSeries,
  timeSeriesToEChartsOption,
} from 'lib/echarts/converters/timeSeries';
import { getCartesianGrid, getTimeCartesianGrid, OUTER_BOUNDS_GRID, X_AXIS_SPACE } from 'lib/echarts/grid/grid';
import { buildAnnotationMarkerSeries } from 'lib/echarts/options/annotationMarkers';
import {
  buildAnnotationSeries,
  clusterAnnotationMarks,
  toCategoryAnnotationMarks,
} from 'lib/echarts/options/annotations';
import { AXIS_FONT_SIZE } from 'lib/echarts/options/base';
import { isHorizontalBars, resolvePanelStacking } from 'lib/echarts/options/bars';
import {
  cartesianCategoryDefaultOptions,
  cartesianTimeDefaultOptions,
  getAlignmentBarWidth,
  getCartesianAxisStyle,
  getTimeAxisBounds,
  getXTickRotate,
  HOVER_POINT_EMPHASIS,
  mergeAxisStyle,
} from 'lib/echarts/options/cartesian';
import { DEFAULT_CHART_LEGEND, resolveEChartsLegend } from 'lib/echarts/options/legend';
import {
  buildCategoryCartesianLegendItems,
  buildMultiValueCartesianLegendItems,
  buildTimeSeriesLegendItems,
} from 'lib/echarts/options/legendItems';
import { buildThresholdMarks } from 'lib/echarts/options/thresholds';
import { getCartesianSeriesColor, getFieldValueFormatters, getValueFormatter } from 'lib/echarts/style';
import { buildAnnotationTooltipModel } from 'lib/echarts/tooltip/annotation';
import { indexedFormatterResolver, tooltipItemColor } from 'lib/echarts/tooltip/model';
import { getPointerTooltipOption } from 'lib/echarts/tooltip/option';
import { buildSyncedSeriesTooltip } from 'lib/echarts/tooltip/synced';
import { getFieldMinMax } from 'lib/grafana/fields/fieldConfig';
import { formatFieldValue, getXYTooltipRows, getXYTooltipSeries } from 'lib/grafana/xyTooltip';
import { getHiddenSeriesNames, isSeriesHiddenByName } from 'lib/grafana/fields/seriesConfig';
import { hasSavedMapping } from 'lib/grafana/fields/seriesMapping';
import {
  findThresholdField,
  getThresholdPercentRange,
  getThresholdsStyleMode,
  resolveFieldThresholds,
  thresholdDisplayForMode,
} from 'lib/grafana/fields/thresholds';
import { isNumberField } from 'lib/grafana/narrowing';
import { getXTickSpacing } from 'lib/echarts/axes/xTickSpacing';
import { getSeriesExtents } from 'lib/echarts/axes/yTicks';
import { getTimeXTicks } from 'lib/echarts/axes/timeXTicks';
import { getTimeAxisLabelFormatter, isUtcTimeZone } from 'lib/grafana/timeAxisFormat';
import { readAnnotationDisplay, readAnnotations, type ResolvedAnnotation } from 'lib/grafana/annotations';
import { type FieldTypedDataFrame } from 'lib/grafana/types';
import { findOutsideDataRange } from 'lib/grafana/time/outsideRange';
import { type PanelOptions } from 'types';
import { buildTimeAnnotationSeries, getAnnotationLaneMargin, rebuildAnnotationsOnResize } from './annotations';
import {
  type BaseOptionParts,
  type CartesianContext,
  type ChartContext,
  type ChartDataIssue,
  type ChartModule,
  type ChartNotice,
  type EChartCartesianSeriesOption,
  type EChartMultiValueCartesianSeriesOption,
} from './types';
import { buildCandlestickExemplarSeries, buildTimeExemplarSeries } from './exemplars';
import { buildHistogramChartOption, buildHistogramLegendItems, getHistogramDataIssue } from './histogram';

// The default emphasis only makes the color a little lighter, which you cannot see on a line with no points. `bolder`
// adds 1 px. ECharts has one emphasis state, so the line of the tooltip point gets it too.
// https://echarts.apache.org/en/option.html#series-line.emphasis.lineStyle.width
const BOLDER_LINE: LineSeriesOption['emphasis'] = { lineStyle: { width: 'bolder' } };

function withLineEmphasis<T extends { type?: string }>(series: T, emphasis: LineSeriesOption['emphasis']): T {
  return series.type === 'line' ? { ...series, emphasis } : series;
}

// Cartesian family (Groups 1-2). The x-axis mode follows the data: time frames
// render on a `time` axis, while Numeric frames with no time field render on a
// `category` axis built from the shared categorical model. A scatter panel with
// no time field is the one exception: it draws on a number x axis (`hasXYSeries`).

/**
 * Whether the panel draws `[x, y]` series (`buildTimeOption`): on a time axis, or on the number x axis of a
 * scatter panel with no time field (see `isNumberXScatter`).
 */
function hasXYSeries(ctx: Pick<ChartContext, 'frames' | 'seriesType'>): boolean {
  return framesHaveTimeField(ctx.frames) || isNumberXScatter(ctx.seriesType, false);
}

/** The X field of each `[x, value]` series, in series order. A frame with no series gives none. */
function seriesXFields(frames: DataFrame[]): Field[] {
  const xFields: Field[] = [];
  forEachTimeSeriesField(frames, ({ timeField }) => xFields.push(timeField));
  return xFields;
}

/** The data issue of a scatter whose saved "Series mapping" gives no series to draw, with the text of core. */
function getSavedMappingIssue({ frames, seriesType, options }: ChartContext): ChartDataIssue | undefined {
  return hasSavedMapping(options) && isNumberXScatter(seriesType, false) && collectTimeSeriesFields(frames).length === 0
    ? { reason: 'series-mapping-empty', message: 'No data' }
    : undefined;
}

/**
 * The data issue of a scatter on a number x axis with no series: no frame has a second number field to draw
 * against the first. Core XY chart shows "No data" for the same frames. `ctx.frames` are the frames before the
 * legend hides a field, so a scatter with each series hidden has no issue.
 */
function getNumberXScatterIssue(ctx: Pick<ChartContext, 'frames' | 'seriesType'>): ChartDataIssue | undefined {
  if (
    !isNumberXScatter(ctx.seriesType, framesHaveTimeField(ctx.frames)) ||
    collectTimeSeriesFields(ctx.frames).length > 0
  ) {
    return undefined;
  }
  return {
    reason: 'scatter-y-field-missing',
    message: 'A scatter needs two number fields in one frame: the first is X, the second is Y',
  };
}

/**
 * The display names of the fields the panel draws as values, the X field aside (`forEachTimeSeriesField`). The names
 * match the overrides and the legend, which go by the display name.
 */
function drawnValueFieldNames(frames: DataFrame[]): string[] {
  const names: string[] = [];
  forEachTimeSeriesField(frames, ({ field, frame }) => names.push(getFieldDisplayName(field, frame, frames)));
  return names;
}

/**
 * The data issue of a scatter on a number x axis whose value fields are all hidden from the chart by a "Hide in area"
 * override: core XY chart shows "No data" for the same panel, because with no series there is no axis left to draw.
 * A series hidden with the legend gives no issue, because a click on the legend shows it again. The Renderer keeps the
 * chart and the legend for the same reason (`renderer.69`): its legend lists every series, so a click there shows one
 * the viz spec hides, and nothing is out of reach.
 */
function getAllValuesHiddenIssue(
  ctx: Pick<ChartContext, 'frames' | 'seriesType' | 'fieldConfig' | 'isRenderer'>
): ChartDataIssue | undefined {
  if (ctx.isRenderer || !isNumberXScatter(ctx.seriesType, framesHaveTimeField(ctx.frames))) {
    return undefined;
  }
  const names = drawnValueFieldNames(ctx.frames);
  if (names.length === 0) {
    return undefined;
  }
  return names.every((name) => isSeriesHiddenByName(ctx.fieldConfig, name))
    ? { reason: 'all-values-hidden', message: 'No data' }
    : undefined;
}

/**
 * `[x, value]` series: on a time grid, or on the number x axis of a scatter panel with no time field. The
 * converter gives the first number field of a frame as X when the frame has no time field (`resolveTimeField`).
 */
function buildTimeOption(
  ctx: ChartContext<CartesianSingleValueSeriesType, EChartsGraphFieldConfig>,
  { isGrafanaLegend, plotWidth, plotHeight, gridWidth }: BaseOptionParts
): EChartCartesianSeriesOption | null {
  const { theme, options, formatValue, timeZone } = ctx;
  const timeCtx = { ...ctx, frames: cartesianTimeFrames(ctx) };
  // The X field of the number x axis: the X field of the first series, as core XY chart. The axis has its name,
  // unit and decimals. With no series (the legend hides each of them), it is the first X field of the frames.
  const numberX = !framesHaveTimeField(ctx.frames);
  const xField = numberX
    ? (seriesXFields(timeCtx.frames)[0] ?? timeCtx.frames.map(resolveTimeField).find((field) => field != null))
    : undefined;

  // Support rendering time without series
  const cartSeries = timeSeriesToEChartsOption(timeCtx, { horizontal: false, plotLength: plotWidth }) ?? [];

  const axisStyle = getCartesianAxisStyle(theme);

  // One y-axis per distinct field unit; each series is pinned to its unit's axis.
  const fields = cartesianSeriesFields(ctx);
  const axes = buildCartesianYAxes({
    fields,
    baseYAxis: cartesianTimeDefaultOptions.yAxis,
    axisStyle,
    theme,
    timeZone,
    fallbackFormatter: formatValue,
    zlevel: options.zLevel?.axis,
    ...getBarFieldSets(fields, ctx, true),
    colorOf: (field) => getCartesianSeriesColor(field, timeCtx.frames, theme, numberX),
    // The value axes are the plot height less the grid padding and the time axis labels.
    ...(plotHeight != null && plotHeight > X_AXIS_SPACE
      ? { coreTicks: { axisLength: plotHeight - X_AXIS_SPACE, fieldExtents: getSeriesExtents(cartSeries) } }
      : {}),
  });
  // Core "Bar alignment": each bar series of Before or After is on a hidden x axis (`getBarAlignmentAxes`), with an
  // empty bar series as a second column. ECharts puts the two columns side by side around the time, with the bar
  // gap between them: a gap of 0 ends the first column at the time (Before), and a gap of -200% starts it at the
  // time (After). The gap of -100% of the other bars is the center (`getOverlapBarGaps`).
  // `calcBarWidthAndOffset` in echarts/lib/layout/barGrid.js.
  // https://echarts.apache.org/en/option.html#series-bar.barGap
  // shortcut: a bar override on a number x axis ignores "Bar alignment" and "Bar width factor", because the
  // hidden axes have the time range. Only its value labels are sized from the X values (issue #1175).
  const alignmentAxes = numberX ? [] : getBarAlignmentAxes(timeCtx);
  const alignmentBar = (axis: number) => ({
    xAxisIndex: axis + 1,
    // The column and its empty column have one width: the width of the first series of the axis.
    barWidth: getAlignmentBarWidth(cartSeries[alignmentAxes[axis].seriesIndexes[0]]),
    barGap: alignmentAxes[axis].alignment === BarAlignment.Before ? '0%' : '-200%',
  });
  // A Center axis has a bar with its own width ("Bar width factor"). It is alone on its axis, so ECharts draws
  // it at the center of its time, and it needs no empty column.
  const isCenter = (axis: number) => alignmentAxes[axis].alignment === BarAlignment.Center;
  const indexedSeries = cartSeries.map((cartesian, i) => {
    const axis = alignmentAxes.findIndex(({ seriesIndexes }) => seriesIndexes.includes(i));
    return {
      ...withLineEmphasis(cartesian, { ...HOVER_POINT_EMPHASIS, ...BOLDER_LINE }),
      yAxisIndex: axes.seriesYAxisIndex[i] ?? 0,
      ...(axis < 0 ? {} : isCenter(axis) ? { xAxisIndex: axis + 1 } : alignmentBar(axis)),
    };
  });
  // The empty second columns. They go after the data series, as the annotation series.
  const alignmentSeries = alignmentAxes.flatMap((_, axis): BarSeriesOption[] =>
    isCenter(axis) ? [] : [{ type: 'bar', data: [], silent: true, tooltip: { show: false }, ...alignmentBar(axis) }]
  );
  const thresholdSeries = attachThresholdMarks(indexedSeries, ctx, false, axes.seriesYAxisIndex);
  // The annotation series go last, so the index of each data series stays its field index
  // (see `cartesianSeriesFields`): the lines and bands, then the markers under the plot.
  // An annotation has a time, so a number x axis draws none.
  // Before the first draw, the grid width is not known. The chart width is the nearest value.
  const annotationSeries = numberX ? [] : buildTimeAnnotationSeries(ctx, undefined, gridWidth ?? plotWidth);
  // The "Fill below to" bands go after the data series, for the same reason.
  const series = [
    ...applyFillBelowTo(thresholdSeries, resolveFillBelowTo(timeCtx.frames)),
    ...annotationSeries,
    // Core XY chart shows no exemplars.
    ...(numberX ? [] : buildTimeExemplarSeries(ctx)),
    ...alignmentSeries,
  ];

  // Pin the time axis to the dashboard range so gaps in this panel's data still
  // align with sibling panels sharing the same range. Labels are formatted via
  // Grafana's timezone-aware formatter (ECharts' built-in date labels would
  // render in browser-local time, ignoring the dashboard timezone).
  const xTicks = getTimeXTicks(ctx.timeRange, ctx.timeZone, plotWidth);
  const bounds = getTimeAxisBounds(ctx.timeRange);
  // The hidden x axes of "Bar alignment", with the range of the time axis.
  // https://echarts.apache.org/en/option.html#xAxis.show
  const hiddenXAxes = alignmentAxes.map((): XAXisOption => ({
    type: 'time',
    show: false,
    containShape: false,
    ...bounds,
  }));
  // The number x axis fits the X values, and ECharts places its ticks.
  // https://echarts.apache.org/en/option.html#xAxis.scale
  const numberXAxis = mergeAxisStyle<XAXisOption>(
    { type: 'value', scale: true },
    axisStyle,
    {
      axisLabel: { hideOverlap: true, ...getXTickRotate(options.xTickRotate) },
      // The name of the X field below the axis, as core XY chart.
      // https://echarts.apache.org/en/option.html#xAxis.name
      ...(xField
        ? {
            name: getFieldDisplayName(xField),
            nameLocation: 'middle',
            nameGap: 25,
            nameTextStyle: {
              color: theme.colors.text.primary,
              fontFamily: theme.typography.fontFamily,
              fontSize: AXIS_FONT_SIZE,
            },
          }
        : {}),
    },
    xField && getValueFormatter(xField, theme, timeZone)
  );
  const timeXAxis = mergeAxisStyle<XAXisOption>(cartesianTimeDefaultOptions.xAxis, axisStyle, {
    ...bounds,
    // The axis is the time range also for bars, as core: edge bars are half cut (#1086).
    // https://echarts.apache.org/en/option.html#xAxis.containShape
    containShape: false,
    // When each series is on a hidden x axis, the time axis has no point for its cursor line: the line is then
    // at the pointer, next to the line of the hidden axes at the time. The hidden axes draw the one cursor line.
    // https://echarts.apache.org/en/option.html#xAxis.axisPointer.show
    ...(cartSeries.length > 0 &&
    cartSeries.every((_, i) => alignmentAxes.some((axis) => axis.seriesIndexes.includes(i)))
      ? { axisPointer: { show: false } }
      : {}),
    ...xTicks,
    axisLabel: {
      ...xTicks.axisLabel,
      ...getXTickRotate(options.xTickRotate),
      ...getAnnotationLaneMargin(ctx),
    },
  });
  const xAxis = numberX ? numberXAxis : timeXAxis;

  return {
    ...cartesianTimeDefaultOptions,
    // Place time ticks on UTC boundaries for a UTC dashboard. Omitted otherwise (default false).
    // https://echarts.apache.org/en/option.html#useUTC
    ...(isUtcTimeZone(timeZone) ? { useUTC: true } : {}),
    legend: resolveEChartsLegend(isGrafanaLegend, options.legend, theme),
    grid: getTimeCartesianGrid(isGrafanaLegend ? undefined : options.legend, getBarLabelSpace(cartSeries)),
    xAxis: hiddenXAxes.length > 0 ? [xAxis, ...hiddenXAxes] : xAxis,
    yAxis: axes.yAxis,
    series,
  };
}

/** Core Bar chart turns the bars in a tall panel. Only a bar panel turns: a category line chart stays upright. */
function isHorizontalCategory(
  { seriesType, options }: ChartContext,
  { plotWidth, plotHeight }: Pick<BaseOptionParts, 'plotWidth' | 'plotHeight'>
): boolean {
  return seriesType === 'bar' && isHorizontalBars(options.orientation, true, plotWidth, plotHeight);
}

/** Category-axis cartesian: plain y-values over a category x-axis, or horizontal bars. */
function buildCategoryOption(
  ctx: ChartContext<CartesianSingleValueSeriesType>,
  { isGrafanaLegend, plotWidth, plotHeight }: BaseOptionParts
): EChartCartesianSeriesOption | null {
  const { theme, options, formatValue, seriesType, timeZone } = ctx;

  if (!isCartesianSingleValueSeriesType(seriesType)) {
    throw new Error(`Categorical-x requires a cartesian series type! ${seriesType}`);
  }

  const horizontal = isHorizontalCategory(ctx, { plotWidth, plotHeight });
  const plotLength = horizontal ? plotHeight : plotWidth;
  const categoryData = categoryCartesianToEChartsOption({ ...ctx, seriesType }, { horizontal, plotLength });
  const axisStyle = getCartesianAxisStyle(theme);

  // One value axis per distinct field unit; each series is pinned to its unit's axis.
  const fields = cartesianSeriesFields(ctx);
  const axes = buildCartesianYAxes({
    fields,
    baseYAxis: cartesianCategoryDefaultOptions.yAxis,
    axisStyle,
    theme,
    timeZone,
    fallbackFormatter: formatValue,
    zlevel: options.zLevel?.axis,
    horizontal,
    ...getBarFieldSets(fields, ctx),
    colorOf: (field) => getCartesianSeriesColor(field, ctx.frames, theme),
  });

  const baseSeries = categoryData.series;
  const seriesArray = Array.isArray(baseSeries) ? baseSeries : baseSeries ? [baseSeries] : [];
  const indexedSeries = seriesArray.map((cartesian, i) => ({
    ...withLineEmphasis(cartesian, BOLDER_LINE),
    ...(horizontal
      ? { xAxisIndex: axes.seriesYAxisIndex[i] ?? 0, yAxisIndex: 0 }
      : { yAxisIndex: axes.seriesYAxisIndex[i] ?? 0 }),
  }));
  const series = attachThresholdMarks(indexedSeries, ctx, horizontal, axes.seriesYAxisIndex);

  // The category axis carries its labels in `data`. As core Bar chart, it draws
  // no grid lines or ticks, and "Highlight full area on hover" draws a band over
  // the hovered category. The x tick options (rotation, max length, minimum
  // spacing) apply to the labels.
  const categories = categoryData.categories ?? [];
  const categoryAxis: CartesianAxisOption = {
    data: categories,
    axisLabel: getCategoryTickLabel(options, categories.length, plotLength),
    splitLine: { show: false },
    axisTick: { show: false },
    ...(options.fullHighlight && resolvePanelStacking(options) === StackingMode.None
      ? { axisPointer: { show: true, type: 'shadow', triggerTooltip: false, label: { show: false } } }
      : {}),
  };
  const spacing = getAxisGridSpacing(axes);
  const labelSpace = getBarLabelSpace(seriesArray, horizontal);
  const hasAxisName = (axes.leftNameCount ?? 0) + (axes.rightNameCount ?? 0) > 0;
  const extraAxisSpacing = hasAxisName
    ? horizontal
      ? { right: labelSpace }
      : { top: labelSpace }
    : horizontal
      ? { bottom: spacing.left, top: spacing.right, right: labelSpace }
      : { ...spacing, top: labelSpace };

  return {
    ...cartesianCategoryDefaultOptions,
    legend: resolveEChartsLegend(isGrafanaLegend, options.legend, theme),
    grid: {
      ...getCartesianGrid(isGrafanaLegend ? undefined : options.legend, extraAxisSpacing),
      ...(hasAxisName ? OUTER_BOUNDS_GRID : {}),
    },
    ...(horizontal
      ? {
          // The first category at the top, as core horizontal bars.
          yAxis: mergeAxisStyle<YAXisOption>({ type: 'category', inverse: true }, axisStyle, categoryAxis),
          xAxis: axes.yAxis,
        }
      : {
          xAxis: mergeAxisStyle(cartesianCategoryDefaultOptions.xAxis, axisStyle, categoryAxis),
          yAxis: axes.yAxis,
        }),
    series,
  };
}

/**
 * Category tick labels: the Advanced "X tick rotation", the "X-axis tick label
 * max length" (only with rotated labels, as core) and the "X-axis labels minimum
 * spacing", which skips labels until they are that far apart.
 * https://echarts.apache.org/en/option.html#xAxis.axisLabel.interval
 */
function getCategoryTickLabel(options: PanelOptions, categoryCount: number, plotLength: number | undefined) {
  const maxLength = options.xTickLabelMaxLength;
  const truncate = maxLength != null && maxLength > 0 && (options.xTickRotate ?? 0) !== 0;
  const spacing = options.xTickLabelSpacing ?? 0;
  const bandPx = plotLength != null && categoryCount > 0 ? plotLength / categoryCount : undefined;
  return {
    // Hide a label that overlaps another. ECharts' 'auto' interval measures the labels.
    // "X tick rotation" and "X-axis labels minimum spacing" stay as set.
    ...getXTickSpacing({ plotWidth: undefined, labelWidth: undefined }).axisLabel,
    ...getXTickRotate(options.xTickRotate),
    ...(truncate
      ? { formatter: (label: string) => (label.length > maxLength ? `${label.substring(0, maxLength)}...` : label) }
      : {}),
    ...(spacing > 0 && bandPx ? { interval: Math.max(0, Math.ceil(Math.abs(spacing) / bandPx) - 1) } : {}),
  };
}

/**
 * Grid space (px) for bar value labels outside the bar ends, so the label of the
 * largest bar is not cut at the plot edge: above vertical bars, right of
 * horizontal bars.
 */
function getBarLabelSpace(
  series: Array<{ type?: string; label?: { show?: boolean; fontSize?: unknown } }>,
  horizontal = false
) {
  const label = series.find((entry) => entry.type === 'bar' && entry.label?.show)?.label;
  if (!label) {
    return 0;
  }
  const fontSize = typeof label.fontSize === 'number' ? label.fontSize : AXIS_FONT_SIZE;
  return horizontal ? fontSize * 4 : fontSize + 4;
}

/**
 * The symlog threshold of each field, and the bar fields for the value axes: every bar field (its axis includes zero, unless `barsIncludeZero` is `false`) and,
 * in percent stacking, the stacked ones (they share a 0% to 100% axis). On a
 * time axis (`stackLines`), stacked line fields share the percent axis too.
 */
function getBarFieldSets(
  fields: Field[],
  ctx: Pick<ChartContext, 'seriesType' | 'options'>,
  stackLines = false
): { barFields: Set<Field>; percentFields: Set<Field>; symlog: Array<number | undefined> } {
  const types = fields.map((field) => resolveFieldSeriesType(field, ctx.seriesType));
  const stacking = resolvePanelStacking(ctx.options);
  const percent = stacking === StackingMode.Percent;
  const stacks = (field: Field, i: number) =>
    (types[i] === 'bar' || (stackLines && types[i] === 'line')) && resolveFieldStack(field, true);
  return {
    // Core Bar chart includes zero. Core Time series fits the data (`uPlot.rangeNum`), so its import sets `false`.
    barFields: new Set(ctx.options.barsIncludeZero === false ? [] : fields.filter((_, i) => types[i] === 'bar')),
    percentFields: new Set(percent ? fields.filter(stacks) : []),
    symlog: getSymlogThresholds(fields, stacking),
  };
}

/**
 * The frames of the time path. With stacked bars or lines in several frames, the stacked
 * fields join on time first, so each stack sums the values at one timestamp.
 * Other fields keep their frames (see `joinStackedFieldsOnTime`).
 */
function cartesianTimeFrames<V, C>(ctx: {
  frames: Array<FieldTypedDataFrame<V, C>>;
  options: PanelOptions;
  seriesType: SeriesType;
}): Array<FieldTypedDataFrame<V, C>> {
  const stackAll = resolvePanelStacking(ctx.options) !== StackingMode.None;
  return joinStackedFieldsOnTime(ctx.frames, (field) =>
    isTimeSeriesStacked(field, resolveFieldSeriesType(field, ctx.seriesType), stackAll)
  );
}

/**
 * Multi-value cartesian: candlestick/boxplot on a category x-axis.
 * Each x position carries several aligned dimensions (OHLC or five-number
 * summary) instead of a single y, so the render type also selects the field
 * mapping in the converter.
 */
function buildMultiValueOption(
  ctx: ChartContext<MultiValueSeriesType>,
  { isGrafanaLegend, plotWidth, gridWidth }: BaseOptionParts
): EChartMultiValueCartesianSeriesOption | null {
  const { theme, options, formatValue, timeRange, timeZone } = ctx;
  // Hiding the candlestick via the legend strips the value fields the series is
  // built from, so the converter yields no data. Keep the axes and render an
  // empty plot (matches core Grafana) instead of dropping the panel.
  const multiValueData = multiValueCartesianToEChartsOption(ctx);

  const axisStyle = getCartesianAxisStyle(theme);

  // Candlestick/boxplot share one value axis. Source explicit Min/Max from the
  // first numeric field (the same field backing the panel `formatValue`); any
  // unset side keeps ECharts' `scale: true` auto-fit.
  const representativeField = ctx.frames.flatMap((frame) => frame.fields).find(isNumberField);
  const { min, max } = representativeField ? getFieldMinMax(representativeField) : {};

  const yAxis = mergeAxisStyle(
    cartesianCategoryDefaultOptions.yAxis,
    axisStyle,
    {
      zlevel: options.zLevel?.axis,
      min,
      max,
    },
    formatValue
  );

  // Candlestick/boxplot render on a category axis whose labels are ISO
  // timestamps (kept ISO for deterministic categories). Format them for display
  // via Grafana's timezone-aware formatter; non-time categories pass through.
  const xAxis = mergeAxisStyle(cartesianCategoryDefaultOptions.xAxis, axisStyle, {
    data: multiValueData?.categories ?? [],
    axisLabel: {
      formatter: getTimeAxisLabelFormatter(timeRange, timeZone),
      ...getXTickRotate(options.xTickRotate),
      ...(ctx.seriesType === 'candlestick' ? getAnnotationLaneMargin(ctx) : {}),
    },
  });

  const baseSeries = multiValueData?.series;
  const seriesArray = Array.isArray(baseSeries) ? baseSeries : baseSeries ? [baseSeries] : [];
  // The multi-value series maps to a legend item by name; drop it when hidden
  // via the legend toggle. The legend keeps the item (greyed) so it can be
  // toggled back (see `buildMultiValueCartesianLegendItems`).
  const seriesNames = seriesArray.map((chartSeries) => String(chartSeries.name ?? ''));
  const hidden = getHiddenSeriesNames(ctx.fieldConfig, seriesNames);
  const visibleSeries = seriesArray.filter((chartSeries) => !hidden.has(String(chartSeries.name ?? '')));
  const thresholdSeries = attachThresholdMarks(visibleSeries, ctx, false);
  const annotationSeries = candlestickAnnotationSeries(ctx, multiValueData?.categories, gridWidth ?? plotWidth);
  // The outliers and the means of a calculated boxplot draw only with their box series.
  const markers = visibleSeries.length > 0 ? (multiValueData?.markers ?? []) : [];
  const exemplarSeries =
    ctx.seriesType === 'candlestick' && framesHaveTimeField(ctx.frames)
      ? buildCandlestickExemplarSeries(ctx, categoryTimes(multiValueData?.categories))
      : [];
  const series = [...thresholdSeries, ...markers, ...annotationSeries, ...exemplarSeries];

  return {
    ...cartesianCategoryDefaultOptions,
    legend: resolveEChartsLegend(isGrafanaLegend, options.legend, theme),
    grid: getCartesianGrid(isGrafanaLegend ? undefined : options.legend),
    xAxis,
    yAxis,
    series,
  };
}

/** The time of each candle. A category label is the ISO time of its row (see `multiValueCartesian`). */
const categoryTimes = (categories: unknown[] = []) => categories.map((label) => Date.parse(String(label)));

/**
 * The annotation series of a candlestick with a time field, as core Candlestick (it is built on
 * the Time series panel): the lines and bands, then the markers under the plot (a triangle for a
 * point, a bar for a region). Boxplot has no core panel with annotations, so it draws none.
 * "Enable annotation clustering" joins the marks by their distance on the category axis.
 * A hover on a marker shows the annotation tooltip, with the time of the event and not the time of its candle.
 */
function candlestickAnnotationSeries(
  ctx: ChartContext<MultiValueSeriesType>,
  categories: unknown[] | undefined,
  plotWidth: number | undefined
) {
  if (ctx.seriesType !== 'candlestick' || !categories || !framesHaveTimeField(ctx.frames)) {
    return [];
  }
  const events = readAnnotations(ctx.annotations, ctx.theme);
  const indexed = toCategoryAnnotationMarks(events, categoryTimes(categories));
  if (!indexed) {
    return [];
  }
  const zlevel = ctx.options.zLevel?.series;
  const display = readAnnotationDisplay(ctx.options.annotations);
  // A mark is at the index of a candle. It keeps its event, because the tooltip shows the time of the event.
  const sourced = indexed.marks.map((mark, index) => ({ ...mark, event: events[index] }));
  // The category axis gives each candle a band, so the plot is one band wider than the range of the indexes.
  const bands = { min: indexed.range.min - 0.5, max: indexed.range.max + 0.5 };
  const marks = display.clustering ? clusterAnnotationMarks(sourced, bands, plotWidth) : sourced;
  /** The event of a mark, or for a cluster its events in time order, with their time range. */
  const eventOf = (mark: (typeof marks)[number]): ResolvedAnnotation => {
    if ('event' in mark) {
      return mark.event;
    }
    const cluster = mark.cluster.map((member) => member.event).sort((a, b) => a.time - b.time);
    const timeEnd = Math.max(...cluster.map((event) => event.timeEnd ?? event.time));
    return { time: cluster[0].time, timeEnd, color: mark.color, cluster };
  };
  return [
    buildAnnotationSeries(marks, indexed.range, zlevel, display),
    buildAnnotationMarkerSeries(marks, indexed.range, {
      tooltip: (index) => buildAnnotationTooltipModel(eventOf(marks[index]), ctx.timeZone),
      sink: ctx.tooltipSink,
      zlevel,
      multiLane: display.multiLane,
    }),
  ].filter((entry) => entry != null);
}

/**
 * Numeric value fields in the same order the converters emit series, so a
 * tooltip's `seriesIndex` maps back to its source field. Multi-value
 * (candlestick/boxplot) draws a single series from several fields, so there is
 * no per-series field to return; the resolver falls back to the panel formatter.
 */
function cartesianSeriesFields(ctx: CartesianContext): Field[] {
  if (isMultiValueSeriesType(ctx.seriesType)) {
    return [];
  }
  if (hasXYSeries(ctx)) {
    return collectTimeSeriesFields(cartesianTimeFrames(ctx));
  }
  // Same model the category converter emits series from, so index N here is the
  // field behind series N (see `CategoryCartesianModel`).
  return categoryCartesianFields(ctx.frames, ctx.theme);
}

/**
 * The frame row of each point of each time-axis series, in series order, as `timeSeriesToEChartsOption`
 * draws them. `undefined` for a series that draws each row, where the `dataIndex` is the row.
 */
function cartesianDrawnRows(ctx: CartesianContext): Array<number[] | undefined> {
  const refs: Array<{ field: Field; timeField: Field; type: SeriesType }> = [];
  forEachTimeSeriesField(cartesianTimeFrames(ctx), ({ field, timeField }) =>
    refs.push({ field, timeField, type: resolveFieldSeriesType(field, ctx.seriesType) })
  );
  const stackAll = resolvePanelStacking(ctx.options) !== StackingMode.None;
  return getDrawnSeries(refs, stackAll).map(({ rows }, i) =>
    rows.length === refs[i].field.values.length ? undefined : rows
  );
}

/**
 * A notice for each numeric "Connect null values" that the chart cannot draw. A threshold needs the
 * x distance between two values, so on a category axis the line breaks at each null.
 */
function getSpanNullsNotices(ctx: CartesianContext): ChartNotice[] {
  if (isHistogramPanel(ctx) || isMultiValueSeriesType(ctx.seriesType) || hasXYSeries(ctx)) {
    return [];
  }
  const count = categoryCartesianFields(ctx.frames, ctx.theme).filter(
    (field) =>
      resolveFieldSeriesType(field, ctx.seriesType) === 'line' && isSpanNullsThreshold(resolveFieldSpanNulls(field))
  ).length;
  if (count === 0) {
    return [];
  }
  const series = count === 1 ? '1 series' : `${count} series`;
  return [
    {
      severity: 'warning',
      text: `Connect null values: a threshold needs a time axis. ${series} break at each null value.`,
    },
  ];
}

/**
 * Attach the threshold lines and regions, one time for each value axis, as core `UPlotThresholds`. The steps
 * are those of the first field of the axis with an active threshold display. The marks go on the first series
 * of the axis that has no "Constant" line, because that line is above the bars. If there is none, they go on the
 * first series. `axisOf` is the axis index of each series. Candlestick and boxplot have one axis and no field
 * for each series: the number fields of the frames are the fields of that axis.
 */
function attachThresholdMarks<T extends object>(
  series: T[],
  ctx: CartesianContext,
  horizontal: boolean,
  axisOf: number[] = []
): T[] {
  const seriesFields = cartesianSeriesFields(ctx);
  const fields: Field[] =
    seriesFields.length > 0 ? seriesFields : ctx.frames.flatMap((frame) => frame.fields).filter(isNumberField);
  const symlogs = getSymlogThresholds(seriesFields, resolvePanelStacking(ctx.options));
  // A bar ignores the "Constant" transform (see `isConstant`), so its range has all its values.
  const isBar = (field: Field) => resolveFieldSeriesType(field, ctx.seriesType) === 'bar';
  const result = [...series];
  for (const axis of new Set(fields.map((_, i) => axisOf[i] ?? 0))) {
    const axisFields = fields.filter((_, i) => (axisOf[i] ?? 0) === axis);
    const field = findThresholdField(axisFields);
    const display = field && thresholdDisplayForMode(getThresholdsStyleMode(field));
    const steps = field && resolveFieldThresholds(field, ctx.theme, getThresholdPercentRange(field, axisFields, isBar));
    const plainIndex = result.findIndex((item, i) => axisFields.includes(fields[i]) && !('markLine' in item));
    const index = plainIndex === -1 ? fields.indexOf(axisFields[0]) : plainIndex;
    const target: { markLine?: MarkLineComponentOption } | undefined = result[index];
    if (!display || !steps || !target) {
      continue;
    }
    // On a symlog axis, the marks are at the symlog positions of the steps.
    const symlog = symlogs[index];
    const marks = buildThresholdMarks(
      symlog == null ? steps : steps.map((step) => ({ ...step, value: toSymlog(step.value, symlog) })),
      display,
      horizontal
    );
    // The series keeps the line of its "Constant" transform, and the layer of that line (see
    // `buildCartesianSeries`).
    const markLine = marks.markLine && {
      ...marks.markLine,
      ...target.markLine,
      data: [...(target.markLine?.data ?? []), ...(marks.markLine.data ?? [])],
    };
    result[index] = { ...result[index], ...marks, ...(markLine ? { markLine } : {}) };
  }
  return result;
}

// `useSeriesHover` asks for the target of a label at each move on a mark, so each context makes its labels one time.
const drawnLegendLabels = new WeakMap<ChartContext, Set<string>>();

function getDrawnLegendLabels(ctx: ChartContext): Set<string> {
  let labels = drawnLegendLabels.get(ctx);
  if (!labels) {
    const items = cartesianChartModule.buildLegendItems(ctx, []);
    labels = new Set(items.filter(({ disabled }) => !disabled).map(({ label }) => label));
    drawnLegendLabels.set(ctx, labels);
  }
  return labels;
}

export const cartesianChartModule: ChartModule = {
  legend: DEFAULT_CHART_LEGEND,
  sharedCategoryAxis: true,
  // A histogram bar has its own tooltip with the counts of its bucket (see `buildHistogramOption`). Core XY chart
  // offers only Single and Hidden, and draws a saved All as Single.
  // https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/xychart/module.tsx
  singleTooltipOnly: (ctx) =>
    isHistogramPanel(ctx) || isNumberXScatter(ctx.seriesType, framesHaveTimeField(ctx.frames)),
  rebuildOnResize: rebuildAnnotationsOnResize,
  // Not for a category axis: a new size can turn its bars, and then the series change too.
  updateAxesOnResize: (ctx) => isHistogramPanel(ctx) || (!isMultiValueSeriesType(ctx.seriesType) && hasXYSeries(ctx)),

  getDataIssue(ctx) {
    if (isHistogramPanel(ctx)) {
      return getHistogramDataIssue(ctx);
    }
    return (
      getAllValuesHiddenIssue(ctx) ??
      getSavedMappingIssue(ctx) ??
      getCandlestickDataIssue(ctx) ??
      getBoxplotDataIssue(ctx) ??
      getDuplicateFieldIssue(ctx.frames) ??
      getTextNumberIssue(ctx.frames) ??
      getFieldShapeIssue(ctx.frames, { number: true }) ??
      getNumberXScatterIssue(ctx)
    );
  },

  getNotices(ctx: CartesianContext) {
    return getSpanNullsNotices(ctx);
  },

  getTooltipValueFormatter(ctx: CartesianContext) {
    // Each item of a calculated boxplot comes from one raw field, so the item has the unit and decimals of its field.
    // An outlier or a mean marker gives the data index of its box (see `buildTooltipModel`).
    const itemFields =
      ctx.seriesType === 'boxplot'
        ? resolveMultiValueSources({ ...ctx, seriesType: ctx.seriesType })[0]?.itemFields
        : undefined;
    if (itemFields) {
      return indexedFormatterResolver(
        getFieldValueFormatters(itemFields, ctx.theme, ctx.timeZone),
        ctx.formatValue,
        'dataIndex'
      );
    }
    const formatters = getFieldValueFormatters(cartesianSeriesFields(ctx), ctx.theme, ctx.timeZone);
    return indexedFormatterResolver(formatters, ctx.formatValue, 'seriesIndex');
  },

  getTooltipItemModel(ctx: CartesianContext) {
    if (!isNumberXScatter(ctx.seriesType, framesHaveTimeField(ctx.frames))) {
      return undefined;
    }
    const pairs: Array<{ x: Field; y: Field }> = [];
    forEachTimeSeriesField(cartesianTimeFrames(ctx), ({ field, timeField }) => pairs.push({ x: timeField, y: field }));
    const series = getXYTooltipSeries(ctx.sourceFrames ?? ctx.frames, pairs, ctx.fieldConfig, ctx.seriesNames);
    const resolveField = cartesianChartModule.getTooltipFieldResolver?.(ctx);
    return (item) => {
      const xy = item.componentType === 'series' && item.seriesIndex != null ? series[item.seriesIndex] : undefined;
      const source = xy && resolveField?.(item);
      // A threshold line is not a point: it keeps the tooltip of `buildTooltipModel`.
      if (!xy || source?.field !== xy.y) {
        return undefined;
      }
      const { rowIndex } = source;
      const x: unknown = xy.x.values[rowIndex];
      return {
        header: {
          label: xy.name,
          value: '',
          color: tooltipItemColor(item),
          ...(typeof x === 'number' &&
            Number.isFinite(x) && {
              coordinate: {
                type: 'number' as const,
                value: x,
                text: formatFieldValue(xy.x, rowIndex, ctx.theme, ctx.timeZone),
              },
            }),
        },
        rows: getXYTooltipRows(xy, rowIndex, ctx.theme, ctx.timeZone).map(({ field, label, value }) =>
          field === xy.y ? { label, value, source } : { label, value }
        ),
        source,
      };
    };
  },

  getTooltipFieldResolver(ctx: CartesianContext) {
    const seriesType = ctx.seriesType;
    if (isMultiValueSeriesType(seriesType)) {
      // Candlestick/boxplot draw one item from several fields at once, so the
      // hovered *dimension* picks the field while `dataIndex` picks the frame
      // row the item was rendered from (time-filtered rows shift the two apart).
      // Several boxplot series have one source each, by `seriesIndex`.
      const sources = resolveMultiValueSources({ ...ctx, seriesType });
      return (item) => {
        const source = sources[item.seriesIndex ?? 0];
        if (source == null || item.dimensionIndex == null || item.dataIndex == null) {
          return undefined;
        }
        const field = source.fields[item.dimensionIndex];
        const rowIndex = source.rows[item.dataIndex];
        return field != null && rowIndex != null ? { field, rowIndex } : undefined;
      };
    }

    // Same field order as the series (see `cartesianSeriesFields`), so the
    // hovered item's `seriesIndex` selects its source field and `dataIndex` its
    // row — the tooltip footer reads that field's data links / labels.
    const fields = cartesianSeriesFields(ctx);
    // On a time axis, a numeric "Connect null values" leaves null rows out of a line series, so
    // each series maps its `dataIndex` back to the frame row (see `getDrawnRows`).
    const drawnRows = hasXYSeries(ctx) ? cartesianDrawnRows(ctx) : undefined;
    return (item) => {
      if (item.seriesIndex == null) {
        return undefined;
      }
      const field = fields[item.seriesIndex];
      const dataIndex = item.dataIndex ?? 0;
      const rowIndex = drawnRows?.[item.seriesIndex]?.[dataIndex] ?? dataIndex;
      return field ? { field, rowIndex } : undefined;
    };
  },

  getHoverPoints(ctx: CartesianContext) {
    const seriesType = ctx.seriesType;
    // Only the time option draws `[time, value]` series in time order, which the proximity search needs.
    // A point on a number x axis keeps the hit test of ECharts: the point below the pointer, as core XY chart.
    if (isHistogramPanel(ctx) || !isCartesianSingleValueSeriesType(seriesType) || !framesHaveTimeField(ctx.frames)) {
      return undefined;
    }
    return timeSeriesHoverPoints({ ...ctx, seriesType, frames: cartesianTimeFrames(ctx) });
  },

  getSyncedTooltip(ctx: CartesianContext) {
    const seriesType = ctx.seriesType;
    if (isHistogramPanel(ctx) || !isCartesianSingleValueSeriesType(seriesType) || !framesHaveTimeField(ctx.frames)) {
      return undefined;
    }
    return buildSyncedSeriesTooltip(() => ({
      series: timeSeriesSyncedSeries({ ...ctx, seriesType, frames: cartesianTimeFrames(ctx) }),
      resolveValueFormatter: cartesianChartModule.getTooltipValueFormatter?.(ctx) ?? (() => ctx.formatValue),
      resolveField: cartesianChartModule.getTooltipFieldResolver?.(ctx),
      rowOptions: { sort: ctx.options.tooltip?.sort, hideZeros: ctx.options.tooltip?.hideZeros },
      timeZone: ctx.timeZone,
    }));
  },

  // The All rows on a time axis. ECharts lists only the series with a point at the nearest time, and core lists each
  // series at its own nearest point.
  getPointerTooltip(ctx: CartesianContext) {
    const tooltip =
      ctx.options.tooltip?.mode === TooltipDisplayMode.Multi ? cartesianChartModule.getSyncedTooltip?.(ctx) : undefined;
    return tooltip && ((time, _y, timeToX) => tooltip(time, timeToX));
  },

  getTooltipOption(ctx: CartesianContext) {
    return cartesianChartModule.getPointerTooltip?.(ctx) && getPointerTooltipOption();
  },

  getOutsideDataRange(ctx: CartesianContext) {
    const seriesType = ctx.seriesType;
    if (isHistogramPanel(ctx)) {
      return undefined;
    }
    const spans = isMultiValueSeriesType(seriesType) ? multiValueSpans({ ...ctx, seriesType }) : timeSeriesSpans(ctx);
    return findOutsideDataRange(spans, ctx.timeRange);
  },

  getNavPoints(ctx: CartesianContext, plot) {
    const seriesType = ctx.seriesType;
    // The same paths as `buildOption`. A histogram draws custom shapes, so it has no navigation.
    if (isHistogramPanel(ctx) || !isCartesianSingleValueSeriesType(seriesType)) {
      return undefined;
    }
    if (hasXYSeries(ctx)) {
      const series = timeSeriesHoverPoints({ ...ctx, seriesType, frames: cartesianTimeFrames(ctx) });
      return { series, horizontal: false };
    }
    return { series: categoryPoints({ ...ctx, seriesType }), horizontal: isHorizontalCategory(ctx, plot) };
  },

  getTooltipDimensions(ctx) {
    // Labels follow each series' own ECharts data order, not the Grafana field
    // order: candlestick is emitted `[open, close, low, high]` (see
    // `multiValueCartesian`), which is not the OHLC order its field names use.
    if (ctx.seriesType === 'candlestick') {
      return ['Open', 'Close', 'Low', 'High'];
    }
    if (ctx.seriesType === 'boxplot') {
      // The whiskers of a calculated box stop before the outliers, so they are not the min and the max.
      const calculated = resolveMultiValueSources({ ...ctx, seriesType: ctx.seriesType })[0]?.stats != null;
      return calculated
        ? ['Lower whisker', 'Q1', 'Median', 'Q3', 'Upper whisker']
        : ['Min', 'Q1', 'Median', 'Q3', 'Max'];
    }
    return undefined;
  },

  buildOption(
    ctx: CartesianContext,
    parts
  ): EChartCartesianSeriesOption | EChartMultiValueCartesianSeriesOption | null {
    // @todo gate invalid frames and always throw in internal methods

    const seriesType = ctx.seriesType;

    if (isHistogramPanel(ctx)) {
      return buildHistogramChartOption(ctx, parts);
    }

    if (isMultiValueSeriesType(seriesType)) {
      // @todo this is a unnecessary spread to get typescript playing nicely, I guess we need narrowing methods for context as well to avoid this
      return buildMultiValueOption({ ...ctx, seriesType }, parts);
    }

    if (isCartesianSingleValueSeriesType(ctx.seriesType)) {
      return hasXYSeries(ctx)
        ? buildTimeOption({ ...ctx, seriesType }, parts)
        : buildCategoryOption({ ...ctx, seriesType }, parts);
    }

    throw new Error(`Invalid series type: ${ctx.seriesType}`);
  },

  /** The series with the name of the legend row. A series that the legend hides gives none. */
  getLegendHighlightTargets(ctx, label) {
    return getDrawnLegendLabels(ctx).has(label) ? [{ seriesName: label }] : [];
  },

  buildLegendItems(ctx, calcs) {
    if (isHistogramPanel(ctx)) {
      return buildHistogramLegendItems(ctx, calcs);
    }
    const seriesType = ctx.seriesType;
    if (isMultiValueSeriesType(seriesType)) {
      return buildMultiValueCartesianLegendItems({ ...ctx, seriesType });
    }
    if (!hasXYSeries(ctx)) {
      return buildCategoryCartesianLegendItems(ctx.frames, ctx.theme, calcs, ctx.fieldConfig, ctx.timeZone);
    }
    // One set of frames for the legend and the percent fields: the set holds the fields by identity.
    const frames = cartesianTimeFrames(ctx);
    const { percentFields } = getBarFieldSets(collectTimeSeriesFields(frames), ctx, true);
    // On a number x axis, a field that an override hides from the viz is not a series, as core XY chart.
    const unlistHidden = !framesHaveTimeField(frames) && !ctx.options.legendListsHiddenFields;
    return buildTimeSeriesLegendItems(
      frames,
      ctx.theme,
      calcs,
      ctx.fieldConfig,
      ctx.timeZone,
      percentFields,
      ctx.seriesNames,
      unlistHidden
    );
  },
};
