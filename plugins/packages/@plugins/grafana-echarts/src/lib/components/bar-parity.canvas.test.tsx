import { type DataFrame, FieldColorModeId, FieldType, toDataFrame } from '@grafana/data';
import { GraphTransform, StackingMode, VizOrientation } from '@grafana/schema';
import { render } from '@testing-library/react';
import { normalizeCanvasEvents, SERIES_ZLEVEL } from 'test/canvas';
import { getCanvasEvents, getComponent, height, width } from 'test/panel';
import { type PanelOptions } from 'types';

// Canvas baselines of the core Bar chart parity rules on cartesian bars: stacking
// with negative values, 100% stacking, horizontal bars, per-bar threshold colors,
// "Negative Y" with the value-end radius, and bars stacked from two time frames.
// The claims behind them (label texts, fills, bar shapes) are stated per option
// in `integration-tests/bars/`.
//
// `editorMode: 'advanced'` lets the suites pass their advanced options as-is.
// In Default mode `applyEditorModeDefaults` resets those options to their defaults;
// `ANIMATION_ENABLED_DEFAULT` is `false`, so the animation stays off.

const categoryFrame = (fields: Array<{ name: string; values: number[]; config?: object }>) =>
  toDataFrame({
    fields: [
      { name: 'category', type: FieldType.string, values: ['Q1', 'Q2', 'Q3', 'Q4'] },
      ...fields.map((field) => ({ type: FieldType.number, config: {}, ...field })),
    ],
  });

const renderBars = async (frames: DataFrame[], options: Partial<PanelOptions> = {}) => {
  const { container } = render(
    getComponent(frames, 'bar', {
      zLevel: { series: SERIES_ZLEVEL },
      animation: { enabled: false },
      editorMode: 'advanced',
      showValues: 'always',
      ...options,
    })
  );
  return getCanvasEvents(container);
};

const gainLoss = () =>
  categoryFrame([
    { name: 'Gain', values: [40, 25, -8, 50] },
    { name: 'Loss', values: [-12, -30, -5, -20] },
  ]);

