import {
  createTheme,
  type DataFrame,
  DataFrameType,
  dateTime,
  type Field,
  type FieldConfigSource,
  FieldMatcherID,
  FieldType,
  standardTransformersRegistry,
  type TimeRange,
  toDataFrame,
} from '@grafana/data';
import { GraphTransform } from '@grafana/schema';
import { seriesTypePath } from 'editor/constants';
import { type SeriesType } from 'editor/types';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { type ChartContext } from 'lib/echarts/charts/types';
import { preloadHeatmapCalculator } from 'lib/grafana/heatmap/calculate';
import { type PanelOptions } from 'types';
import { getPanelOutsideDataRange } from './panelOption';

const HOUR = 3_600_000;
const start = Date.UTC(2026, 5, 10);
const at = (hours: number[]) => hours.map((hour) => start + hour * HOUR);
const timeRange: TimeRange = {
  from: dateTime(start),
  to: dateTime(start + 6 * HOUR),
  raw: { from: 'now-6h', to: 'now' },
};

const series = (hours: number[], values: unknown[], field: Partial<Field> = {}) =>
  toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: at(hours) },
      { name: 'a', type: FieldType.number, values, ...field },
    ],
  });

const buckets = (hours: number[], values: unknown[]) => ({
  ...series(hours, values, { labels: { le: '1' } }),
  meta: { type: DataFrameType.HeatmapRows },
});

const states = (hours: number[], values: unknown[]) => series(hours, values, { type: FieldType.string });

const cells = (hours: number[], counts: number[]) =>
  toDataFrame({
    meta: { type: DataFrameType.HeatmapCells },
    fields: [
      { name: 'xMin', type: FieldType.time, values: at(hours), config: { interval: HOUR } },
      { name: 'yMin', type: FieldType.number, values: hours.map(() => 0), config: { interval: 10 } },
      { name: 'Count', type: FieldType.number, values: counts },
    ],
  });

const hide = (name: string): FieldConfigSource => ({
  defaults: {},
  overrides: [
    {
      matcher: { id: FieldMatcherID.byName, options: name },
      properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
    },
  ],
});

interface Case {
  name: string;
  frames: DataFrame[];
  seriesType: SeriesType;
  family?: ChartFamily;
  options?: Partial<PanelOptions>;
  fieldConfig?: FieldConfigSource;
  hours?: [from: number, to: number];
}

const rangeInHours = ({ frames, seriesType, family, options, fieldConfig }: Omit<Case, 'name' | 'hours'>) => {
  const ctx: ChartContext = {
    frames,
    theme: createTheme(),
    timeZone: 'utc',
    timeRange,
    options: { [seriesTypePath]: seriesType, ...options } as PanelOptions,
    seriesType,
    family,
    formatValue: (value) => ({ text: String(value) }),
    replaceVariables: (value) => value,
    fieldConfig: fieldConfig ?? { defaults: {}, overrides: [] },
  };
  const range = getPanelOutsideDataRange(ctx);
  return range && [(range.from - start) / HOUR, (range.to - start) / HOUR];
};

const constant = { config: { custom: { transform: GraphTransform.Constant } } };
const wide = (names: string[], hours: number[], values: unknown[] = hours) =>
  toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: at(hours) },
      ...names.map((name) => ({ name, type: FieldType.number, values })),
    ],
  });
const withoutTime = ({ fields: [time, ...values], ...frame }: DataFrame): DataFrame => ({
  ...frame,
  fields: [{ ...time, type: FieldType.string }, ...values],
});
const OHLC = ['open', 'high', 'low', 'close'];
const SUMMARY = ['min', 'q1', 'median', 'q3', 'max'];
const labels = toDataFrame({
  fields: [
    { name: 'time', type: FieldType.time, values: at([-24, -23, 1]) },
    { name: 'level', type: FieldType.string, values: ['debug', 'debug', 'error'] },
    { name: 'count', type: FieldType.number, values: [1, 2, 3] },
  ],
});
const numberX = toDataFrame({
  fields: [
    { name: 'x', type: FieldType.number, values: [1, 2] },
    { name: 'y', type: FieldType.number, values: [3, 4] },
  ],
});
const metric = series([1, 2], [1, 2]);
const overlay = series([1, 2], [5, 6], { config: { custom: { seriesType: 'line' } } });
const noZeros = { filterValues: { le: 1e-9 } };

