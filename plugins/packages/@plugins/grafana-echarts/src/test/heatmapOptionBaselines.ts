import { type DataFrame } from '@grafana/data';
import { LegendDisplayMode } from '@grafana/schema';
import { denseCellsFrame, leRowsFrame, matrixFrame } from 'test/heatmapCanvas';
import { type PanelOptions } from 'types';

/**
 * **The canvas baseline of each Heatmap option, in each layout.**
 *
 * `heatmap-options.canvas.test.tsx` draws each `baseline` below. `heatmapOptionCoverage.test.ts` makes sure that each
 * option of the editor has an entry for the Binned and for the Matrix layout. A new option fails that test until it
 * has an entry here.
 */
export type Layout = 'binned' | 'matrix';

export type Entry =
  /**
   * A new baseline: the frame and the options that change the chart. `layer` is the canvas layer that the baseline
   * commits: the cells (no `layer`), the default layer with the color scale, or both.
   */
  | { baseline: { frame: DataFrame; options: Partial<PanelOptions>; layer?: 'default' | 'both' } }
  /** A baseline that exists in another canvas suite: the file in `src/lib/components` and the full test name. */
  | { existing: [file: string, name: string] }
  /** No baseline, and the reason. */
  | { none: string };

const CORE = 'heatmap.canvas.test.tsx';
const PARITY = 'heatmap core parity canvas';
const matrixHidden: Entry = { none: 'The Matrix layout hides this option.' };
const noDrawing: Entry = { none: 'The option changes the tooltip only. The tooltip is DOM, not canvas.' };
const legendDom: Entry = {
  none: 'The Grafana legend is DOM, not canvas, and it governs the overlay series. Only legend.showLegend changes the canvas of the cells.',
};
const hostCalculation: Entry = {
  none: 'Core Heatmap draws the buckets with the transformer of the host. Jest has no host transformer, so a baseline would pin a fake. The call with the options is in calculate.test.ts.',
};
const binnedOnly = (binned: Entry): Record<Layout, Entry> => ({ binned, matrix: matrixHidden });
const parity = (name: string): Entry => ({ existing: [CORE, `${PARITY} ${name}`] });
const legendHidden: Partial<PanelOptions> = {
  legend: { showLegend: false, displayMode: LegendDisplayMode.List, placement: 'bottom', calcs: [] },
};
const wideColorScale: Partial<PanelOptions> = { heatmapColorScale: { placement: 'right', width: '35%' } };

