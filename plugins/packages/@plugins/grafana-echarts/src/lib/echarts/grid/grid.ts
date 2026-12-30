import { type VizLegendOptions } from '@grafana/schema';
import { debug, LOG_LEVELS } from 'development';
import { type GridOption } from 'echarts/types/dist/shared';

const LEGEND_GRID_PADDING = 12;
export const DEFAULT_GRID_PADDING = 8;
export const LEFT_GRID_PADDING = 20;

/**
 * The height in pixels of the x axis labels and the grid padding, below and above the value axes.
 * shortcut: one fixed height, upgrade when rotated x labels need the same y ticks as core.
 */
export const X_AXIS_SPACE = 30;

export const OUTER_BOUNDS_GRID = {
  containLabel: false,
  outerBoundsMode: 'same',
  outerBoundsContain: 'all',
} as const;

// @todo need more dynamic way of reserving width for axis labels, long values keep getting truncated!
export function getCartesianGrid(
  legend?: VizLegendOptions,
  // Extra px reserved on each side for stacked (offset) axes beyond the first,
  // axis names and bar value labels; `containLabel` only accounts for the
  // innermost axis labels on each side.
  extraAxisSpacing?: { left?: number; right?: number; top?: number; bottom?: number }
): GridOption {
  const right = (legend?.placement === 'right' ? LEGEND_GRID_PADDING : 0) + (extraAxisSpacing?.right ?? 0);
  const bottom = (legend?.placement === 'bottom' ? LEGEND_GRID_PADDING : 0) + (extraAxisSpacing?.bottom ?? 0);
  const left = DEFAULT_GRID_PADDING + (extraAxisSpacing?.left ?? 0);
  const top = DEFAULT_GRID_PADDING + (extraAxisSpacing?.top ?? 0);

  // @todo outerBounds might be solution instead of using deprecated containLabel
  return { top, left, right, bottom, containLabel: true };
}

/**
 * The grid of the time cartesian chart. As the core Time series panel, it keeps all axis labels and axis names
 * (also of offset axes) inside the panel, and keeps room at the right edge for the points on the last time (#565).
 * `outerBoundsMode: 'same'` with `outerBoundsContain: 'all'` shrinks the grid to hold the axis names, which
 * `containLabel` does not do.
 * https://echarts.apache.org/en/option.html#grid.outerBoundsMode
 * https://echarts.apache.org/en/option.html#grid.outerBoundsContain
 */
export function getTimeCartesianGrid(legend: VizLegendOptions | undefined, top: number): GridOption {
  const grid = getCartesianGrid(legend, { top, right: DEFAULT_GRID_PADDING });
  return { ...grid, ...OUTER_BOUNDS_GRID };
}

/**
 * Reserve space for the visualMap color scale (eCharts native heatmap legend) on whichever side it sits.
 *
 * `extraAxisSpacing` reserves additional px for stacked (offset) overlay y-axes
 * beyond the first on each side, on top of the visualMap width, so overlay right
 * axes stay inboard of a right-placed visualMap (see `buildBinnedHeatmapOption`).
 */
export function getHeatmapGrid(
  colorScale: { right: number; bottom: number },
  legend: VizLegendOptions | undefined,
  extraAxisSpacing?: { left?: number; right?: number },
  yAxisSpace: { left: number; right: number } = { left: LEFT_GRID_PADDING, right: 0 }
): GridOption {
  const baseGrid = getCartesianGrid(legend);

  // Add some runtime checks to narrow these types
  // @todo remove before public release, but we want to leave these in to keep from mixing loose types
  if (typeof baseGrid.bottom === 'string') {
    debug('Invalid grid bottom type', LOG_LEVELS.warn, baseGrid.bottom);
    throw new Error('Invalid grid bottom type');
  }

  if (typeof baseGrid.right === 'string') {
    debug('Invalid grid right type', LOG_LEVELS.warn, baseGrid.right);
    throw new Error('Invalid grid right type');
  }

  // The visualMap reserves width on the right (its default/`right` placement),
  // height on the bottom, or nothing when hidden (`none`); overlay axis offset
  // spacing is reserved regardless so stacked right axes always fit.
  const right = (baseGrid.right ?? 16) + colorScale.right + (extraAxisSpacing?.right ?? 0) + yAxisSpace.right;
  const bottom = (baseGrid.bottom ?? 0) + colorScale.bottom;
  return {
    ...baseGrid,
    left: yAxisSpace.left + (extraAxisSpacing?.left ?? 0),
    right,
    ...(colorScale.bottom > 0 ? { bottom } : {}),
  };
}
