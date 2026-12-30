import type { ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { moduleFamily, type ModuleFamily } from 'lib/echarts/charts/moduleFamily';

const registered = new Set<ModuleFamily>();

// getComponent is synchronous. Register only the modules that the panel entry would load.
export function registerTestFamily(family: ChartFamily) {
  const name = moduleFamily[family];
  if (!registered.has(name)) {
    require(`lib/echarts/families/${name}`).register();
    registered.add(name);
  }
}