export const HEATMAP_OPTION_BASELINES: Record<string, Record<Layout, Entry>> = {
  heatmapLayout: {
    binned: parity('le rows Y bucket scale auto (ordinal rows)'),
    matrix: { existing: ['Panel.canvas.test.tsx', 'Panel canvas renders heatmap matrix renders'] },
  },
  heatmapColorScheme: {
    binned: parity('core scheme with few steps, reversed'),
    matrix: { baseline: { frame: matrixFrame, options: { heatmapColorScheme: 'Oranges' } } },
  },
  calculate: binnedOnly(hostCalculation),
  'calculation.xBuckets.value': binnedOnly(hostCalculation),
  'calculation.yBuckets.scale': binnedOnly(hostCalculation),
  'calculation.yBuckets.value': binnedOnly(hostCalculation),
  'rowsFrame.yBucketScale': binnedOnly(parity('le rows Y bucket scale linear')),
  'rowsFrame.layout': binnedOnly(
    parity('bucket axis labels at the lower bounds, with no label at the top edge (le rows, Bottom)')
  ),
  'yAxis.axisPlacement': binnedOnly(parity('bucket axis tick labels on the right, with an axis label')),
  'yAxis.unit': binnedOnly(parity('long unit labels on the Y axis')),
  'yAxis.decimals': binnedOnly(parity('long unit labels on the Y axis')),
  // The frame has a numeric Y axis, where the bounds are values. On `le` bucket rows, the bounds are row numbers.
  'yAxis.min': binnedOnly({ baseline: { frame: denseCellsFrame(), options: { yAxis: { min: 2 } } } }),
  'yAxis.max': binnedOnly({ baseline: { frame: denseCellsFrame(), options: { yAxis: { max: 6 } } } }),
  'yAxis.axisWidth': binnedOnly(parity('bucket axis tick labels cut at a fixed width')),
  'yAxis.axisLabel': binnedOnly(parity('bucket axis an axis label at the outer edge of a fixed width')),
  'yAxis.reverse': binnedOnly(parity('bucket axis labels at the bucket bounds, reversed')),
  'color.mode': binnedOnly(parity('opacity mode, exponential scale, fixed color range')),
  'color.fill': binnedOnly(parity('opacity mode, exponential scale, fixed color range')),
  'color.scale': binnedOnly(parity('opacity mode, exponential scale, fixed color range')),
  // The parity baseline uses the default exponent (0.5) and the data minimum, so it does not depend on these two options.
  'color.exponent': binnedOnly({
    baseline: {
      frame: leRowsFrame,
      options: { color: { mode: 'opacity', fill: 'blue', scale: 'exponential', exponent: 0.2 } },
    },
  }),
  'color.steps': binnedOnly(parity('core scheme with few steps, reversed')),
  'color.reverse': binnedOnly(parity('core scheme with few steps, reversed')),
  'color.min': binnedOnly({ baseline: { frame: leRowsFrame, options: { color: { min: 4 } } } }),
  'color.max': binnedOnly(parity('opacity mode, exponential scale, fixed color range')),
  cellGap: binnedOnly(parity('cell gap with hidden empty cells')),
  'rowsFrame.value': binnedOnly(noDrawing),
  // The unit and the decimals format the labels of the color scale, on the default layer.
  'cellValues.unit': binnedOnly({
    baseline: { frame: leRowsFrame, options: { cellValues: { unit: 'ms' } }, layer: 'default' },
  }),
  'cellValues.decimals': binnedOnly({
    baseline: { frame: leRowsFrame, options: { cellValues: { decimals: 3 } }, layer: 'default' },
  }),
  'filterValues.le': binnedOnly(parity('cell gap with hidden empty cells')),
  'filterValues.ge': binnedOnly({ baseline: { frame: leRowsFrame, options: { filterValues: { ge: 6 } } } }),
  // The default layer draws the color scale and its labels, so a lost or misplaced scale fails the baseline.
  'heatmapColorScale.placement': {
    binned: {
      baseline: { frame: leRowsFrame, options: { heatmapColorScale: { placement: 'bottom' } }, layer: 'default' },
    },
    matrix: {
      baseline: { frame: matrixFrame, options: { heatmapColorScale: { placement: 'bottom' } }, layer: 'default' },
    },
  },
  // The width moves the color scale and its labels, and the plot ends at the column, so the baseline has both layers.
  'heatmapColorScale.width': {
    binned: { baseline: { frame: leRowsFrame, options: wideColorScale, layer: 'both' } },
    matrix: { baseline: { frame: matrixFrame, options: wideColorScale, layer: 'both' } },
  },
  'legend.showLegend': {
    binned: { baseline: { frame: leRowsFrame, options: legendHidden } },
    matrix: { baseline: { frame: matrixFrame, options: legendHidden } },
  },
  ...Object.fromEntries(
    ['displayMode', 'placement', 'width', 'overflow', 'limit', 'calcs'].map((option) => [
      `legend.${option}`,
      { binned: legendDom, matrix: legendDom },
    ])
  ),
  ...Object.fromEntries(
    ['mode', 'sort', 'hideZeros', 'maxWidth', 'maxHeight'].map((option) => [
      `tooltip.${option}`,
      { binned: noDrawing, matrix: noDrawing },
    ])
  ),
  'tooltip.yHistogram': binnedOnly(noDrawing),
  'tooltip.showColorScale': binnedOnly(noDrawing),
  'annotations.multiLane': binnedOnly(parity('annotations: a point and a region in two rows, with lines and no band')),
  'annotations.clustering': binnedOnly(parity('annotations: clustering joins the two points that are near each other')),
  annotations: binnedOnly(parity('annotations: a point and a region in two rows, with lines and no band')),
  'exemplars.color': binnedOnly(parity('exemplars: markers at the bucket centers, in the exemplar color')),
};
