import { type AbsoluteTimeRange, getDisplayProcessor, type TimeRange } from '@grafana/data';
import { TooltipDisplayMode } from '@grafana/schema';
import { type VizLegendItem } from '@grafana/ui';
import { debug, LOG_LEVELS } from 'development';
import { type VisualMapComponentOption } from 'echarts/types/dist/shared';
import type { TimeAxisBaseOption } from 'echarts/types/src/coord/axisCommonTypes';
import {
  type CartesianAxisOption,
  type XAXisOption,
  type YAXisOption,
} from 'echarts/types/src/coord/cartesian/AxisModel';
import { frameHasCartesianOverride } from 'editor/series';
import { type HeatmapSeriesType } from 'editor/types';
import { type CartesianYAxes } from 'lib/echarts/axes/types';
import { buildCartesianYAxes, getAxisGridSpacing } from 'lib/echarts/axes/yAxes';
import {
  type BinnedHeatmapData,
  type BinnedHeatmapRowsScale,
  frameToBinnedHeatmap,
} from 'lib/echarts/converters/binnedHeatmap';
import { placeHeatmapExemplars } from 'lib/echarts/converters/binnedHeatmapExemplars';
import { collectTimeSeriesFields } from 'lib/echarts/converters/frames';
import { timeSeriesSpans, timeSeriesToEChartsOption } from 'lib/echarts/converters/timeSeries';
import { getHeatmapGrid } from 'lib/echarts/grid/grid';
import {
  type BinnedHeatmapYAxisLayout,
  getBinnedHeatmapSeries,
  getBinnedHeatmapVisualMap,
  getBinnedHeatmapYAxis,
  getBinnedHeatmapYAxisLayout,
  getBinnedHeatmapYFormatter,
} from 'lib/echarts/options/binnedHeatmap';
import { HEATMAP_EXEMPLAR_COLOR_DEFAULT, HEATMAP_LARGE_THRESHOLD } from 'lib/echarts/options/constants';
import { buildExemplarMarkerSeries } from 'lib/echarts/options/exemplarMarkers';
import { getHeatmapColorAt, getHeatmapColorScale } from 'lib/echarts/options/heatmapVisualMap';
import { getLargeBinnedHeatmapSeries } from 'lib/echarts/options/largeBinnedHeatmap';
import { getValueFormatter } from 'lib/echarts/style';
import { type BrushSelection } from 'lib/echarts/timeBrush';
import { buildBinnedHeatmapSyncedTooltip } from 'lib/echarts/tooltip/binnedHeatmap';
import { buildExemplarTooltipModel } from 'lib/echarts/tooltip/exemplar';
import { type BinnedHeatmapTooltipContext, type SyncedTooltip } from 'lib/echarts/tooltip/types';
import {
  cartesianTimeDefaultOptions,
  getCartesianAxisStyle,
  getTimeAxisBounds,
  mergeAxisStyle,
} from 'lib/echarts/options/cartesian';
import { buildTimeSeriesLegendItems } from 'lib/echarts/options/legendItems';
import { readExemplarFrame } from 'lib/grafana/exemplars';
import { getDefaultShortValueFieldConfig } from 'lib/grafana/fields/fieldConfig';
import { calculateHeatmapFrames } from 'lib/grafana/heatmap/calculate';
import { findOutsideDataRange } from 'lib/grafana/time/outsideRange';
import { getTimeXTicks } from 'lib/echarts/axes/timeXTicks';
import { type EChartsFrame } from 'lib/grafana/types';
import { type HeatmapColorScalePlacement, type HeatmapYBucketScale, type PanelOptions } from 'types';
import { buildTimeAnnotationSeries, getAnnotationLaneMargin } from './annotations';
import {
  type BaseOptionParts,
  type ChartContext,
  type EChartBinnedHeatmapOption,
  type EChartSingleValueCartesianSeries,
} from './types';

const SELECTION_BRUSHES = { x: 'lineX', y: 'lineY', xy: 'rect' } as const;
const CORE_ROW_OFFSETS: Record<string, number> = { le: 1, ge: 0, unknown: 0.5 };