describe('cartesian bars: core Bar chart parity', () => {
  it('stacks positive and negative values apart, with labels past each bar end', async () => {
    const { defaultEvents, seriesEvents } = await renderBars([gainLoss()], { stacking: StackingMode.Normal });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('fills the axis with each stack in 100% stacking', async () => {
    const frame = categoryFrame([
      { name: 'Budget', values: [110, 102, 130, 105] },
      { name: 'Actual', values: [125, 98, 121, 112] },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame], { stacking: StackingMode.Percent });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('keeps the other bars in 100% stacking when a value is NaN (#1170)', async () => {
    const frame = categoryFrame([
      { name: 'Budget', values: [110, NaN, 130, 105] },
      { name: 'Actual', values: [125, 98, 121, 112] },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame], { stacking: StackingMode.Percent });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('draws a field that does not stack on the percent axis of its unit (#504)', async () => {
    const frame = categoryFrame([
      { name: 'Budget', values: [110, 102, 130, 105] },
      { name: 'Actual', values: [125, 98, 121, 112] },
      { name: 'Target', values: [2, 2, 2, 2], config: { custom: { stackSeries: false } } },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame], { stacking: StackingMode.Percent });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('draws horizontal bars, first category at the top', async () => {
    const frame = categoryFrame([
      { name: 'Budget', values: [110, 102, 130, 105] },
      { name: 'Actual', values: [125, 98, 121, 112] },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame], { orientation: VizOrientation.Horizontal });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('fills the Group width of each category with a group of two bars', async () => {
    const frame = categoryFrame([
      { name: 'Budget', values: [110, 102, 130, 105] },
      { name: 'Actual', values: [125, 98, 121, 112] },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame], { groupWidth: 0.4 });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('fills each bar from its threshold step', async () => {
    const thresholds = {
      mode: 'absolute',
      steps: [
        { value: -Infinity, color: 'blue' },
        { value: 106, color: 'orange' },
        { value: 120, color: 'red' },
      ],
    };
    const frame = categoryFrame([
      {
        name: 'Budget',
        values: [110, 102, 130, 105],
        config: { color: { mode: FieldColorModeId.Thresholds }, thresholds },
      },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame]);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  // "Field min/max" (`fieldMinMax`): without it, the range is of the two fields, and each bar of `Small` is blue.
  it('fills each bar from its percentage threshold step in the range of its field, with Field min/max on', async () => {
    const config = {
      color: { mode: FieldColorModeId.Thresholds },
      fieldMinMax: true,
      thresholds: {
        mode: 'percentage',
        steps: [
          { value: -Infinity, color: 'blue' },
          { value: 50, color: 'orange' },
          { value: 90, color: 'red' },
        ],
      },
    };
    const frame = categoryFrame([
      { name: 'Small', values: [10, 20, 30, 40], config },
      { name: 'Large', values: [100, 200, 300, 400], config },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame]);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  // Value mappings (`mappings`): the bar of 130 is red and its label is "Peak".
  it('fills the bar that a value mapping matches with the mapping color, and labels it with the mapping text', async () => {
    const mappings = [{ type: 'value', options: { 130: { text: 'Peak', color: 'red' } } }];
    const frame = categoryFrame([{ name: 'Budget', values: [110, 102, 130, 105], config: { mappings } }]);
    const { defaultEvents, seriesEvents } = await renderBars([frame]);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });
  // "No value" (`noValue`): the text of the NaN bar never draws, and it must not shrink the other value labels.
  it('keeps the value labels at full size when a NaN bar has a long No value text', async () => {
    const config = { noValue: 'No data' };
    const frame = categoryFrame([
      { name: 'Budget', values: [110, NaN, 130, 105], config },
      { name: 'Actual', values: [125, 98, 121, 112], config },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame]);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });
  it('draws a "Negative Y" field below zero with the value end rounded', async () => {
    const frame = categoryFrame([
      { name: 'Gain', values: [40, 25, 18, 50] },
      { name: 'Loss', values: [12, 30, 5, 20], config: { custom: { transform: GraphTransform.NegativeY } } },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame], { barRadius: 6 });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('draws the categories of the "X Axis" field, not of the first string field', async () => {
    const frame = toDataFrame({
      fields: [
        { name: 'region', type: FieldType.string, values: ['North', 'South', 'East', 'West'] },
        { name: 'city', type: FieldType.string, values: ['Oslo', 'Rome', 'Riga', 'Cork'] },
        { name: 'Sales', type: FieldType.number, values: [40, 25, 33, 50] },
      ],
    });
    const { defaultEvents, seriesEvents } = await renderBars([frame], { xField: 'city' });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('stacks bars from two time frames on their shared timestamps', async () => {
    const hour = 60 * 60 * 1000;
    const start = 1783137600000;
    const timeFrame = (name: string, hours: number[], values: number[]) =>
      toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: hours.map((h) => start + h * hour) },
          { name, type: FieldType.number, values },
        ],
      });
    const frames = [timeFrame('A', [0.5, 1, 1.5, 2], [10, 20, 15, 25]), timeFrame('B', [1, 1.5, 2, 2.5], [5, 8, 6, 9])];
    const { defaultEvents, seriesEvents } = await renderBars(frames, { stacking: StackingMode.Normal });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  // One option for each test, at a value that is not the default.
  // `parseTests` does not read `it.each<T>(...)`, so the table has the type.
  it.each([
    ['a 30% fill (barFillOpacity)', { barFillOpacity: 30 }],
    ['a value axis that does not start at zero (barsIncludeZero)', { barsIncludeZero: false }],
    ['the value labels inside the bars (valueLabelPosition)', { valueLabelPosition: 'inside' }],
    ['22 px value labels (text.valueSize)', { text: { valueSize: 22 } }],
    ['the colors of the Actual field on the Budget bars (colorByField)', { colorByField: 'Actual' }],
  ] as Array<[string, Partial<PanelOptions>]>)('draws %s', async (_name, options) => {
    const thresholds = {
      mode: 'absolute',
      steps: [
        { value: -Infinity, color: 'blue' },
        { value: 100, color: 'orange' },
        { value: 120, color: 'red' },
      ],
    };
    const frame = categoryFrame([
      { name: 'Budget', values: [110, 102, 130, 105] },
      {
        name: 'Actual',
        values: [125, 98, 121, 112],
        config: { color: { mode: FieldColorModeId.Thresholds }, thresholds },
      },
    ]);
    const { defaultEvents, seriesEvents } = await renderBars([frame], options);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });
});
