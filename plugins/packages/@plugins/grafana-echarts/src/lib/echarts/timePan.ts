import { type AbsoluteTimeRange } from '@grafana/data';
import type { YAXisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { AXIS_OFFSET_STEP } from 'lib/echarts/axes/yAxes';
import { type EChartsType } from 'lib/echarts/echarts';
import { getPlotRect } from 'lib/echarts/plotArea';

// Pan of the time range with a drag of the x-axis labels, as core time panels
// (`XAxisInteractionAreaPlugin` of `@grafana/ui`, viz contract 26.1).
// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/XAxisInteractionAreaPlugin.tsx

/** A shorter drag is a click, not a pan (core `MIN_PAN_DIST`). */
export const MIN_PAN_DISTANCE = 5;

/** The height in px under the plot grid that counts as the x-axis labels. */
export const X_AXIS_LABEL_BAND = 24;

/**
 * The range after a drag of `dragPixels`, as core `calculatePanRange`: the same width, moved by the time
 * of the dragged pixels. A drag to the right shows earlier time. With `bounds`, the range stops at the ends
 * of `bounds` and keeps its width.
 */
export function panTimeRange(
  range: AbsoluteTimeRange,
  dragPixels: number,
  msPerPixel: number,
  bounds?: AbsoluteTimeRange
): AbsoluteTimeRange {
  let shift = dragPixels * msPerPixel;
  if (bounds) {
    shift = Math.min(range.from - bounds.from, Math.max(range.to - bounds.to, shift));
  }
  return { from: range.from - shift, to: range.to - shift };
}

/**
 * How a picture of the plot that shows `start` on `width` px moves to show `shown`: a scale on the x axis from
 * the left edge, then a shift in px. A pan has a scale of 1.
 */
export function rangeTransform(
  start: AbsoluteTimeRange,
  shown: AbsoluteTimeRange,
  width: number
): { scale: number; shift: number } {
  const span = shown.to - shown.from;
  return { scale: (start.to - start.from) / span, shift: ((start.from - shown.from) / span) * width };
}

/**
 * True when `[x, y]` is on the labels of the bottom x axis: under the grid, within `band` px of its bottom edge,
 * and within its width. The point is compared with the plot rectangle, so a short plot keeps the band under its
 * grid. `band` is `X_AXIS_LABEL_BAND` for one row of markers, and that plus the lane offset when multi-lane
 * markers push the labels further down (`getAnnotationLaneOffset`).
 * https://echarts.apache.org/en/api.html#echartsInstance.containPixel
 */
export function isOnXAxisLabels(chart: EChartsType, x: number, y: number, band = X_AXIS_LABEL_BAND): boolean {
  const grid = getPlotRect(chart);
  if (!grid) {
    return false;
  }
  const bottom = grid.y + grid.height;
  return x >= grid.x && x <= grid.x + grid.width && y > bottom && y <= bottom + band;
}

/**
 * The time of one pixel of the x axis, or `null` if the axis is not a time axis.
 * https://echarts.apache.org/en/api.html#echartsInstance.convertFromPixel
 */
export function msPerPixel(chart: EChartsType, x: number): number | null {
  const a: unknown = chart.convertFromPixel({ xAxisIndex: 0 }, x);
  const b: unknown = chart.convertFromPixel({ xAxisIndex: 0 }, x + 100);
  if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b) || a === b) {
    return null;
  }
  return (b - a) / 100;
}

/**
 * The index in `axes` of the y axis that has `[x, y]` on its labels, or `null`. `axes` is the y-axis list of the
 * option that the chart draws. The point is beside the plot grid, at the height of the grid. The labels of an axis
 * are the `AXIS_OFFSET_STEP` px on the side of the axis, moved out by the offset of the axis. The labels of the
 * outer axis of a side go on to the edge of the chart, because a label can be wider than the step.
 * Only a visible value or log axis on the left or the right has a pan (issue #559).
 * https://echarts.apache.org/en/api.html#echartsInstance.containPixel
 */
export function yAxisAt(chart: EChartsType, axes: YAXisOption[], x: number, y: number): number | null {
  const inGrid = (px: number) => chart.containPixel({ gridIndex: 0 }, [px, y]);
  const center = chart.getWidth() / 2;
  if (inGrid(x) || !inGrid(center)) {
    return null;
  }
  const side = x < center ? 'left' : 'right';
  const toGrid = side === 'left' ? 1 : -1;
  const onSide = (axis: YAXisOption) =>
    ((axis.type ?? 'value') === 'value' || axis.type === 'log') &&
    (axis.position ?? 'left') === side &&
    axis.axisLabel?.show !== false;
  const index = axes.findIndex((axis) => {
    if (!onSide(axis)) {
      return false;
    }
    const offset = axis.offset ?? 0;
    const near = x + toGrid * offset;
    const outer = !axes.some((other) => onSide(other) && (other.offset ?? 0) > offset);
    return !inGrid(near) && (outer || inGrid(near + toGrid * AXIS_OFFSET_STEP));
  });
  return index < 0 ? null : index;
}

/**
 * The limits of y axis `yAxisIndex` after a drag of `dragPixels`: the values at the px of `limits`, moved by
 * the drag. A drag down shows higher values. The scale of the axis converts the px, so a log axis moves in log
 * space. `null` if the axis has no value at a px.
 * https://echarts.apache.org/en/api.html#echartsInstance.convertFromPixel
 */
export function panValueLimits(
  chart: EChartsType,
  yAxisIndex: number,
  limits: { min: number; max: number },
  dragPixels: number
): { min: number; max: number } | null {
  const moved = (value: number) => {
    const px = Number(chart.convertToPixel({ yAxisIndex }, value));
    const next: unknown = chart.convertFromPixel({ yAxisIndex }, px - dragPixels);
    return typeof next === 'number' && Number.isFinite(next) ? next : null;
  };
  const min = moved(limits.min);
  const max = moved(limits.max);
  return min === null || max === null ? null : { min, max };
}