/** The canvas layer of the cells and the axes in large mode. It is below the default layer. */
const LARGE_MODE_ZLEVEL = -1;

interface SplitFrames {
  overlayFrames: EChartsFrame[];
  heatmapSourceFrames: ChartContext['frames'];
  heatmap: BinnedHeatmapData | null;
}

// The split of the frames that the chart draws. The synced tooltip uses it too, so new data converts the heatmap once.
const splitCache = new WeakMap<
  ChartContext['frames'],
  { options: PanelOptions; timeRange: TimeRange; split: SplitFrames }
>();

/** A single entry in the binned heatmap composite series (custom cells + cartesian overlays). */
type BinnedHeatmapSeries = Exclude<NonNullable<EChartBinnedHeatmapOption['series']>, unknown[]>;

/**
 * The annotation lines and markers of the time x axis. A region has a line at each edge and no
 * band, as core Heatmap (`canvasRegionRendering={false}`): a band changes the cell colors.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/heatmap/HeatmapPanel.tsx
 */
const buildAnnotationSeries = (ctx: ChartContext<HeatmapSeriesType>, plotWidth: number | undefined) =>
  buildTimeAnnotationSeries(ctx, { regionOpacity: 0 }, plotWidth);

/**
 * The exemplar markers, as core Heatmap. A calculated heatmap shows them at their values, as core.
 * https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/heatmap/#exemplars
 */
const buildExemplarSeries = (ctx: ChartContext<HeatmapSeriesType>, heatmap: BinnedHeatmapData) => {
  const frame = readExemplarFrame(ctx.annotations, ctx.replaceVariables);
  if (!frame) {
    return [];
  }
  const points = placeHeatmapExemplars(heatmap, frame);
  const series = buildExemplarMarkerSeries(points, {
    color: ctx.theme.visualization.getColorByName(ctx.options.exemplars?.color ?? HEATMAP_EXEMPLAR_COLOR_DEFAULT),
    tooltip: (index) => buildExemplarTooltipModel(frame, points[index].rowIndex, ctx.theme, ctx.timeZone),
    sink: ctx.tooltipSink,
    // Not the layer of the cells in large mode, so a hover of a marker does not draw the cells again.
    zlevel: ctx.options.zLevel?.series,
  });
  return series ? [series] : [];
};

/**
 * Frames drawn as cartesian overlays (line/bar/scatter) on top of the heatmap cells, selected by the per-field override.
 */
export function getOverlayFrames(ctx: ChartContext): EChartsFrame[] {
  return ctx.frames.filter(frameHasCartesianOverride);
}

export function getOutsideHeatmapRange(ctx: ChartContext<HeatmapSeriesType>): AbsoluteTimeRange | undefined {
  const { overlayFrames, heatmap } = splitFrames(ctx);
  if (!heatmap?.xIsTime) {
    return undefined;
  }
  const { calculate } = ctx.options;
  const spans = timeSeriesSpans({ ...ctx, frames: calculate ? ctx.frames : overlayFrames });
  let start = Infinity;
  let end = -Infinity;
  for (const { xStart, xEnd, value } of heatmap.cells) {
    if (calculate ? value : value != null) {
      start = Math.min(start, xStart);
      end = Math.max(end, xEnd);
    }
  }
  if (start < end) {
    spans.push([start, end]);
  }
  return findOutsideDataRange(spans, ctx.timeRange);
}

/**
 * Only the overlaid cartesian series belong in the Grafana DOM legend; the
 * binned heatmap cells are represented by the ECharts visualMap.
 */
export function buildBinnedHeatmapLegendItems(ctx: ChartContext, calcs: string[]): VizLegendItem[] {
  return buildTimeSeriesLegendItems(getOverlayFrames(ctx), ctx.theme, calcs, ctx.fieldConfig, ctx.timeZone);
}

/**
 * Build the binned heatmap option: the custom-series cell layer (interval
 * rectangles on continuous time/value axes) plus optional cartesian overlays.
 * Returns null when no heatmap frames are present (empty panel).
 */