const cartesian: Case[] = [
  { name: 'values before', seriesType: 'line', frames: [series([-24, -22], [1, 2])], hours: [-24, -22] },
  { name: 'values after', seriesType: 'bar', frames: [series([7, 9], [1, 2])], hours: [7, 9] },
  { name: 'one value', seriesType: 'scatter', frames: [series([-24], [1])], hours: [-27, -21] },
  {
    name: 'no value at the first and last times',
    seriesType: 'line',
    frames: [series([-24, -23, -22, -21], [null, 1, 2, null])],
    hours: [-23, -22],
  },
  {
    name: 'only null, NaN and Infinity in the range',
    seriesType: 'line',
    frames: [series([-24, -23, 1, 2, 3], [1, 2, null, NaN, Infinity])],
    hours: [-24, -23],
  },
  {
    name: 'times that are not sorted',
    seriesType: 'line',
    frames: [series([-22, -24, -23], [1, 2, 3])],
    hours: [-24, -22],
  },
  {
    name: 'two frames before',
    seriesType: 'line',
    frames: [series([-24, -23], [1, 2]), series([-30, -29], [1, 2])],
    hours: [-30, -23],
  },
  { name: 'one of two frames in the range', seriesType: 'line', frames: [series([-24], [1]), series([1], [1])] },
  { name: 'values on both sides', seriesType: 'line', frames: [series([-1, 7], [1, 2])] },
  { name: 'last value at the start of the range', seriesType: 'line', frames: [series([-1, 0], [1, 2])] },
  { name: 'no values', seriesType: 'line', frames: [series([-24, -23], [null, null])] },
  { name: 'a constant', seriesType: 'line', frames: [series([-24, -23], [1, 2], constant)] },
  {
    name: 'values before, and a constant in the range',
    seriesType: 'line',
    frames: [series([-24, -23], [1, 2]), series([1], [1], constant)],
    hours: [-24, -23],
  },
  {
    name: 'values before, and a hidden series in the range',
    seriesType: 'line',
    frames: [series([-24, -23], [1, 2]), series([1], [1], { name: 'b' })],
    fieldConfig: hide('b'),
    hours: [-24, -23],
  },
  { name: 'histogram', seriesType: 'histogram', frames: [series([-24, -23], [1, 2])] },
  { name: 'number x field', seriesType: 'line', frames: [numberX] },
];

const candlestick: Case[] = [
  {
    name: 'candles before, and a row with no time',
    frames: [wide(OHLC, [-24, -23, NaN], [1, 2, 3])],
    hours: [-24, -23],
  },
  {
    name: 'candles before, and a second query in the range',
    frames: [wide(OHLC, [-24, -23]), metric],
    hours: [-24, -23],
  },
  {
    name: 'last candle at the start of the range, and a second query before',
    frames: [wide(OHLC, [-1, 0]), series([-24], [1])],
  },
  {
    name: 'candles before, and candles of a second query that are not drawn',
    frames: [wide(OHLC, [-24, -23]), wide(OHLC, [1, 2])],
    hours: [-24, -23],
  },
  {
    name: 'candles from two queries, with a value missing in the first and the last row',
    frames: [wide(['open', 'high'], [-24, -23, -22]), wide(['low', 'close'], [-23, -22, 1])],
    hours: [-23, -22],
  },
  { name: 'rows without a full candle', frames: [wide(['open', 'high'], [-24]), wide(['low', 'close'], [-23])] },
].map((test) => ({ ...test, seriesType: 'candlestick' }) as Case);

const boxplot: Case[] = [
  {
    name: 'raw values before, and a field with no value',
    frames: [series([-24, -22], [1, 2]), series([1], [null])],
    hours: [-24, -22],
  },
  { name: 'one of two raw fields in the range', frames: [series([-24], [1]), metric] },
  {
    name: 'boxes before, and a second query in the range',
    frames: [wide(SUMMARY, [-24, -23]), metric],
    hours: [-24, -23],
  },
  { name: 'boxes of a second query in the range', frames: [wide(SUMMARY, [-24]), wide(SUMMARY, [1])] },
  {
    name: 'boxes with no time field, and a second query before',
    frames: [withoutTime(wide(SUMMARY, [1])), series([-24], [1])],
  },
  { name: 'raw values with no time field, and raw values before', frames: [withoutTime(metric), series([-24], [1])] },
].map((test) => ({ ...test, seriesType: 'boxplot' }) as Case);

