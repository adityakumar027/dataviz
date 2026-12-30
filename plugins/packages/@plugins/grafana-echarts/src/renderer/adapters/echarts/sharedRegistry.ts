// The shared npm renderer resolves chart options synchronously after ReadyPanel loads.
import type { SeriesType } from 'editor/types';
import type { ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { type ModuleFamily, moduleFamily } from 'lib/echarts/charts/moduleFamily';
import { seriesByFamily } from 'lib/echarts/charts/seriesByFamily';
import type { ChartModule } from 'lib/echarts/charts/types';
import { loadFamily as registerFamily } from '../../../lib/echarts/loadFamily';

export { supportedChartSeriesTypes } from 'lib/echarts/charts/seriesByFamily';

const loaders = {
  cartesian: async () => (await import('lib/echarts/charts/cartesian')).cartesianChartModule,
  heatmap: async () => (await import('lib/echarts/charts/heatmap')).heatmapChartModule,
  multivariate: async () => (await import('lib/echarts/charts/multivariate')).multivariateChartModule,
  'part-to-whole': async () => (await import('lib/echarts/charts/pie')).partToWholeChartModule,
  gauge: async () => (await import('lib/echarts/charts/gauge')).gaugeChartModule,
  hierarchy: async () => (await import('lib/echarts/charts/hierarchy')).hierarchyChartModule,
  relations: async () => (await import('lib/echarts/relations/chartModule')).relationsChartModule,
  stream: async () => (await import('lib/echarts/charts/stream')).streamChartModule,
  timeline: async () => (await import('lib/echarts/charts/timeline')).timelineChartModule,
  geo: async () => (await import('lib/echarts/charts/geo')).geoChartModule,
  stat: async () => (await import('lib/echarts/charts/stat')).statChartModule,
} satisfies Record<ModuleFamily, () => Promise<ChartModule>>;

const modules = new Map<SeriesType, ChartModule>();

export async function loadFamily(family: ChartFamily) {
  const key = moduleFamily[family];
  const [chart] = await Promise.all([loaders[key](), registerFamily(family)]);
  for (const type of seriesByFamily[key]) {
    modules.set(type, chart);
  }
}

export function resolveChartModule(type: SeriesType) {
  const chart = modules.get(type);
  if (!chart) {
    throw new Error(`Chart module not loaded for ${type}`);
  }
  return chart;
}