export function buildBinnedHeatmapOption(
  ctx: ChartContext<HeatmapSeriesType>,
  { isGrafanaLegend, plotWidth, plotHeight, gridWidth }: BaseOptionParts
): EChartBinnedHeatmapOption | null {
  const { theme, options, seriesType, formatValue, timeZone } = ctx;
  const placement = options.heatmapColorScale?.placement ?? 'right';
  const { overlayFrames, heatmapSourceFrames, heatmap } = splitFrames(ctx);
  // Before the first draw, the grid width is not known. The chart width is the nearest value.
  const annotationWidth = gridWidth ?? plotWidth;
  const cartSeries = timeSeriesToEChartsOption({ ...ctx, seriesType, frames: overlayFrames }) ?? [];

  const axisStyle = getCartesianAxisStyle(theme);
  const yAxisLayout = getBinnedHeatmapYAxisLayout(options.yAxis, theme);

  if (heatmap === null) {
    debug('Binned heatmap has empty frame', LOG_LEVELS.info);
    // No heatmap source frames at all: genuinely empty panel (skip the layer).
    if (heatmapSourceFrames.length === 0) {
      return null;
    }
    // Source frames present but no cells means every series was hidden via the
    // legend (its numeric fields are stripped). Keep the axes and render an empty
    // plot (matches core Grafana), mirroring the cartesian family.
    return buildEmptyBinnedHeatmapOption(
      ctx,
      axisStyle,
      yAxisLayout,
      isGrafanaLegend,
      placement,
      plotWidth,
      annotationWidth
    );
  }

  // Overlay value axes: one per distinct unit, honoring per-field Left/Right/Hidden
  // placement (see `buildCartesianYAxes`). They default to the side across from
  // the bucket axis (`autoSide`), so they don't collide with it. A visible bucket
  // axis owns the first slot on its side, sized for its set width and its label.
  // No overlay: keep the single bucket axis object.
  const overlayAxes =
    cartSeries.length > 0
      ? buildCartesianYAxes({
          fields: collectTimeSeriesFields(overlayFrames),
          baseYAxis: cartesianTimeDefaultOptions.yAxis,
          axisStyle,
          theme,
          timeZone,
          fallbackFormatter: formatValue,
          zlevel: options.zLevel?.axis,
          autoSide: yAxisLayout.side === 'right' ? 'left' : 'right',
          initialLeftCount: yAxisLayout.side === 'left' ? 1 : 0,
          initialRightCount: yAxisLayout.side === 'right' ? 1 : 0,
          initialAxisSize: yAxisLayout.size,
        })
      : undefined;

  // Composite panel: the heatmap cell layer plus optional cartesian overlays (line/bar/scatter).
  // Overlay axes follow the bucket axis (index 0), so shift their indices by 1.
  const { visualMap, tooltip } = getCellScale(ctx, heatmap, placement);

  // shortcut: with a cartesian overlay, the cell layer keeps one element for each cell, because the All
  // tooltip of ECharts reads the value of the nearest item. Upgrade if a large heatmap with an overlay is slow.
  const large = cartSeries.length === 0 && heatmap.cells.length >= HEATMAP_LARGE_THRESHOLD;
  // In large mode, the cells and the axes are on a canvas layer below the default layer. Each hover of a cell
  // moves the axis pointer and the marker of the color scale. On the layer of the cells, each move paints all
  // cells again, which takes 60 ms at 500,000 cells. The axes go with the cells, so their split lines stay
  // below the cells.
  // https://echarts.apache.org/en/option.html#series-custom.zlevel
  const layered: PanelOptions = large
    ? { ...options, zLevel: { series: LARGE_MODE_ZLEVEL, axis: LARGE_MODE_ZLEVEL, ...options.zLevel } }
    : options;
  const series = buildSeries(
    heatmap,
    ctx,
    layered,
    cartSeries,
    overlayAxes,
    large ? visualMap : undefined,
    tooltip,
    annotationWidth
  );
  const yAxisStyle = mergeAxisStyle<CartesianAxisOption>({}, axisStyle, yAxisLayout.axis);
  const yAxis = buildYAxisOption(heatmap, yAxisStyle, layered, overlayAxes, plotHeight);
  const grid = buildGridOption(isGrafanaLegend, options, overlayAxes, placement, yAxisLayout.space);
  const xAxis = buildXAxisOption(heatmap, ctx, axisStyle, plotWidth, large ? layered.zLevel?.axis : undefined);

  return { ...cartesianTimeDefaultOptions, grid, xAxis, yAxis, series, visualMap };
}

