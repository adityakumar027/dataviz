import { createTheme, type DataFrame } from '@grafana/data';
import { HeatmapCellLayout, LegendDisplayMode, type VizLegendOptions } from '@grafana/schema';
import { seriesTypePath } from 'editor/constants';
import { frameToBinnedHeatmap } from 'lib/echarts/converters/binnedHeatmap';
import { buildPanelChartOption, buildPanelSyncedTooltip } from 'lib/echarts/options/panelOption';
import { denseCellsFrame, leRowsFrame, namedRowsFrame } from 'test/heatmapCanvas';
import { defaultTimeRange } from 'test/panel';
import { type PanelOptions } from 'types';
import { getBinnedHeatmapSelection } from './binnedHeatmap';
import { type ChartContext } from './types';

// The real converter, with a count of the calls.
jest.mock('lib/echarts/converters/binnedHeatmap', () => {
  const actual = jest.requireActual('lib/echarts/converters/binnedHeatmap');
  return { ...actual, frameToBinnedHeatmap: jest.fn(actual.frameToBinnedHeatmap) };
});

const legend: VizLegendOptions = {
  showLegend: true,
  displayMode: LegendDisplayMode.List,
  placement: 'bottom',
  calcs: [],
};

const makeContext = (frame: DataFrame, options: Partial<PanelOptions> = {}): ChartContext => ({
  frames: [frame],
  theme: createTheme(),
  timeZone: 'utc',
  timeRange: defaultTimeRange,
  options: { [seriesTypePath]: 'heatmap', legend, ...options } as PanelOptions,
  seriesType: 'heatmap',
  formatValue: (value) => ({ text: String(value) }),
  replaceVariables: (value) => value,
  fieldConfig: { defaults: {}, overrides: [] },
});

describe('binned heatmap synced tooltip', () => {
  it('converts the frames one time for the chart and its synced tooltips', () => {
    const ctx = makeContext(leRowsFrame);
    const [, second, third] = leRowsFrame.fields[0].values;

    buildPanelChartOption(ctx, { isGrafanaLegend: true, plotWidth: 400, plotHeight: 300 });
    const syncedTooltip = buildPanelSyncedTooltip(ctx);

    expect(syncedTooltip?.(second, Number)?.rows).toHaveLength(3);
    expect(syncedTooltip?.(third, Number)?.rows).toHaveLength(3);
    expect(frameToBinnedHeatmap).toHaveBeenCalledTimes(1);
  });
});

describe('binned heatmap selection', () => {
  const { auto, le, ge, unknown } = HeatmapCellLayout;
  const geRowsFrame: DataFrame = {
    ...leRowsFrame,
    fields: leRowsFrame.fields.map((field) => ({ ...field, labels: field.labels && { ge: field.labels.le } })),
  };
  const twoLabelsFrame: DataFrame = {
    ...leRowsFrame,
    fields: leRowsFrame.fields.map((field) => ({ ...field, labels: field.labels && { pod: 'a', ...field.labels } })),
  };

  it.each([
    ['x', 'lineX'],
    ['y', 'lineY'],
    ['xy', 'rect'],
    [undefined, 'lineX'],
    ['z', 'lineX'],
  ])('selects with the brush of the mode %s', (selectionMode, brushType) => {
    const options = { selectionMode } as Partial<PanelOptions>;
    expect(getBinnedHeatmapSelection(makeContext(leRowsFrame, options)).brushType).toBe(brushType);
  });

  it.each<[string, DataFrame, Partial<PanelOptions>, { from: number; to: number }]>([
    ['le rows', leRowsFrame, {}, { from: 0, to: 2 }],
    ['le rows with one more label', twoLabelsFrame, {}, { from: 0, to: 2 }],
    ['ge rows', geRowsFrame, {}, { from: 1, to: 3 }],
    ['rows with a name', namedRowsFrame, {}, { from: 0.5, to: 2.5 }],
    ['le rows with the auto layout', leRowsFrame, { rowsFrame: { layout: auto } }, { from: 0, to: 2 }],
    ['le rows with the ge layout', leRowsFrame, { rowsFrame: { layout: ge } }, { from: 1, to: 3 }],
    ['ge rows with the unknown layout', geRowsFrame, { rowsFrame: { layout: unknown } }, { from: 0.5, to: 2.5 }],
    ['rows with a name and the le layout', namedRowsFrame, { rowsFrame: { layout: le } }, { from: 0, to: 2 }],
    [
      'rows with a name, whose bucket scale turns the le layout off',
      namedRowsFrame,
      { rowsFrame: { layout: le, yBucketScale: { type: 'linear' } } },
      { from: 0.5, to: 2.5 },
    ],
    ['le rows on a reversed axis', leRowsFrame, { yAxis: { reverse: true } }, { from: 2, to: 0 }],
    ['a numeric axis', denseCellsFrame(), {}, { from: 1, to: 3 }],
  ])('gives the second and the third row in the units of core for %s', (_, frame, options, expected) => {
    expect(getBinnedHeatmapSelection(makeContext(frame, options)).toYRange([1, 3])).toEqual(expected);
  });
});
