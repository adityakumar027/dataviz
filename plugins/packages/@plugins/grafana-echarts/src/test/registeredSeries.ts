import { ComponentModel } from 'echarts/core';

// ECharts exposes getClass at runtime. The typed hasClass only checks the
// main type, so it returns true for every series once any series is present.
export function registeredSeries(name: string) {
  if (!('getClass' in ComponentModel) || typeof ComponentModel.getClass !== 'function') {
    throw new Error('ECharts model registry unavailable');
  }
  return ComponentModel.getClass('series', name);
}