/** The synced tooltip of the Binned layout: the rows of the All mode for the column at the time. */
export function getBinnedHeatmapSyncedTooltip(ctx: ChartContext<HeatmapSeriesType>): SyncedTooltip {
  const { heatmap } = splitFrames(ctx);
  if (heatmap == null || !heatmap.xIsTime) {
    return () => null;
  }
  const placement = ctx.options.heatmapColorScale?.placement ?? 'right';
  return buildBinnedHeatmapSyncedTooltip(heatmap, getCellScale(ctx, heatmap, placement).tooltip);
}

function getCoreRowOffset(ctx: ChartContext): number {
  const { heatmap } = splitFrames(ctx);
  if (!heatmap?.ordinalRows) {
    return 0;
  }
  const { le, ge } = heatmap.valueField.labels ?? {};
  const layout = le != null ? 'le' : ge != null ? 'ge' : 'unknown';
  return CORE_ROW_OFFSETS[ctx.options.rowsFrame?.layout ?? layout] ?? CORE_ROW_OFFSETS[layout];
}

export function getBinnedHeatmapSelection(ctx: ChartContext): BrushSelection {
  const { selectionMode = 'x', yAxis } = ctx.options;
  return {
    brushType: SELECTION_BRUSHES[selectionMode] ?? 'lineX',
    toYRange([low, high]) {
      const offset = getCoreRowOffset(ctx);
      const [from, to] = yAxis?.reverse === true ? [high, low] : [low, high];
      return { from: from - offset, to: to - offset };
    },
  };
}

function getCellScale(
  ctx: ChartContext<HeatmapSeriesType>,
  heatmap: BinnedHeatmapData,
  placement: HeatmapColorScalePlacement
): { visualMap: VisualMapComponentOption[]; tooltip: BinnedHeatmapTooltipContext } {
  const { theme, options, formatValue, timeZone } = ctx;
  // Core's `cellValues`: a set unit or decimals replaces that of the value field.
  // https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/heatmap/fields.ts (`updateFieldDisplay`)
  const { unit, decimals } = options.cellValues ?? {};
  const cellConfig = { ...(unit && { unit }), ...(decimals != null && { decimals }) };
  const shortField = getDefaultShortValueFieldConfig(heatmap.valueField);
  const formatDisplayValue = getDisplayProcessor({
    theme,
    timeZone,
    field: { ...shortField, config: { ...shortField.config, ...cellConfig } },
  });
  const formatCellValue =
    Object.keys(cellConfig).length > 0
      ? getValueFormatter(
          { ...heatmap.valueField, display: undefined, config: { ...heatmap.valueField.config, ...cellConfig } },
          theme,
          timeZone
        )
      : formatValue;

  const visualMap = getBinnedHeatmapVisualMap({
    data: heatmap,
    theme,
    seriesIndex: 0,
    placement,
    scheme: options.heatmapColorScheme,
    color: options.color,
    formatDisplayValue,
  });
  const isSingle = (options.tooltip?.mode ?? TooltipDisplayMode.Single) === TooltipDisplayMode.Single;
  return {
    visualMap,
    tooltip: {
      theme,
      timeZone,
      formatValue: formatCellValue,
      tooltipSink: ctx.tooltipSink,
      allBuckets: options.tooltip?.mode === TooltipDisplayMode.Multi,
      formatY: getBinnedHeatmapYFormatter(options.yAxis),
      colorOf: (value) => getHeatmapColorAt(visualMap, value),
      showHistogram: isSingle && options.tooltip?.yHistogram === true,
      colorScale:
        isSingle && options.tooltip?.showColorScale === true
          ? getHeatmapColorScale(visualMap[0], {
              valueMin: heatmap.valueMin,
              valueMax: heatmap.valueMax,
              color: options.color,
            })
          : undefined,
    },
  };
}

