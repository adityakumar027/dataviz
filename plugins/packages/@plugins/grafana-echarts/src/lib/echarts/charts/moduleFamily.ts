import type { ChartFamily } from './autoSeriesType';

export type ModuleFamily = Exclude<ChartFamily, 'status-history'>;

// Panel families that share a chart implementation also share its registration promise.
export const moduleFamily: Record<ChartFamily, ModuleFamily> = {
  cartesian: 'cartesian',
  heatmap: 'heatmap',
  timeline: 'timeline',
  'status-history': 'timeline',
  'part-to-whole': 'part-to-whole',
  multivariate: 'multivariate',
  hierarchy: 'hierarchy',
  relations: 'relations',
  geo: 'geo',
  stream: 'stream',
  gauge: 'gauge',
  stat: 'stat',
};
