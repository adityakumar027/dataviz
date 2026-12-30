import { graphic, helper, registerUpdateLifecycle, use } from 'echarts/core';

import { initializeECharts, type EChartsExtension, type EChartsModules } from './extensions/initializeECharts';
import { defaultExtensions, defaultModules } from './extensions/shared';

const core = { graphic, helper, registerUpdateLifecycle, use };
initializeECharts(core, defaultModules, defaultExtensions);

// https://echarts.apache.org/handbook/en/basics/import
export function registerFamily(modules: EChartsModules, extensions: EChartsExtension[] = []) {
  initializeECharts(core, modules, extensions);
}

// `init` creates a chart instance bound to a DOM node. This module is imported
// statically by Panel.tsx, which is itself React.lazy-loaded (see
// lib/components/LazyPanel), so the registered ECharts bundle becomes a shared
// async chunk across the nested panels rather than being duplicated into each
// panel's entry.
export { init } from 'echarts/core';
export type { EChartsType } from 'echarts/core';

// Recovers the instance bound to a DOM node by `init`. Used by tests to gate on
// instance lifecycle events (e.g. 'finished') without threading the instance out
// of Panel. https://echarts.apache.org/en/api.html#echarts.getInstanceByDom
export { getInstanceByDom } from 'echarts/core';
