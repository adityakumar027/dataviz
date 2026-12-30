import { resolveChartModule as eager } from 'lib/echarts/charts/registry';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { moduleFamily } from 'lib/echarts/charts/moduleFamily';
import { seriesByFamily } from 'lib/echarts/charts/seriesByFamily';
import { loadFamily, resolveChartModule } from './sharedRegistry';

it.each(Object.keys(moduleFamily) as ChartFamily[])('loads the same chart implementations for %s', async (family) => {
  await loadFamily(family);
  for (const type of seriesByFamily[moduleFamily[family]]) {
    expect(resolveChartModule(type)).toBe(eager(type));
  }
});