const heatmap: Case[] = [
  { name: 'columns before', frames: [buckets([-24, -23], [1, 2])], hours: [-24, -22] },
  { name: 'last column up to the start of the range', frames: [buckets([-2, -1], [1, 2])], hours: [-2, 0] },
  { name: 'last column over the start of the range', frames: [buckets([-1.5, -0.5], [1, 2])] },
  { name: 'only null in the range', frames: [buckets([-24, -23, 1], [1, 2, null])], hours: [-24, -22] },
  { name: 'only 0 in the range', frames: [buckets([-24, -23, 1], [1, 2, 0])] },
  {
    name: 'only hidden 0 in the range',
    frames: [buckets([-24, -23, 1], [1, 2, 0])],
    options: noZeros,
    hours: [-24, -22],
  },
  { name: 'cells after', frames: [cells([7, 8], [1, 2])], hours: [7, 9] },
  { name: 'columns before, and an overlay line in the range', frames: [buckets([-24, -23], [1, 2]), overlay] },
  { name: 'number x field', frames: [numberX] },
  { name: 'matrix layout', frames: [buckets([-24, -23], [1, 2])], options: { heatmapLayout: 'matrix' as const } },
].map((test) => ({ ...test, seriesType: 'heatmap', family: 'heatmap' }) as Case);

const timeline: Case[] = [
  { name: 'last state held into the range', frames: [states([-24, -23], ['ok', 'bad'])] },
  { name: 'last state ends before', frames: [states([-24, -23, -22], ['ok', 'bad', null])], hours: [-24, -22] },
  { name: 'last state ends at the start of the range', frames: [states([-2, 0], ['ok', null])], hours: [-2, 0] },
  { name: 'states after', frames: [states([7, 8], ['ok', 'bad'])], hours: [7, 8] },
].map((test) => ({ ...test, seriesType: 'custom', family: 'timeline' }) as Case);

const statusHistory: Case[] = [
  { name: 'samples before', frames: [states([-24, -23], ['ok', 'bad'])], hours: [-24, -23] },
  { name: 'last sample at the start of the range', frames: [states([-1, 0], ['ok', 'bad'])] },
].map((test) => ({ ...test, seriesType: 'custom', family: 'status-history' }) as Case);

const stream: Case[] = [
  { name: 'layers before', frames: [series([-24, -23], [1, 2])], hours: [-24, -23] },
  { name: 'null in the range, drawn as 0', frames: [series([-24, 1], [1, null])] },
  { name: 'label layer in the range', frames: [labels] },
  { name: 'hidden label layer in the range', frames: [labels], fieldConfig: hide('error'), hours: [-24, -23] },
].map((test) => ({ ...test, seriesType: 'themeRiver', family: 'stream' }) as Case);

describe('getPanelOutsideDataRange', () => {
  describe.each([
    ['cartesian', cartesian],
    ['candlestick', candlestick],
    ['boxplot', boxplot],
    ['heatmap', heatmap],
    ['state timeline', timeline],
    ['status history', statusHistory],
    ['stream', stream],
  ])('%s', (_, cases) => {
    it.each(cases)('$name', ({ hours, ...panel }) => {
      expect(rangeInHours(panel)).toEqual(hours);
    });
  });

  it('gives nothing for a panel with no time axis', () => {
    expect(rangeInHours({ frames: [series([-24, -23], [1, 2])], seriesType: 'pie' })).toBeUndefined();
  });

  describe('heatmap of calculated buckets', () => {
    const calculate = async (counts: number[]) => {
      const transformation = {
        id: 'heatmap',
        name: 'heatmap',
        operator: jest.fn(),
        transformer: () => () => [cells([-0.5, 0.5], counts)],
      };
      jest.spyOn(standardTransformersRegistry, 'getIfExists').mockReturnValue({ transformation } as never);
      await preloadHeatmapCalculator();
      return rangeInHours({
        frames: [series([-2, -0.25], [1, 2])],
        seriesType: 'heatmap',
        family: 'heatmap',
        options: { calculate: true },
      });
    };
    afterEach(() => jest.restoreAllMocks());

    it('gives the range of the values when each bucket is empty', async () => {
      expect(await calculate([0, 0])).toEqual([-2, -0.25]);
    });

    it('gives nothing when the bucket over the start of the range has a value', async () => {
      expect(await calculate([1, 0])).toBeUndefined();
    });
  });
});
