import { createDataFrame, type DataFrame, FieldType, getPanelDataSummary } from '@grafana/data';
import { CARTESIAN_PRESETS, cartesianPresetsSupplier } from './presets';

const values = (rows: number) => Array.from({ length: rows }, (_, row) => row);

const timeFrame = (rows: number) =>
  createDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: values(rows) },
      { name: 'value', type: FieldType.number, values: values(rows) },
    ],
  });

const categoryFrame = (numberFields: number) =>
  createDataFrame({
    fields: [
      { name: 'host', type: FieldType.string, values: ['a', 'b', 'c'] },
      ...values(numberFields).map((n) => ({ name: `value-${n}`, type: FieldType.number, values: [1, 2, 3] })),
    ],
  });

const names = (frames: DataFrame[]) =>
  cartesianPresetsSupplier({ dataSummary: getPanelDataSummary(frames) })?.map((preset) => preset.name);

// The options that each preset sets, at their defaults.
const base = {
  stacking: 'none',
  lineWidth: 1,
  fillOpacity: 0,
  pointSize: undefined,
  performance: { showPoints: 'auto' },
  barFillOpacity: 80,
  barWidth: undefined,
  groupWidth: 0.7,
  barRadius: 0,
  xTickLabelSpacing: 0,
};
const baseCustom = {
  gradientMode: 'none',
  lineInterpolation: 'linear',
  lineStyle: { fill: 'solid' },
  lineWidth: undefined,
  fillOpacity: undefined,
  pointSize: undefined,
  showPoints: undefined,
  barWidthFactor: undefined,
  stackSeries: undefined,
  stackGroup: undefined,
};
const never = { showPoints: 'never' };
const always = { showPoints: 'always' };
const last = (mode: string) => ({ color: { mode, seriesBy: 'last' } });
const byMax = { color: { mode: 'palette-classic', seriesBy: 'max' } };
const palette = { color: { mode: 'palette-classic' } };
const classic = {
  seriesType: 'bar',
  lineWidth: 0,
  barFillOpacity: 100,
  groupWidth: 0.8,
  barRadius: 2,
  xTickLabelSpacing: 100,
};
const stacked = { seriesType: 'line', lineWidth: 2, fillOpacity: 50, pointSize: 1, performance: always };

describe('cartesianPresetsSupplier', () => {
  it.each([
    ['one series, 79 points', [timeFrame(79)], ['Single fill', 'Smooth scheme', 'Dashed threshold', 'Step fill']],
    ['one series, 80 points', [timeFrame(80)], ['Line fill', 'Line hue', 'Line scheme', 'Threshold scheme']],
    ['two series, 79 points', [timeFrame(79), timeFrame(3)], ['Lines with points', 'Stacked lines', 'Stacked bars']],
    ['two series, 80 points', [timeFrame(3), timeFrame(80)], ['Lines with points', 'Stacked lines', 'Stacked 100%']],
    ['categories, one number field', [categoryFrame(1)], ['Palette classic']],
    ['categories, two number fields', [categoryFrame(2)], ['Palette classic', 'Palette classic stacked']],
  ])('gives the core presets for %s', (_, frames, expected) => {
    expect(names(frames)).toEqual(expected);
  });

  it('gives no preset for data that these charts do not draw', () => {
    const numbers = (fields: string[]) => fields.map((name) => ({ name, type: FieldType.number, values: [1, 2, 3] }));
    const time = { name: 'time', type: FieldType.time, values: [1, 2, 3] };

    expect(cartesianPresetsSupplier({})).toEqual([]);
    expect(names([])).toEqual([]);
    expect(names([createDataFrame({ fields: [time] })])).toEqual([]);
    expect(names([createDataFrame({ fields: numbers(['x', 'y']) })])).toEqual([]);
    // A preset would change the candlestick to lines.
    expect(names([createDataFrame({ fields: [time, ...numbers(['open', 'high', 'low', 'close'])] })])).toEqual([]);
  });

  it.each([
    [
      'Single fill',
      { seriesType: 'line', fillOpacity: 27, pointSize: 4 },
      last('palette-classic'),
      { gradientMode: 'opacity' },
    ],
    [
      'Smooth scheme',
      { seriesType: 'line', lineWidth: 2, fillOpacity: 19, pointSize: 5, performance: never },
      last('continuous-BlYlRd'),
      { gradientMode: 'scheme', lineInterpolation: 'smooth' },
    ],
    [
      'Dashed threshold',
      { seriesType: 'line', fillOpacity: 39, pointSize: 5, performance: never },
      last('thresholds'),
      { gradientMode: 'scheme', lineStyle: { fill: 'dash', dash: [10, 10] } },
    ],
    [
      'Step fill',
      { seriesType: 'line', lineWidth: 2, fillOpacity: 25, pointSize: 5, performance: never },
      last('palette-classic'),
      { gradientMode: 'opacity', lineInterpolation: 'stepBefore' },
    ],
    [
      'Line fill',
      { seriesType: 'line', fillOpacity: 27, pointSize: 5 },
      last('palette-classic'),
      { gradientMode: 'opacity' },
    ],
    [
      'Line hue',
      { seriesType: 'line', fillOpacity: 57, pointSize: 5 },
      last('palette-classic'),
      { gradientMode: 'hue' },
    ],
    [
      'Line scheme',
      { seriesType: 'line', lineWidth: 2, fillOpacity: 17, pointSize: 3 },
      last('continuous-GrYlRd'),
      { gradientMode: 'scheme' },
    ],
    [
      'Threshold scheme',
      { seriesType: 'line', fillOpacity: 27, pointSize: 3 },
      {
        ...last('thresholds'),
        thresholds: {
          mode: 'percentage',
          steps: [
            { value: -Infinity, color: 'green' },
            { value: 40, color: '#EAB839' },
            { value: 60, color: 'red' },
          ],
        },
      },
      { gradientMode: 'scheme' },
    ],
    ['Lines with points', { seriesType: 'line', pointSize: 1, performance: always }, byMax, {}],
    ['Stacked lines', { ...stacked, stacking: 'normal' }, byMax, {}],
    ['Stacked 100%', { ...stacked, stacking: 'percent' }, byMax, {}],
    ['Stacked bars', { seriesType: 'bar', stacking: 'normal', barFillOpacity: 68, barWidth: 90 }, byMax, {}],
    ['Palette classic', classic, palette, {}],
    ['Palette classic stacked', { ...classic, stacking: 'normal' }, palette, {}],
  ])('preset "%s" sets all the style options and the color scheme', (name, options, defaults, custom) => {
    const preset = CARTESIAN_PRESETS.find((candidate) => candidate.name === name);

    // Strict: an `undefined` clears the value of the panel, and a missing key keeps it.
    expect(preset?.options).toStrictEqual({ ...base, ...options });
    expect(preset?.fieldConfig).toStrictEqual({
      defaults: { ...defaults, custom: { ...baseCustom, ...custom } },
      overrides: [],
    });
  });

  // `auto` hides the points of a card with many points in total, so the card stays cheap.
  it.each([
    ['Single fill', 'auto'],
    ['Smooth scheme', 'never'],
    ['Lines with points', 'auto'],
  ])('the preview card of "%s" has the points mode "%s"', (name, showPoints) => {
    const preset = CARTESIAN_PRESETS.find((candidate) => candidate.name === name);
    const card = { options: { ...preset?.options } };
    preset?.cardOptions?.previewModifier?.(card);

    expect(card.options.performance).toEqual({ showPoints, downsampling: true });
  });
});