/**
 * The binned heatmap with every series hidden: keep a time x-axis (anchored to
 * the dashboard range) and a plain value y-axis, but draw no cells, overlays, or
 * visualMap. Mirrors the empty-plot behavior of the cartesian family
 * (see `buildTimeOption`).
 */
function buildEmptyBinnedHeatmapOption(
  ctx: ChartContext<HeatmapSeriesType>,
  axisStyle: CartesianAxisOption | TimeAxisBaseOption,
  yAxisLayout: BinnedHeatmapYAxisLayout,
  isGrafanaLegend: boolean,
  placement: HeatmapColorScalePlacement,
  plotWidth: number | undefined,
  annotationWidth: number | undefined
): EChartBinnedHeatmapOption {
  const { options } = ctx;

  const xAxis = buildXAxisOption(null, ctx, axisStyle, plotWidth);
  const yAxis = mergeAxisStyle<YAXisOption>(cartesianTimeDefaultOptions.yAxis, axisStyle, {
    ...yAxisLayout.axis,
    zlevel: options.zLevel?.axis,
  });

  return {
    ...cartesianTimeDefaultOptions,
    grid: getHeatmapGrid(placement, isGrafanaLegend ? undefined : options.legend, undefined, yAxisLayout.space),
    xAxis,
    yAxis,
    series: buildAnnotationSeries(ctx, annotationWidth),
  };
}

const buildYAxisOption = (
  heatmap: BinnedHeatmapData,
  axisStyle: CartesianAxisOption | TimeAxisBaseOption,
  options: PanelOptions,
  overlayAxes: CartesianYAxes | undefined,
  plotHeight: number | undefined
) => {
  // Primary y-axis (index 0): the bucket scale the heatmap cells are drawn against.
  const bucketYAxis = mergeAxisStyle<YAXisOption>(cartesianTimeDefaultOptions.yAxis, axisStyle, {
    min: heatmap.yMin,
    max: heatmap.yMax,
    zlevel: options.zLevel?.axis,
    ...getBinnedHeatmapYAxis(heatmap, options.yAxis, plotHeight),
  });

  // https://echarts.apache.org/en/option.html#yAxis
  const yAxis: YAXisOption | YAXisOption[] = overlayAxes ? [bucketYAxis, ...overlayAxes.yAxis] : bucketYAxis;
  return yAxis;
};

/** The x axis. With no heatmap (each series is hidden), it is the time axis. */
const buildXAxisOption = (
  heatmap: BinnedHeatmapData | null,
  ctx: ChartContext<HeatmapSeriesType>,
  axisStyle: CartesianAxisOption | TimeAxisBaseOption,
  plotWidth: number | undefined,
  zlevel?: number
) => {
  const xAxisIsTime = heatmap?.xIsTime ?? true;

  const getTimeAxisOptions: () => TimeAxisBaseOption = () => {
    const ticks = getTimeXTicks(ctx.timeRange, ctx.timeZone, plotWidth);
    return {
      ...getTimeAxisBounds(ctx.timeRange),
      ...ticks,
      axisLabel: { ...ticks.axisLabel, ...getAnnotationLaneMargin(ctx) },
    };
  };
  const getCategoricalAxisOption: () => CartesianAxisOption = () => ({ type: 'value' });

  const heatmapAxisExtras: CartesianAxisOption | TimeAxisBaseOption = xAxisIsTime
    ? getTimeAxisOptions()
    : getCategoricalAxisOption();

  return mergeAxisStyle<XAXisOption>(cartesianTimeDefaultOptions.xAxis, axisStyle, { ...heatmapAxisExtras, zlevel });
};

