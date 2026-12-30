import { type PanelModel } from '@grafana/data';
import { heatmapCapability } from 'lib/grafana/panelChange/heatmap';
import { heatmapPanelChangeHandler } from './panelChange';

const panel = (options: Record<string, unknown> = {}): PanelModel => ({
  id: 1,
  type: 'grafana-echartsheatmap-panel',
  options,
  fieldConfig: { defaults: {}, overrides: [] },
});

// This suite has one case for each key of the capability file. The test of the adapter has the other values of
// each option, for example each color scheme (lib/grafana/panelChange/heatmap.test.ts).
describe('heatmapPanelChangeHandler', () => {
  it('gives the options of the adapter for core Heatmap, and does not change the field config', () => {
    const target = panel();
    const options = heatmapPanelChangeHandler(target, 'heatmap', {
      cellGap: 0,
      yAxis: { unit: 's', axisPlacement: 'left' },
      color: { mode: 'scheme', scheme: 'Turbo', steps: 64 },
      legend: { show: true, placement: 'right' },
      exemplars: { color: 'rgba(255,0,255,0.7)' },
    });
    expect(options).toEqual({
      cellGap: 0,
      yAxis: { unit: 's', axisPlacement: 'left' },
      color: { mode: 'scheme', steps: 64 },
      exemplars: { color: 'rgba(255,0,255,0.7)' },
      heatmapColorScheme: 'Turbo',
      heatmapColorScale: { placement: 'right' },
    });
    expect(target.fieldConfig).toEqual({ defaults: {}, overrides: [] });
  });

  it('keeps the options that the panel has, for example the layout of a suggestion', () => {
    const target = panel({ heatmapLayout: 'matrix', cellGap: 1, animation: { enabled: true } });
    const options = heatmapPanelChangeHandler(target, 'heatmap', { cellGap: 4 });
    expect(options).toEqual({ heatmapLayout: 'matrix', cellGap: 4, animation: { enabled: true } });
  });

  it('replaces a cached color scheme with the core scheme', () => {
    const target = panel({ heatmapColorScheme: 'turbo' });
    const options = heatmapPanelChangeHandler(target, 'heatmap', { color: { mode: 'scheme', scheme: 'Oranges' } });
    expect(options).toEqual({ color: { mode: 'scheme' }, heatmapColorScheme: 'Oranges' });
  });

  it('changes nothing for another panel type', () => {
    const target = panel({ heatmapLayout: 'matrix' });
    const options = heatmapPanelChangeHandler(target, 'timeseries', { tooltip: { mode: 'multi' }, cellGap: 3 });
    expect(options).toEqual({});
  });
});

type Options = Record<string, unknown>;

/** The options that the handler gives for core options that it copies with no change. */
const SAME = Symbol('same');

/**
 * One case for each key of capabilities/heatmap.json: the core options that set the key, and the options of
 * the ECharts Heatmap after the change. Each value is not the core default. An empty result is a dropped key.
 */
const KEY_CASES: Record<string, [core: Options, echarts: Options | typeof SAME]> = {
  calculate: [{ calculate: true }, SAME],
  calculation: [{ calculation: { xBuckets: { mode: 'size', value: '1m' } } }, SAME],
  cellGap: [{ cellGap: 4 }, SAME],
  filterValues: [{ filterValues: { le: 0.5, ge: 100 } }, SAME],
  yAxis: [{ yAxis: { unit: 's', decimals: 2, min: 0, max: 10, reverse: true } }, SAME],
  'yAxis.axisPlacement': [{ yAxis: { axisPlacement: 'right' } }, SAME],
  'yAxis.axisWidth': [{ yAxis: { axisWidth: 40 } }, SAME],
  'yAxis.axisLabel': [{ yAxis: { axisLabel: 'Latency' } }, SAME],
  rowsFrame: [{ rowsFrame: { yBucketScale: { type: 'log', log: 10 } } }, SAME],
  'rowsFrame.layout': [{ rowsFrame: { layout: 'ge' } }, SAME],
  'rowsFrame.value': [{ rowsFrame: { value: 'Requests' } }, SAME],
  color: [{ color: { mode: 'opacity', fill: 'dark-red', scale: 'linear', exponent: 0.3, min: 1, max: 50 } }, SAME],
  'color.scheme': [{ color: { scheme: 'Turbo' } }, { heatmapColorScheme: 'Turbo' }],
  'color.steps': [{ color: { steps: 8 } }, SAME],
  'color.reverse': [{ color: { reverse: true } }, SAME],
  cellValues: [{ cellValues: { unit: 'short', decimals: 1 } }, SAME],
  legend: [
    { legend: { show: true, placement: 'right', width: 220 } },
    { heatmapColorScale: { placement: 'right', width: 220 } },
  ],
  tooltip: [{ tooltip: { mode: 'multi', maxWidth: 300, maxHeight: 200 } }, SAME],
  'tooltip.yHistogram': [{ tooltip: { yHistogram: true } }, SAME],
  'tooltip.showColorScale': [{ tooltip: { showColorScale: true } }, SAME],
  annotations: [{ annotations: { multiLane: true, lines: { width: 0 }, regions: { opacity: 0 } } }, SAME],
  'annotations.clustering': [{ annotations: { clustering: 5 } }, SAME],
  exemplars: [{ exemplars: { color: 'red' } }, SAME],
  'exemplars.color': [{ exemplars: { color: 'dark-blue' } }, SAME],
  selectionMode: [{ selectionMode: 'xy' }, SAME],
};

describe('heatmapPanelChangeHandler, for each key of capabilities/heatmap.json', () => {
  // A key with no case fails here: add the case to KEY_CASES.
  it.each(Object.keys(heatmapCapability.options))('%s', (key) => {
    expect(KEY_CASES).toHaveProperty([key]);
    const [core, echarts] = KEY_CASES[key];
    expect(heatmapPanelChangeHandler(panel(), 'heatmap', core)).toEqual(echarts === SAME ? core : echarts);
  });

  it('has no case for a key that the capability file does not have', () => {
    expect(Object.keys(heatmapCapability.options)).toEqual(expect.arrayContaining(Object.keys(KEY_CASES)));
  });
});
