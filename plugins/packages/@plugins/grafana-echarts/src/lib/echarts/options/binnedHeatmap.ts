import { formattedValueToString, getValueFormat, type GrafanaTheme2 } from '@grafana/data';
import { AxisPlacement } from '@grafana/schema';
import { type CustomSeriesOption, type CustomSeriesRenderItem } from 'echarts';
import type { TimeAxisBaseOption } from 'echarts/types/src/coord/axisCommonTypes';
import type { CartesianAxisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { type ZRRectLike } from 'echarts/types/src/util/types';
import { AXIS_NAME_SPACE, AXIS_OFFSET_STEP } from 'lib/echarts/axes/yAxes';
import {
  type BinnedHeatmapCell,
  type BinnedHeatmapData,
  formatBucketBound,
  logCeilExponent,
  logFloorExponent,
} from 'lib/echarts/converters/binnedHeatmap';
import { DEFAULT_GRID_PADDING, LEFT_GRID_PADDING } from 'lib/echarts/grid/grid';
import { AXIS_FONT_SIZE } from 'lib/echarts/options/base';
import { HEATMAP_VALUE_DIM } from 'lib/echarts/options/constants';
import {
  getHeatmapColorScaleLegend,
  type HeatmapColorScaleLegend,
  type HeatmapVisualMapParams,
} from 'lib/echarts/options/heatmapVisualMap';
import { isRect } from 'lib/echarts/options/narrowing';
import { buildBinnedHeatmapTooltipModel } from 'lib/echarts/tooltip/binnedHeatmap';
import { seriesTooltip } from 'lib/echarts/tooltip/option';
import { type BinnedHeatmapTooltipContext, type TooltipSource } from 'lib/echarts/tooltip/types';
import { type CoreHeatmapOptions } from 'types';

/**
 * Custom tick/label/grid-line placement for the heatmap bucket (Y) axis so the
 * axis reads as discrete buckets rather than an evenly-spaced numeric scale.
 *
 * ECharts auto-picks "nice" numeric ticks on a value axis (e.g. 0, 5, 10, ...),
 * which land between bucket bounds. Instead we pin:
 * - split lines to every bucket boundary (so each row is fenced off), and
 * - labels to each bucket's upper edge (`le`/numeric bounds), lower edge (`ge`
 *   rows) or midpoint (ordinal rows labelled by name), formatted from the bucket's own label.
 *   A label that overlaps another label is not drawn.
 *
 * Uses ECharts `customValues` (value-axis support added in 5.5), so it requires
 * ECharts >= 5.5 (the plugin ships 6.x).
 */
export function getBinnedHeatmapBucketAxis(
  data: BinnedHeatmapData,
  formatLabel: (label: string) => string = (label) => label
): CartesianAxisOption | TimeAxisBaseOption {
  const rawBuckets = data.yBuckets;
  if (rawBuckets.length === 0) {
    return {};
  }

  const labelByValue = new Map<number, string>();
  const [first] = rawBuckets;
  if (data.yLabelPlacement === 'center') {
    for (const bucket of rawBuckets) {
      labelByValue.set((bucket.start + bucket.end) / 2, bucket.label);
    }
  } else if (data.yLabelPlacement === 'lowerBound') {
    for (const bucket of rawBuckets) {
      labelByValue.set(bucket.start, bucket.label);
    }
  } else {
    // Label the bottom edge of the first bucket too, so the axis isn't missing
    // its lower bound (e.g. the leading "0" of a Prometheus histogram).
    const lowest = Number(first.boundLabels?.[0] ?? first.start);
    if (!first.isName && !Number.isNaN(lowest)) {
      labelByValue.set(first.start, formatBucketBound(lowest));
    }
    for (const bucket of rawBuckets) {
      labelByValue.set(bucket.end, bucket.label);
    }
  }

  const labelValues = Array.from(labelByValue.keys()).sort((a, b) => a - b);
  const labels = labelValues.map((value) => formatLabel(labelByValue.get(value) ?? ''));
  const widest = labels.reduce((a, b) => (b.length > a.length ? b : a), '');
  const tickValues =
    data.yLabelPlacement === 'center' ? labelValues : [first.start, ...rawBuckets.map((bucket) => bucket.end)];

  return {
    axisLabel: {
      customValues: labelValues,
      // An axis can have more bucket bounds than the labels that fit. ECharts
      // does not draw a label that overlaps another label. The first and the
      // last label show if both fit (`registerAxisEndLabels`), so the axis
      // keeps its bounds. The grid lines stay.
      // https://echarts.apache.org/en/option.html#yAxis.axisLabel.hideOverlap
      // https://echarts.apache.org/en/option.html#yAxis.axisLabel.showMinLabel
      hideOverlap: true,
      showMinLabel: true,
      showMaxLabel: true,
      // Only `customValues` are drawn. `grid.containLabel` measures the axis
      // with its default ticks instead, so those get the widest label to
      // reserve enough room.
      formatter: (value: number) => {
        const label = labelByValue.get(Number(value));
        return label == null ? widest : formatLabel(label);
      },
    },
    axisTick: { customValues: tickValues },
    // Do not set `breaks` from the buckets. An axis break collapses its range, and the
    // buckets fill the full axis, so the cells shrink to one line.
    // https://echarts.apache.org/en/option.html#yAxis.breaks
  };
}

/** Smallest distance between two Y tick labels, in pixels. */
const LOG_TICK_MIN_SPACING = 36;
/** Largest number of Y ticks when the plot height is not known. */
const LOG_TICK_DEFAULT_COUNT = 8;

/**
 * The exponents of the ticks of a log axis that goes from `loExp` to `hiExp`.
 * The ticks are at an equal distance: each exponent is a multiple of one step.
 * The step is the smallest that keeps the labels `LOG_TICK_MIN_SPACING` apart,
 * so a base 2 axis of 17 magnitudes in a 370 px plot has a tick for each second
 * power of 2, as in core.
 */
export function logTickExponents(loExp: number, hiExp: number, plotHeight?: number): number[] {
  const maxTicks = plotHeight ? Math.max(2, Math.floor(plotHeight / LOG_TICK_MIN_SPACING)) : LOG_TICK_DEFAULT_COUNT;
  const step = Math.max(1, Math.ceil((hiExp - loExp) / maxTicks));
  const exponents: number[] = [];
  for (let e = Math.ceil(loExp / step) * step; e <= hiExp; e += step) {
    exponents.push(e);
  }
  return exponents;
}

/** Parse a core axis bound, which dashboards store as a number or a string. */
function parseBound(value: number | string | undefined): number | undefined {
  if (value == null || value === '') {
    return undefined;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

/**
 * The Y axis of the cell layer, from the data's Y scale and core's `yAxis`
 * options (unit, decimals, min, max, reverse).
 *
 * - `buckets`: one label per bucket bound (see {@link getBinnedHeatmapBucketAxis}).
 *   Numeric labels take the unit. On ordinal rows (`data.ordinalRows`) `yAxis.min` and
 *   `yAxis.max` are ignored, as core's Heatmap ignores them there: the converter puts
 *   row r at r to r + 1, so a bound names a row rather than a value, and a bound cut the
 *   lowest buckets or squeezed the rows into part of the plot. Rows that sit at real
 *   numbers, on a linear or log bucket scale, keep the bounds.
 * - `linear`: a plain value axis with auto ticks, as for the many uniform
 *   buckets of a calculated heatmap.
 * - `log`: a log axis with ticks at an equal distance. `plotHeight` sets how
 *   many ticks fit (see {@link logTickExponents}).
 *
 * See https://echarts.apache.org/en/option.html#yAxis.type and
 * https://echarts.apache.org/en/option.html#yAxis.inverse
 */
export function getBinnedHeatmapYAxis(
  data: BinnedHeatmapData,
  yAxis: CoreHeatmapOptions['yAxis'],
  plotHeight?: number
): CartesianAxisOption | TimeAxisBaseOption {
  const unit = yAxis?.unit;
  const decimals = yAxis?.decimals;
  const format = getValueFormat(unit || 'short');
  const formatNumber = (value: number) => formattedValueToString(format(value, decimals));
  const inverse = yAxis?.reverse === true;
  // Only set bounds replace the data range.
  const explicit: { min?: number; max?: number } = {};
  const min = parseBound(yAxis?.min);
  const max = parseBound(yAxis?.max);
  if (min != null) {
    explicit.min = min;
  }
  if (max != null) {
    explicit.max = max;
  }
  // A log tick is a power, and `10 ** -4` is 0.00009999999999999999 in some Node
  // versions and 0.0001 in others. 12 significant digits remove that difference
  // from the labels, and from the label width that ECharts measures.
  const axisLabel = { formatter: (value: number) => formatNumber(Number(value.toPrecision(12))) };

  // A linear scale takes ECharts' auto range unless set, like core's uPlot
  // scale; `undefined` replaces the data range the caller sets. A log range
  // snaps out to whole magnitudes of the set or data range, as in core.
  const scale = data.yScale;
  if (scale?.type === 'log') {
    const lo = explicit.min ?? data.yMin;
    const hi = explicit.max ?? data.yMax;
    const loExp = lo > 0 ? logFloorExponent(lo, scale.log) : undefined;
    const hiExp = hi > 0 ? logCeilExponent(hi, scale.log) : undefined;
    const ticks =
      loExp != null && hiExp != null
        ? logTickExponents(loExp, hiExp, plotHeight).map((e) => scale.log ** e)
        : undefined;
    return {
      type: 'log',
      logBase: scale.log,
      inverse,
      // ECharts picks log ticks at different distances, so the ticks are set here.
      // https://echarts.apache.org/en/option.html#yAxis.axisLabel.customValues
      axisLabel: ticks ? { ...axisLabel, customValues: ticks } : axisLabel,
      ...(ticks ? { axisTick: { customValues: ticks } } : {}),
      min: loExp != null ? scale.log ** loExp : undefined,
      max: hiExp != null ? scale.log ** hiExp : undefined,
    };
  }
  if (scale?.type === 'linear') {
    return { type: 'value', inverse, axisLabel, min: explicit.min, max: explicit.max };
  }

  const formatLabel =
    unit || decimals != null
      ? (label: string) => {
          const num = Number(label);
          return label !== '' && Number.isFinite(num) ? formatNumber(num) : label;
        }
      : undefined;
  return { ...getBinnedHeatmapBucketAxis(data, formatLabel), inverse, ...(data.ordinalRows ? {} : explicit) };
}

const AXIS_LABEL_MARGIN = 8;
const AXIS_NAME_GAP = 8;

export interface BinnedHeatmapYAxisLayout {
  side: 'left' | 'right' | 'hidden';
  axis: CartesianAxisOption;
  space: { left: number; right: number };
  /** Space (px) of the axis and its label. An overlay axis on the same side starts after it. */
  size: number;
}

export function getBinnedHeatmapYAxisLayout(
  yAxis: CoreHeatmapOptions['yAxis'],
  theme: GrafanaTheme2
): BinnedHeatmapYAxisLayout {
  if (yAxis?.axisPlacement === AxisPlacement.Hidden) {
    return {
      side: 'hidden',
      axis: { axisLabel: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
      space: { left: DEFAULT_GRID_PADDING, right: 0 },
      size: 0,
    };
  }
  const side = yAxis?.axisPlacement === AxisPlacement.Right ? 'right' : 'left';
  const width = yAxis?.axisWidth != null && yAxis.axisWidth > 0 ? yAxis.axisWidth : undefined;
  const name = yAxis?.axisLabel || undefined;
  const nameSpace = name ? AXIS_NAME_SPACE + (width != null ? 0 : AXIS_NAME_GAP) : 0;
  const space = (width != null || side === 'right' ? 0 : LEFT_GRID_PADDING) + nameSpace;
  const axis: CartesianAxisOption = {
    ...(side === 'right' ? { position: 'right' } : {}),
    ...(width != null
      ? {
          axisLabel: {
            margin: Math.min(AXIS_LABEL_MARGIN, width - 1),
            width: Math.max(1, width - AXIS_LABEL_MARGIN),
            overflow: 'truncate',
            lineHeight: AXIS_FONT_SIZE,
          },
        }
      : {}),
    ...(name
      ? {
          name,
          nameLocation: 'middle',
          nameGap: width != null ? width + AXIS_NAME_GAP : AXIS_LABEL_MARGIN,
          nameMoveOverlap: width == null,
          nameRotate: side === 'left' ? 90 : -90,
          nameTextStyle: {
            color: theme.colors.text.primary,
            fontFamily: theme.typography.fontFamily,
            fontSize: AXIS_FONT_SIZE,
            textMargin: AXIS_NAME_GAP,
          },
        }
      : {}),
  };
  return {
    side,
    axis,
    space: side === 'left' ? { left: space, right: 0 } : { left: DEFAULT_GRID_PADDING, right: space },
    // The size of an Auto width is not known here, so the axis takes one slot.
    size: (width ?? AXIS_OFFSET_STEP) + nameSpace,
  };
}

/**
 * Formats a bucket bound for the tooltip with core's `yAxis` unit and decimals. A number always gets the
 * format. The label of an ordinal bucket gets it only when a unit or the decimals are set, as on the axis.
 * As in the core tooltip, a number with no unit has no short form: 5000, and not 5 K as on the axis.
 */
export function getBinnedHeatmapYFormatter(yAxis: CoreHeatmapOptions['yAxis']): (bound: number | string) => string {
  const format = getValueFormat(yAxis?.unit || 'none');
  const formatNumber = (value: number) => formattedValueToString(format(value, yAxis?.decimals));
  const formatsLabels = Boolean(yAxis?.unit) || yAxis?.decimals != null;
  return (bound) => {
    if (typeof bound === 'number') {
      return formatNumber(bound);
    }
    const num = Number(bound);
    return formatsLabels && bound !== '' && Number.isFinite(num) ? formatNumber(num) : bound;
  };
}

/**
 * Encode cells as `[xStart, yStart, xEnd, yEnd, value]` tuples. The custom
 * series `renderItem` reads the two corners to size each rect; the value dim
 * ({@link HEATMAP_VALUE_DIM}) is what the visualMap maps to a color. ECharts
 * passes this same tuple back as the tooltip hover param's `value`.
 * See https://echarts.apache.org/en/option.html#series-custom.data
 */
export function encodeBinnedHeatmapData(cells: BinnedHeatmapCell[]): Array<Array<number | null>> {
  return cells.map((cell) => [cell.xStart, cell.yStart, cell.xEnd, cell.yEnd, cell.value]);
}

/**
 * Intersect two rectangles, returning undefined when they don't overlap.
 * Ported from ECharts' `graphic.clipRectByRect` so the option code (heatmap, timeline) has
 * no ECharts runtime import (letting ECharts load as a shared async chunk).
 * https://github.com/apache/echarts/blob/master/src/util/graphic.ts
 */
export function clipRectByRect(target: ZRRectLike, clip: ZRRectLike): ZRRectLike | undefined {
  const x = Math.max(target.x, clip.x);
  const x2 = Math.min(target.x + target.width, clip.x + clip.width);
  const y = Math.max(target.y, clip.y);
  const y2 = Math.min(target.y + target.height, clip.y + clip.height);

  if (x2 >= x && y2 >= y) {
    return { x, y, width: x2 - x, height: y2 - y };
  }
  return undefined;
}

/**
 * The pixel rect of a cell, from the pixels of its two corners. `undefined` when the cell is out of the
 * grid rect `clip`.
 */
export function getCellRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cellGap: number,
  clip: ZRRectLike
): ZRRectLike | undefined {
  // With no gap, +0.5 closes sub-pixel seams between adjacent cells. A gap
  // shrinks each cell from its far edges; cells stay at least 1px.
  const pad = cellGap > 0 ? -cellGap : 0.5;
  const rect = {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    width: Math.max(1, Math.abs(x1 - x0) + pad),
    height: Math.max(1, Math.abs(y1 - y0) + pad),
  };
  return clipRectByRect(rect, clip);
}

/**
 * Canvas shadow applied to a cell in its emphasis (hover) state. Assignable to
 * an element's `emphasis.style` (a subset of ECharts' path style props).
 */
export interface BinnedHeatmapCellShadow {
  shadowBlur: number;
  shadowColor: string;
}

/**
 * Approximate `theme.shadows.z3` for canvas rendering. The theme's z3 is a CSS
 * box-shadow string that can't be applied to a canvas element, so we map it to a
 * fixed blur plus a theme-derived shadow color (darker/denser on dark themes).
 * Used by the cells' emphasis state so hovering the visualMap (`hoverLink`) or a
 * cell lifts the matching cells, mirroring the ECharts heatmap-cartesian example.
 */
export function getBinnedHeatmapCellEmphasisShadow(theme: GrafanaTheme2): BinnedHeatmapCellShadow {
  return {
    shadowBlur: 10,
    shadowColor: theme.isDark ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 0, 0, 0.35)',
  };
}

/**
 * Build the `renderItem` for the binned heatmap custom series: convert each
 * cell's two corners to pixels via `api.coord`, draw a rect clipped to the grid,
 * and fill it with the color the visualMap computed for this item
 * (`api.visual('color')`). Works on a continuous `time` x-axis, unlike the
 * native heatmap series.
 *
 * The returned rect carries an `emphasis.style` shadow so hovering the visualMap
 * (`hoverLink`) or an individual cell lifts the matching cells.
 * See https://echarts.apache.org/en/option.html#series-custom.renderItem
 */
export function makeBinnedHeatmapRenderItem(
  cells: BinnedHeatmapCell[],
  emphasisShadow: BinnedHeatmapCellShadow,
  cellGap = 0
): CustomSeriesRenderItem {
  return (params, api) => {
    const start = api.coord([api.value(0), api.value(1)]);
    const end = api.coord([api.value(2), api.value(3)]);

    // ECharts types `coordSys` only as `{ type }`, but on cartesian2d it also
    // carries the grid rect at runtime; narrow to our Rect to clip against it.
    if (!isRect(params.coordSys)) {
      return;
    }
    const shape = getCellRect(start[0], start[1], end[0], end[1], cellGap, params.coordSys);

    if (!shape) {
      return;
    }

    const { field, rowIndex } = cells[params.dataIndex];
    return {
      type: 'rect',
      shape,
      // Fill each cell with the color the visualMap computed for this item.
      // (`api.style()` is deprecated for custom series; set the style directly.)
      style: { fill: api.visual('color') },
      emphasis: { style: emphasisShadow },
      info: { field, rowIndex } satisfies TooltipSource,
    };
  };
}

/**
 * Build the binned heatmap custom series. `yAxisIndex` defaults to 0 (the bucket
 * axis). `zlevel` places the cells on the series canvas layer (see the panel's
 * `zLevel.series`), matching the cartesian series so layered canvas capture can
 * isolate the series draw calls.
 */
export function getBinnedHeatmapSeries(
  data: BinnedHeatmapData,
  tooltipCtx: BinnedHeatmapTooltipContext,
  yAxisIndex = 0,
  zlevel?: number,
  { cellGap }: { cellGap?: number } = {}
): CustomSeriesOption {
  return {
    name: 'Heatmap',
    type: 'custom',
    coordinateSystem: 'cartesian2d',
    yAxisIndex,
    zlevel,
    renderItem: makeBinnedHeatmapRenderItem(data.cells, getBinnedHeatmapCellEmphasisShadow(tooltipCtx.theme), cellGap),
    // Map tuple dims to axes: x spans dims [0, 2] (xStart..xEnd), y spans [1, 3]
    // (yStart..yEnd), and the tooltip reads the value dim.
    // See https://echarts.apache.org/en/option.html#series-custom.encode
    encode: { x: [0, 2], y: [1, 3], tooltip: [HEATMAP_VALUE_DIM] },
    data: encodeBinnedHeatmapData(data.cells),
    // Exclude from the toggle legend; the cell layer isn't a togglable series.
    legendHoverLink: false,
    // Per-series tooltip so a hovered cell reads like core Grafana's heatmap.
    // https://echarts.apache.org/en/option.html#series-custom.tooltip
    tooltip: seriesTooltip(buildBinnedHeatmapTooltipModel(data, tooltipCtx), tooltipCtx.tooltipSink),
  };
}

/**
 * Continuous visualMap that colors only the binned heatmap series (by
 * `seriesIndex`), mapping the cell value dim ({@link HEATMAP_VALUE_DIM}) to a
 * color. Shares its placement/sizing with the matrix layout via
 * {@link getHeatmapColorScaleLegend}; `hoverLink` highlights the cells in a hovered
 * value range (the highlight shadow lives on the series emphasis state, see
 * {@link makeBinnedHeatmapRenderItem}).
 */
export function getBinnedHeatmapColorScaleLegend({
  data,
  ...params
}: Omit<HeatmapVisualMapParams, 'valueMin' | 'valueMax' | 'dimension'> & {
  data: BinnedHeatmapData;
}): HeatmapColorScaleLegend {
  return getHeatmapColorScaleLegend({
    ...params,
    valueMin: data.valueMin,
    valueMax: data.valueMax,
    dimension: HEATMAP_VALUE_DIM,
  });
}