const buildGridOption = (
  isGrafanaLegend: boolean,
  options: PanelOptions,
  overlayAxes: CartesianYAxes | undefined,
  placement: HeatmapColorScalePlacement,
  yAxisSpace: BinnedHeatmapYAxisLayout['space']
) => {
  const vizLegendOptions = isGrafanaLegend ? undefined : options.legend;
  const extraAxisSpacing = overlayAxes ? getAxisGridSpacing(overlayAxes) : undefined;

  return getHeatmapGrid(placement, vizLegendOptions, extraAxisSpacing, yAxisSpace);
};

const buildSeries = (
  heatmap: BinnedHeatmapData,
  ctx: ChartContext<HeatmapSeriesType>,
  options: PanelOptions,
  cartSeries: EChartSingleValueCartesianSeries[],
  overlayAxes: CartesianYAxes | undefined,
  /** The color scale, when the cell layer draws in large mode. */
  largeModeScale: VisualMapComponentOption[] | undefined,
  tooltipCtx: BinnedHeatmapTooltipContext,
  annotationWidth: number | undefined
) => {
  const series: BinnedHeatmapSeries[] = [];
  series.push(
    largeModeScale
      ? getLargeBinnedHeatmapSeries(heatmap, largeModeScale, tooltipCtx, options.zLevel?.series, options.cellGap)
      : getBinnedHeatmapSeries(heatmap, tooltipCtx, 0, options.zLevel?.series, { cellGap: options.cellGap })
  );
  cartSeries.forEach((cartesian, i) => {
    // Overlay series never animate, even when the panel opts in via
    // `animation.enabled`: a series-level `animation` overrides the panel-level
    // flag, and that is deliberate here. The overlay exists to annotate the cells
    // beneath it, so animating it independently of the cell layer reads as two
    // layers disagreeing for the length of the transition. Called out as an
    // exception in docs/performance.md.
    // https://echarts.apache.org/en/option.html#series-line.animation
    series.push({ ...cartesian, animation: false, yAxisIndex: (overlayAxes?.seriesYAxisIndex[i] ?? 0) + 1 });
  });
  // The exemplar and annotation series go last, so the index of the cells and of each overlay series does not
  // change. The annotation lines draw over the markers, as core.
  if (heatmap.xIsTime) {
    series.push(...buildExemplarSeries(ctx, heatmap), ...buildAnnotationSeries(ctx, annotationWidth));
  }
  return series;
};

/** Core's `rowsFrame.yBucketScale` (unset means auto) as the converter's rows scale. */
function toRowsScale(scale: HeatmapYBucketScale | undefined): BinnedHeatmapRowsScale {
  if (scale?.type === 'log') {
    return { type: 'log', log: scale.log ?? 2 };
  }
  return scale?.type === 'linear' ? { type: 'linear' } : { type: 'auto' };
}

/**
 * Split the panel's frames into the heatmap cell layer and an optional cartesian
 * overlay. The split is driven entirely by the per-field override: an overlay
 * frame is drawn on top of the cells, while every other frame feeds the heatmap
 * layer.
 */
function splitFrames(ctx: ChartContext): SplitFrames {
  const cached = splitCache.get(ctx.frames);
  if (cached?.options === ctx.options && cached.timeRange === ctx.timeRange) {
    return cached.split;
  }
  const overlayFrames = getOverlayFrames(ctx);
  const heatmapSourceFrames = ctx.frames.filter((frame) => !frameHasCartesianOverride(frame));

  // "Calculate from data" bins raw series with core's own transformer. Without
  // a host transformer, the raw frames are drawn as rows.
  const calculated = ctx.options.calculate
    ? calculateHeatmapFrames(heatmapSourceFrames, ctx.options.calculation, ctx.timeRange)
    : undefined;

  // returns null when there are no frames, otherwise throw
  const heatmap = frameToBinnedHeatmap(calculated ?? heatmapSourceFrames, ctx.frames, {
    filter: ctx.options.filterValues,
    rowsScale: toRowsScale(ctx.options.rowsFrame?.yBucketScale),
    valueName: ctx.options.rowsFrame?.value,
  });

  const split = { overlayFrames, heatmapSourceFrames, heatmap };
  splitCache.set(ctx.frames, { options: ctx.options, timeRange: ctx.timeRange, split });
  return split;
}
