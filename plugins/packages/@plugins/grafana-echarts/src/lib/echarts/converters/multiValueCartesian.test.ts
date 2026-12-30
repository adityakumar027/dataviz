import {
  colorManipulator,
  createTheme,
  dateTime,
  type DataFrame,
  FieldType,
  getFieldDisplayName,
  type TimeRange,
  toDataFrame,
  type ValueFormatter,
} from '@grafana/data';
import { seriesTypePath } from 'editor/constants';
import { type MultiValueSeriesType } from 'editor/types';
import { type ChartContext } from 'lib/echarts/charts/types';
import { cartesianChartModule } from 'lib/echarts/charts/cartesian';
import {
  framesLookMultiValue,
  CANDLESTICK_ISSUE_MESSAGES,
  BOXPLOT_ISSUE_MESSAGES,
  fiveNumberSummary,
  getBoxplotDataIssue,
  getCandlestickDataIssue,
  multiValueCartesianToEChartsOption,
  rawBoxplotStats,
  resolveMultiValueSeriesType,
  resolveMultiValueSources,
} from 'lib/echarts/converters/multiValueCartesian';
import { type PanelOptions } from 'types';

const theme = createTheme();

const formatValue: ValueFormatter = (value) => ({ text: value == null ? '' : String(value) });

/** Absolute time range from epoch-ms bounds, matching what the panel passes in. */
const timeRange = (from: number, to: number): TimeRange => ({
  from: dateTime(from),
  to: dateTime(to),
  raw: { from: dateTime(from), to: dateTime(to) },
});

// Wide default range that covers every fixture row (candlestick rows sit at
// t=0 and t=60_000), so a test only narrows it when it asserts range filtering.
const fullRange = timeRange(0, 60_000);

/** Build a minimal ChartContext for the multi-value converter under test. */
const makeContext = (
  frames: DataFrame[],
  seriesType: MultiValueSeriesType,
  range: TimeRange = fullRange
): ChartContext<MultiValueSeriesType> => ({
  frames,
  theme,
  timeZone: 'utc',
  timeRange: range,
  options: { [seriesTypePath]: seriesType } as PanelOptions,
  seriesType,
  formatValue,
  replaceVariables: (value: string) => value,
  fieldConfig: { defaults: {}, overrides: [] },
});

/** Run the converter, normalizing the ECharts `Arrayable` series into an array. */
const run = (frames: DataFrame[], seriesType: MultiValueSeriesType, range?: TimeRange) => {
  const result = multiValueCartesianToEChartsOption(makeContext(frames, seriesType, range));
  if (result === null) {
    return null;
  }

  const { categories, series } = result;
  if (!Array.isArray(series)) {
    throw new Error('Narrow series to array');
  }

  return { categories, series };
};

const ohlcFrame = (fieldNames = ['open', 'high', 'low', 'close']): DataFrame =>
  toDataFrame({
    name: 'BTC',
    fields: [
      { name: 'time', type: FieldType.time, values: [0, 60_000] },
      { name: fieldNames[0], type: FieldType.number, values: [10, 15] },
      { name: fieldNames[1], type: FieldType.number, values: [20, 25] },
      { name: fieldNames[2], type: FieldType.number, values: [5, 12] },
      { name: fieldNames[3], type: FieldType.number, values: [18, 22] },
    ],
  });

describe('multiValueCartesianToEChartsOption', () => {
  describe('candlestick', () => {
    it('maps OHLC fields to ECharts [open, close, low, high] order', () => {
      const result = run([ohlcFrame()], 'candlestick');

      expect(result).not.toBeNull();
      expect(result!.series).toHaveLength(1);
      expect(result!.series[0]).toMatchObject({
        name: 'BTC',
        type: 'candlestick',
        data: [
          [10, 18, 5, 20],
          [15, 22, 12, 25],
        ],
      });
    });

    it('labels each item by its timestamp (ISO), one per row', () => {
      const result = run([ohlcFrame()], 'candlestick');

      expect(result!.categories).toEqual([new Date(0).toISOString(), new Date(60_000).toISOString()]);
    });

    it('resolves OHLC fields case-insensitively', () => {
      const result = run([ohlcFrame(['Open', 'HIGH', 'Low', 'Close'])], 'candlestick');

      expect(result!.series[0].data).toEqual([
        [10, 18, 5, 20],
        [15, 22, 12, 25],
      ]);
    });

    it('resolves a color for the series', () => {
      const result = run([ohlcFrame()], 'candlestick');

      expect(result!.series[0].itemStyle?.color).toEqual(expect.any(String));
    });

    it('preserves zero but maps null/undefined to gaps', () => {
      const frame = toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: [0] },
          { name: 'open', type: FieldType.number, values: [0] },
          { name: 'high', type: FieldType.number, values: [null] },
          { name: 'low', type: FieldType.number, values: [undefined as unknown as number] },
          { name: 'close', type: FieldType.number, values: [3] },
        ],
      });

      const result = run([frame], 'candlestick');

      expect(result!.series[0].data).toEqual([[0, 3, null, null]]);
    });

    it('drops rows outside the dashboard time range when a time field is present', () => {
      const result = run([ohlcFrame()], 'candlestick', timeRange(0, 30_000));

      // Rows are at t=0 and t=60_000; only the first is within [0, 30_000].
      expect(result!.categories).toEqual([new Date(0).toISOString()]);
      expect(result!.series[0].data).toEqual([[10, 18, 5, 20]]);
    });

    it('keeps every row when the time range covers all rows', () => {
      const result = run([ohlcFrame()], 'candlestick', timeRange(0, 60_000));

      expect(result!.series[0].data).toHaveLength(2);
    });

    it('returns null when there is no number field', () => {
      const frame = toDataFrame({ fields: [{ name: 'time', type: FieldType.time, values: [0] }] });

      expect(run([frame], 'candlestick')).toBeNull();
    });

    describe('field mapping (#488)', () => {
      const frameOf = (fields: Record<string, number[]>, name?: string): DataFrame =>
        toDataFrame({
          name,
          fields: [
            { name: 'time', type: FieldType.time, values: [0, 30_000, 60_000] },
            ...Object.entries(fields).map(([field, values]) => ({ name: field, type: FieldType.number, values })),
          ],
        });
      const contextOf = (frames: DataFrame[], fields?: PanelOptions['fields']) => {
        const ctx = makeContext(frames, 'candlestick');
        return { ...ctx, options: { ...ctx.options, fields } };
      };
      /** The candles, each `[open, close, low, high]`. */
      const candles = (frames: DataFrame[], fields?: PanelOptions['fields']) =>
        [multiValueCartesianToEChartsOption(contextOf(frames, fields))?.series ?? []].flat()[0]?.data;

      it.each([
        ['o', 'h', 'l', 'c'],
        ['O', 'Max', 'MIN', 'C'],
      ])('finds the fields with the default names %s, %s, %s and %s', (open, high, low, close) => {
        const frame = frameOf({ [low]: [1, 2, 3], [close]: [6, 7, 8], [high]: [9, 9, 9], [open]: [4, 5, 6] });
        expect(candles([frame])).toEqual([
          [4, 6, 1, 9],
          [5, 7, 2, 9],
          [6, 8, 3, 9],
        ]);
      });

      it('uses high before max, also when max is the first field', () => {
        const frame = frameOf({
          max: [99, 99, 99],
          open: [1, 1, 1],
          high: [3, 3, 3],
          low: [0, 0, 0],
          close: [2, 2, 2],
        });
        expect(candles([frame])).toEqual(Array(3).fill([1, 2, 0, 3]));
      });

      it.each<{ name: string; fields: Record<string, number[]>; open: number[]; close: number[] }>([
        // The last candle has no next open.
        { name: 'open only', fields: { open: [1, 2, 3] }, open: [1, 2, 3], close: [2, 3, 3] },
        // The first candle has no previous close.
        { name: 'close only', fields: { close: [1, 2, 3] }, open: [1, 1, 2], close: [1, 2, 3] },
        { name: 'no open and no close', fields: { a: [1, 2, 3], b: [7, 8, 9] }, open: [1, 2, 3], close: [2, 3, 3] },
      ])('fills the missing values with $name, and high and low are the open field', ({ fields, open, close }) => {
        expect(candles([frameOf(fields)])).toEqual(open.map((value, row) => [value, close[row], value, value]));
      });

      it('uses the selected fields before the default names, by field name or display name', () => {
        const frame = frameOf({ open: [0, 0, 0], bid: [1, 1, 1], top: [4, 4, 4], low: [0, 0, 0], ask: [2, 2, 2] });
        frame.fields[3].config.displayName = 'Top price';
        expect(candles([frame], { open: 'bid', high: 'Top price', close: 'ask' })).toEqual(Array(3).fill([1, 2, 0, 4]));
      });

      it('uses the default name when the selected field is not in the data', () => {
        expect(candles([ohlcFrame()], { open: 'gone' })).toEqual(candles([ohlcFrame()]));
      });

      it('finds a field of several queries by the display name that the field picker shows', () => {
        const frames = [frameOf({ Value: [1, 1, 1] }, 'bid'), frameOf({ Value: [2, 2, 2] }, 'ask')];
        expect(candles(frames, { open: 'ask', close: 'bid' })).toEqual(Array(3).fill([2, 1, 2, 2]));

        const [btc, eth] = [frameOf({ price: [1, 1, 1] }, 'BTC'), frameOf({ price: [2, 2, 2] }, 'ETH')];
        const picked = getFieldDisplayName(eth.fields[1], eth, [btc, eth]);
        expect(picked).toBe('ETH price');
        expect(candles([btc, eth], { open: picked, close: 'price' })).toEqual(Array(3).fill([2, 1, 2, 2]));
      });

      it('makes the next open from the drawn candles, not from the times of another query', () => {
        const open = toDataFrame({
          fields: [
            { name: 'time', type: FieldType.time, values: [0, 60_000] },
            { name: 'open', type: FieldType.number, values: [1, 2] },
          ],
        });
        expect(candles([open, frameOf({ other: [7, 8, 9] })])).toEqual([
          [1, 2, 1, 1],
          [2, 2, 2, 2],
        ]);
      });

      describe('with the newest row first', () => {
        const newestFirst = (fields: Record<string, number[]>): DataFrame =>
          toDataFrame({
            fields: [
              { name: 'time', type: FieldType.time, values: [60_000, 30_000, 0] },
              ...Object.entries(fields).map(([field, values]) => ({ name: field, type: FieldType.number, values })),
            ],
          });

        it.each<{ name: string; fields: Record<string, number[]>; expected: number[][] }>([
          {
            name: 'the next open',
            fields: { open: [18, 19, 16] },
            expected: [
              [16, 19, 16, 16],
              [19, 18, 19, 19],
              [18, 18, 18, 18],
            ],
          },
          {
            name: 'the previous close',
            fields: { close: [18, 19, 16] },
            expected: [
              [16, 16, 16, 16],
              [16, 19, 16, 16],
              [19, 18, 19, 19],
            ],
          },
        ])('draws the candles in time order and fills $name', ({ fields, expected }) => {
          const option = multiValueCartesianToEChartsOption(contextOf([newestFirst(fields)]));
          expect(option?.categories).toEqual([0, 30_000, 60_000].map((time) => new Date(time).toISOString()));
          expect([option?.series ?? []].flat()[0]?.data).toEqual(expected);
        });

        it('gives the link supplier the source row of the candle, also for a filled value', () => {
          const frame = newestFirst({ open: [18, 19, 16] });
          const getLinks = jest.fn().mockReturnValue([]);
          frame.fields[1].getLinks = getLinks;
          const [{ fields, rows }] = resolveMultiValueSources(contextOf([frame]));

          for (const field of fields) {
            field.getLinks!({ valueRowIndex: rows[0] });
            expect(getLinks).toHaveBeenLastCalledWith({ valueRowIndex: 2 });
          }
        });

        it('names the source row with high below low', () => {
          const frame = newestFirst({ open: [1, 1, 1], high: [0, 2, 2], low: [1, 0, 0], close: [1, 1, 1] });
          expect(getCandlestickDataIssue(contextOf([frame]))?.message).toBe(
            CANDLESTICK_ISSUE_MESSAGES['high-below-low'](1)
          );
        });
      });

      it.each([
        { key: 'open', data: 'close' },
        { key: 'high', data: 'open' },
        { key: 'low', data: 'open' },
        { key: 'close', data: 'open' },
      ])('gives an issue when the selected field for $key is not in the data and $data is', ({ key, data }) => {
        const ctx = contextOf([frameOf({ [data]: [1, 2, 3] })], { [key]: 'gone' });
        expect(getCandlestickDataIssue(ctx)?.message).toBe(
          CANDLESTICK_ISSUE_MESSAGES['candlestick-fields-missing'](key)
        );
      });

      it('uses the first number field as open when the selected open is not in the data and there is no close, as core', () => {
        const ctx = contextOf([frameOf({ volume: [1, 2, 3] })], { open: 'gone' });
        expect(getCandlestickDataIssue(ctx)).toBeUndefined();
        expect(candles(ctx.frames, ctx.options.fields)).toEqual([
          [1, 2, 1, 1],
          [2, 3, 2, 2],
          [3, 3, 3, 3],
        ]);
      });
    });

    describe('several frames (#481)', () => {
      const part = (name: string, times: number[], fields: Record<string, number[]>): DataFrame =>
        toDataFrame({
          name,
          fields: [
            { name: 'time', type: FieldType.time, values: times },
            ...Object.entries(fields).map(([field, values]) => ({ name: field, type: FieldType.number, values })),
          ],
        });

      it('joins the fields of several queries on time into one candle series', () => {
        const frames = [
          part('A', [0, 60_000], { open: [10, 15], high: [20, 25] }),
          part('B', [60_000, 120_000], { low: [12, 1], close: [22, 2] }),
        ];
        const range = timeRange(0, 120_000);
        const result = run(frames, 'candlestick', range);

        expect(result!.categories).toHaveLength(3);
        expect(result!.series).toHaveLength(1);
        // A time that one frame does not have gives a gap in the fields of that frame.
        expect(result!.series[0]).toMatchObject({
          name: 'A',
          data: [
            [10, null, null, 20],
            [15, 22, 12, 25],
            [null, 2, 1, null],
          ],
        });
        expect(getCandlestickDataIssue(makeContext(frames, 'candlestick', range))).toBeUndefined();
        expect(resolveMultiValueSources(makeContext(frames, 'candlestick', range))[0].rows).toEqual([0, 1, 2]);
      });

      it('leaves out a joined row without an OHLC value, so a query on another time grid adds no slot', () => {
        const range = timeRange(0, 120_000);
        const average = part('B', [0, 30_000, 60_000, 90_000, 120_000], { ma: [1, 2, 3, 4, 5] });
        const result = run([ohlcFrame(), average], 'candlestick', range);

        expect(result!.categories).toEqual(['1970-01-01T00:00:00.000Z', '1970-01-01T00:01:00.000Z']);
        expect(result!.series[0]).toMatchObject({
          data: [
            [10, 18, 5, 20],
            [15, 22, 12, 25],
          ],
        });
      });

      it('gives the link supplier of a field the row of its source frame', () => {
        const a = part('A', [10, 20, 30], { open: [1, 2, 3], high: [1, 2, 3] });
        const b = part('B', [0, 10, 20], { low: [1, 2, 3], close: [1, 2, 3] });
        const getLinks = jest.fn().mockReturnValue([]);
        a.fields[1].getLinks = getLinks;
        b.fields[2].getLinks = getLinks;
        // ECharts order: [open, close, low, high]. The joined rows are the times 0, 10, 20, 30.
        const [open, close] = resolveMultiValueSources(makeContext([a, b], 'candlestick'))[0].fields;

        open.getLinks!({ valueRowIndex: 1 });
        expect(getLinks).toHaveBeenLastCalledWith({ valueRowIndex: 0 });
        close.getLinks!({ valueRowIndex: 1 });
        expect(getLinks).toHaveBeenLastCalledWith({ valueRowIndex: 1 });
        // Frame B has no row at the time 30, so its supplier is not called.
        getLinks.mockClear();
        expect(close.getLinks!({ valueRowIndex: 3 })).toEqual([]);
        expect(getLinks).not.toHaveBeenCalled();
      });

      it.each([
        // The join keeps the last row of a time that repeats: open is 101 at the time 10.
        { other: [10, 20], joinedRow: 0, sourceRow: 1 },
        // With the same times in the two frames, the join keeps each row.
        { other: [10, 10, 20], joinedRow: 0, sourceRow: 0 },
        { other: [10, 10, 20], joinedRow: 1, sourceRow: 1 },
      ])('gives the link supplier the row that gave the value when a time repeats (%o)', (testCase) => {
        const a = part('A', [10, 10, 20], { open: [100, 101, 102], high: [1, 2, 3] });
        const b = part('B', testCase.other, { low: testCase.other, close: testCase.other });
        const getLinks = jest.fn().mockReturnValue([]);
        a.fields[1].getLinks = getLinks;
        const [open] = resolveMultiValueSources(makeContext([a, b], 'candlestick'))[0].fields;

        expect(open.values[testCase.joinedRow]).toBe(a.fields[1].values[testCase.sourceRow]);
        open.getLinks!({ valueRowIndex: testCase.joinedRow });
        expect(getLinks).toHaveBeenLastCalledWith({ valueRowIndex: testCase.sourceRow });
      });

      it('gives each candle of a time that repeats its own source row, also after the join sorts the rows', () => {
        // The two frames have the same times, not in time order. The two rows of the time 10 have the same value.
        const times = [20, 10, 10];
        const a = part('A', times, { open: [102, 100, 100], high: [1, 2, 3] });
        const b = part('B', times, { low: times, close: times });
        // The link target is the source row, so the two rows of the time 10 have different targets.
        a.fields[1].getLinks = (config) => [
          { href: `/row/${config.valueRowIndex}`, title: '', target: '_self', origin: a.fields[1] },
        ];
        const [open] = resolveMultiValueSources(makeContext([a, b], 'candlestick'))[0].fields;

        expect(open.values).toEqual([100, 100, 102]);
        expect([0, 1, 2].map((row) => open.getLinks!({ valueRowIndex: row })[0].href)).toEqual([
          '/row/1',
          '/row/2',
          '/row/0',
        ]);
      });

      it('reads the one frame with a time field when a frame without a time field is first', () => {
        const volume = toDataFrame({ fields: [{ name: 'volume', type: FieldType.number, values: [1, 2] }] });
        const frames = [volume, ohlcFrame()];

        expect(getCandlestickDataIssue(makeContext(frames, 'candlestick'))).toBeUndefined();
        expect(run(frames, 'candlestick')!.series[0]).toMatchObject({
          name: 'BTC',
          data: [
            [10, 18, 5, 20],
            [15, 22, 12, 25],
          ],
        });
        expect(resolveMultiValueSources(makeContext(frames, 'candlestick'))[0].rows).toEqual([0, 1]);
      });

      it('uses the fields of the first frame when two frames have full OHLC fields', () => {
        const second = part('ETH', [0, 60_000], { open: [1, 1], high: [2, 2], low: [0, 0], close: [1, 1] });
        const result = run([ohlcFrame(), second], 'candlestick');

        expect(result!.series).toHaveLength(1);
        expect(result!.series[0]).toMatchObject({
          name: 'BTC',
          data: [
            [10, 18, 5, 20],
            [15, 22, 12, 25],
          ],
        });
      });
    });

    it('places the series on the configured zlevel', () => {
      const ctx = makeContext([ohlcFrame()], 'candlestick');
      const result = multiValueCartesianToEChartsOption({
        ...ctx,
        options: { ...ctx.options, zLevel: { series: 3 } },
      });
      const series = result!.series;
      if (!Array.isArray(series)) {
        throw new Error('Narrow series to array');
      }

      expect(series[0].zlevel).toBe(3);
    });
  });

  describe('boxplot', () => {
    const boxFrame = (fieldNames = ['min', 'q1', 'median', 'q3', 'max']): DataFrame =>
      toDataFrame({
        name: 'latency',
        fields: [
          { name: 'category', type: FieldType.string, values: ['a', 'b'] },
          { name: fieldNames[0], type: FieldType.number, values: [1, 2] },
          { name: fieldNames[1], type: FieldType.number, values: [3, 4] },
          { name: fieldNames[2], type: FieldType.number, values: [5, 6] },
          { name: fieldNames[3], type: FieldType.number, values: [7, 8] },
          { name: fieldNames[4], type: FieldType.number, values: [9, 10] },
        ],
      });

    it('maps named fields to [min, Q1, median, Q3, max] over a category axis', () => {
      const result = run([boxFrame()], 'boxplot');

      expect(result!.categories).toEqual(['a', 'b']);
      expect(result!.series[0]).toMatchObject({
        name: 'latency',
        type: 'boxplot',
        data: [
          [1, 3, 5, 7, 9],
          [2, 4, 6, 8, 10],
        ],
      });
    });

    it('calculates one item for each raw number field of all frames', () => {
      const raw = (name: string, values: Array<number | null>): DataFrame =>
        toDataFrame({ refId: 'A', fields: [{ name, type: FieldType.number, values }] });
      const result = run([raw('h1', [4, 1, null, 3, 2]), raw('h2', [9, 5, 6]), raw('h3', [])], 'boxplot');

      expect(result!.categories).toEqual(['h1', 'h2', 'h3']);
      expect(result!.series).toHaveLength(1);
      expect(result!.series[0]).toMatchObject({
        name: 'A',
        data: [
          [1, 1.75, 2.5, 3.25, 4],
          [5, 5.5, 6, 7.5, 9],
          [null, null, null, null, null],
        ],
      });
    });

    it.each([
      { refIds: ['A', 'B'], name: 'Boxplot' },
      { refIds: ['', ''], name: 'Boxplot' },
      { refIds: [undefined, undefined], name: 'Boxplot' },
      { refIds: ['B', 'B'], name: 'B' },
    ])('names the calculated series $name for the refIds $refIds', ({ refIds, name }) => {
      const frames = refIds.map((refId, i) =>
        toDataFrame({ refId, fields: [{ name: `h${i}`, type: FieldType.number, values: [1, 2] }] })
      );

      expect(run(frames, 'boxplot')!.series[0].name).toBe(name);
    });

    it('does not use the rows of a raw field that are outside the time range', () => {
      const frame = toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: [0, 30_000, 60_000] },
          { name: 'value', type: FieldType.number, values: [1, 2, 100] },
        ],
      });

      expect(run([frame], 'boxplot', timeRange(0, 30_000))!.series[0].data).toEqual([[1, 1.25, 1.5, 1.75, 2]]);
    });

    it('formats the tooltip values of a calculated item with the unit of its field', () => {
      const frame = toDataFrame({
        fields: [
          { name: 'a', type: FieldType.number, values: [1, 2] },
          { name: 'b', type: FieldType.number, values: [1, 2], config: { unit: 'percent' } },
        ],
      });
      const resolve = cartesianChartModule.getTooltipValueFormatter!(makeContext([frame], 'boxplot'));

      expect(resolve({ seriesIndex: 0, dataIndex: 1, dimensionIndex: 0 })(1)).toMatchObject({ text: '1', suffix: '%' });
      expect(resolve({ seriesIndex: 0, dataIndex: 0, dimensionIndex: 0 })(1).suffix).toBeUndefined();
    });

    it('ignores the time range for a categorical (non-time) frame', () => {
      const result = run([boxFrame()], 'boxplot', timeRange(0, 1));

      expect(result!.categories).toEqual(['a', 'b']);
      expect(result!.series[0].data).toHaveLength(2);
    });

    it('returns null with fewer than five numeric fields', () => {
      const frame = toDataFrame({
        fields: [
          { name: 'category', type: FieldType.string, values: ['a'] },
          { name: 'min', type: FieldType.number, values: [1] },
          { name: 'q1', type: FieldType.number, values: [3] },
          { name: 'median', type: FieldType.number, values: [5] },
          { name: 'q3', type: FieldType.number, values: [7] },
        ],
      });

      expect(run([frame], 'boxplot')).toBeNull();
    });

    /** A full boxplot frame with one row for each category. Row `i` has the values `[i, i, i, i, i]`. */
    const queryFrame = (categories: string[], id: { name?: string; refId?: string }): DataFrame =>
      toDataFrame({
        ...id,
        fields: [
          { name: 'category', type: FieldType.string, values: categories },
          ...['min', 'q1', 'median', 'q3', 'max'].map((name) => ({
            name,
            type: FieldType.number,
            values: categories.map((_, i) => i),
          })),
        ],
      });

    it('draws one series for each frame, with a gap for a category that a frame does not have', () => {
      const result = run([queryFrame(['a', 'b'], { name: 'api' }), queryFrame(['c', 'a'], { refId: 'B' })], 'boxplot');

      expect(result!.categories).toEqual(['a', 'b', 'c']);
      expect(result!.series.map((series) => series.name)).toEqual(['api', 'B']);
      expect(result!.series[0].data).toEqual([
        [0, 0, 0, 0, 0],
        [1, 1, 1, 1, 1],
        [null, null, null, null, null],
      ]);
      expect(result!.series[1].data).toEqual([
        [1, 1, 1, 1, 1],
        [null, null, null, null, null],
        [0, 0, 0, 0, 0],
      ]);
    });

    it('reads a color override for each series by name', () => {
      const ctx = makeContext([queryFrame(['a'], { name: 'api' }), queryFrame(['a'], { name: 'db' })], 'boxplot');
      ctx.fieldConfig.overrides = [
        {
          matcher: { id: 'byName', options: 'db' },
          properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: '#123456' } }],
        },
      ];
      const series = multiValueCartesianToEChartsOption(ctx)!.series as Array<{
        itemStyle?: { color?: unknown; borderColor?: unknown };
      }>;

      expect(series[0].itemStyle?.borderColor).not.toBe('#123456');
      expect(series[1].itemStyle).toEqual({
        color: colorManipulator.alpha('#123456', 0.3),
        borderColor: '#123456',
      });
    });

    it('uses the series color for the stroke and its lighter fill for the box', () => {
      const ctx = makeContext([queryFrame(['a'], { name: 'api' })], 'boxplot');
      ctx.fieldConfig.overrides = [
        {
          matcher: { id: 'byName', options: 'api' },
          properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: '#123456' } }],
        },
      ];
      const series = multiValueCartesianToEChartsOption(ctx)!.series as Array<{
        itemStyle?: { color?: unknown; borderColor?: unknown };
      }>;

      expect(series[0].itemStyle?.borderColor).toBe('#123456');
      expect(series[0].itemStyle?.color).toBe(colorManipulator.alpha('#123456', 0.3));
    });

    it.each([
      ['its own opacity', 'rgba(255, 0, 0, 0.5)', 'rgba(255, 0, 0, 0.5)'],
      ['transparent', 'transparent', 'rgba(0,0,0,0)'],
    ])('keeps a series color with %s for the stroke and the fill', (_name, fixedColor, expected) => {
      const ctx = makeContext([queryFrame(['a'], { name: 'api' })], 'boxplot');
      ctx.fieldConfig.overrides = [
        {
          matcher: { id: 'byName', options: 'api' },
          properties: [{ id: 'color', value: { mode: 'fixed', fixedColor } }],
        },
      ];
      const series = multiValueCartesianToEChartsOption(ctx)!.series as Array<{
        itemStyle?: { color?: unknown; borderColor?: unknown };
      }>;

      expect(series[0].itemStyle).toEqual({ color: expected, borderColor: expected });
    });

    it('keeps a series color that is not a color from failing the converter', () => {
      const ctx = makeContext([queryFrame(['a'], { name: 'api' })], 'boxplot');
      ctx.fieldConfig.overrides = [
        {
          matcher: { id: 'byName', options: 'api' },
          properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: 'not-a-color' } }],
        },
      ];
      const option = multiValueCartesianToEChartsOption(ctx);
      const series = option!.series as Array<{ itemStyle?: { color?: unknown; borderColor?: unknown } }>;

      expect(series[0].itemStyle).toEqual({ color: 'not-a-color', borderColor: 'not-a-color' });
    });

    it('maps a tooltip item to the row of its series, and skips a series hidden with the legend', () => {
      const frames = [queryFrame(['a', 'b'], { name: 'api' }), queryFrame(['c', 'a'], { name: 'db' })];
      const ctx = makeContext(frames, 'boxplot');
      const resolve = () => cartesianChartModule.getTooltipFieldResolver!(ctx);

      // Category `a` (data index 0) is row 1 of the second frame.
      expect(resolve()({ seriesIndex: 1, dataIndex: 0, dimensionIndex: 2 })).toEqual({
        field: frames[1].fields[3],
        rowIndex: 1,
      });
      // The first series has no row for category `c`.
      expect(resolve()({ seriesIndex: 0, dataIndex: 2, dimensionIndex: 2 })).toBeUndefined();

      // With `api` hidden, `db` is the only drawn series.
      const hideApi = {
        __systemRef: 'hideSeriesFrom',
        matcher: { id: 'byNames', options: { mode: 'exclude', names: ['db'], prefix: 'All except:', readOnly: true } },
        properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
      };
      ctx.fieldConfig.overrides = [hideApi];
      expect(resolve()({ seriesIndex: 0, dataIndex: 0, dimensionIndex: 2 })?.field).toBe(frames[1].fields[3]);
    });

    it('adds the labels of a frame to a series name that repeats', () => {
      const host = (name: string) => {
        const frame = queryFrame(['a'], { refId: 'A' });
        frame.fields.forEach((field) => (field.labels = { host: name }));
        return frame;
      };
      const result = run([host('h1'), host('h2'), queryFrame(['a'], { refId: 'B' })], 'boxplot');

      expect(result!.series.map((series) => series.name)).toEqual(['A {host="h1"}', 'A {host="h2"}', 'B']);
    });

    it('keeps the name of a frame that another frame gets with a number', () => {
      const named = (name: string) => queryFrame(['a'], { name });
      const names = (frames: DataFrame[]) => run(frames, 'boxplot')!.series.map((series) => series.name);

      // The third frame keeps `A 2`, so a saved override on `A 2` stays on it.
      expect(names([named('A'), named('A'), named('A 2')])).toEqual(['A', 'A 3', 'A 2']);
      expect(names([named('A 2'), named('A'), named('A'), named('A')])).toEqual(['A 2', 'A', 'A 3', 'A 4']);
    });

    it('gives each series a unique name when frames have the same name and no labels, or the same labels', () => {
      const same = () => {
        const frame = queryFrame(['a'], { refId: 'B' });
        frame.fields.forEach((field) => (field.labels = { host: 'h1' }));
        return frame;
      };
      const frames = [
        queryFrame(['a'], { refId: 'A' }),
        queryFrame(['a'], { refId: 'A' }),
        queryFrame(['a'], { refId: 'A' }),
        same(),
        same(),
      ];
      const ctx = makeContext(frames, 'boxplot');
      const names = () =>
        (multiValueCartesianToEChartsOption(ctx)!.series as Array<{ name: string }>).map((series) => series.name);

      expect(names()).toEqual(['A', 'A 2', 'A 3', 'B {host="h1"}', 'B {host="h1"} 2']);

      // A color override on one name colors only that series.
      ctx.fieldConfig.overrides = [
        {
          matcher: { id: 'byName', options: 'A 2' },
          properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: '#123456' } }],
        },
      ];
      const colors = (
        multiValueCartesianToEChartsOption(ctx)!.series as Array<{ itemStyle?: { borderColor?: unknown } }>
      ).map((series) => series.itemStyle?.borderColor);
      expect(colors.filter((color) => color === '#123456')).toHaveLength(1);
      expect(colors[1]).toBe('#123456');
    });

    it('puts the time categories of several frames in time order', () => {
      const timed = (times: number[]): DataFrame =>
        toDataFrame({
          fields: [
            { name: 'time', type: FieldType.time, values: times },
            ...['min', 'q1', 'median', 'q3', 'max'].map((name) => ({ name, type: FieldType.number, values: times })),
          ],
        });
      const result = run([timed([60_000]), timed([0, 30_000])], 'boxplot');

      expect(result!.categories).toEqual([0, 30_000, 60_000].map((time) => new Date(time).toISOString()));
    });

    it('reports a row that is out of order in a frame after the first, with the series name', () => {
      const bad = queryFrame(['a', 'b'], { refId: 'B' });
      bad.fields[2].values = [0, 5];
      const ctx = makeContext([queryFrame(['a'], { refId: 'A' }), bad], 'boxplot');

      expect(getBoxplotDataIssue(ctx)?.message).toBe(
        BOXPLOT_ISSUE_MESSAGES['boxplot-out-of-order'](2, 'q1', 'median', 'B')
      );
    });

    it('joins the frames into one series when no frame has the full field set', () => {
      const part = (names: string[], base: number): DataFrame =>
        toDataFrame({
          fields: [
            { name: 'category', type: FieldType.string, values: ['a', 'b'] },
            ...names.map((name, i) => ({ name, type: FieldType.number, values: [base + i, base + i + 10] })),
          ],
        });
      const frames = [part(['min', 'q1'], 1), part(['median', 'q3', 'max'], 3)];
      const result = run(frames, 'boxplot');

      expect(result!.categories).toEqual(['a', 'b']);
      expect(result!.series).toHaveLength(1);
      expect(result!.series[0].data).toEqual([
        [1, 2, 3, 4, 5],
        [11, 12, 13, 14, 15],
      ]);
      expect(getBoxplotDataIssue(makeContext(frames, 'boxplot'))).toBeUndefined();
    });
  });

  it('returns null when no frame has a numeric field', () => {
    const frame = toDataFrame({
      fields: [{ name: 'category', type: FieldType.string, values: ['a', 'b'] }],
    });

    expect(run([frame], 'candlestick')).toBeNull();
  });
});

describe('resolveMultiValueSeriesType', () => {
  it('detects candlestick from OHLC field names', () => {
    expect(resolveMultiValueSeriesType([ohlcFrame()])).toBe('candlestick');
    expect(framesLookMultiValue([ohlcFrame()])).toBe(true);
  });

  it('detects candlestick case-insensitively', () => {
    expect(resolveMultiValueSeriesType([ohlcFrame(['Open', 'HIGH', 'Low', 'Close'])])).toBe('candlestick');
  });

  it('detects boxplot from a five-number summary (categorical, no time field)', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'category', type: FieldType.string, values: ['a', 'b'] },
        { name: 'min', type: FieldType.number, values: [1, 2] },
        { name: 'q1', type: FieldType.number, values: [3, 4] },
        { name: 'median', type: FieldType.number, values: [5, 6] },
        { name: 'q3', type: FieldType.number, values: [7, 8] },
        { name: 'max', type: FieldType.number, values: [9, 10] },
      ],
    });

    expect(resolveMultiValueSeriesType([frame])).toBe('boxplot');
    expect(framesLookMultiValue([frame])).toBe(true);
  });

  it('does not treat a plain multi-series numeric frame as multi-value (name-based, not count-based)', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [0, 1] },
        { name: 'cpu', type: FieldType.number, values: [1, 2] },
        { name: 'mem', type: FieldType.number, values: [3, 4] },
        { name: 'net', type: FieldType.number, values: [5, 6] },
        { name: 'disk', type: FieldType.number, values: [7, 8] },
        { name: 'io', type: FieldType.number, values: [9, 10] },
      ],
    });

    expect(resolveMultiValueSeriesType([frame])).toBeUndefined();
    expect(framesLookMultiValue([frame])).toBe(false);
  });

  it('returns undefined when no frame has a numeric field', () => {
    const frame = toDataFrame({ fields: [{ name: 'category', type: FieldType.string, values: ['a'] }] });

    expect(resolveMultiValueSeriesType([frame])).toBeUndefined();
  });
});

// The Grafana panel and the standalone renderer both show this issue through `PanelContent` (#779).
describe('getCandlestickDataIssue', () => {
  const withoutTime = toDataFrame({
    fields: [
      { name: 'open', type: FieldType.number, values: [1] },
      { name: 'high', type: FieldType.number, values: [2] },
      { name: 'low', type: FieldType.number, values: [0] },
      { name: 'close', type: FieldType.number, values: [1] },
    ],
  });

  it('gives no issue for OHLC fields with a time field', () => {
    expect(getCandlestickDataIssue(makeContext([ohlcFrame()], 'candlestick'))).toBeUndefined();
  });

  it.each([
    { name: 'no time field', frame: withoutTime, reason: 'candlestick-time-missing' },
    {
      name: 'no number field',
      frame: toDataFrame({ fields: [{ name: 'time', type: FieldType.time, values: [0] }] }),
      reason: 'candlestick-fields-missing',
    },
  ])('gives an issue for $name, also from the cartesian module', ({ frame, reason }) => {
    const ctx = makeContext([frame], 'candlestick');
    expect(getCandlestickDataIssue(ctx)?.reason).toBe(reason);
    expect(cartesianChartModule.getDataIssue?.(ctx)?.reason).toBe(reason);
  });

  it('names the row with high below low', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1, 2] },
        { name: 'open', type: FieldType.number, values: [1, 1] },
        { name: 'high', type: FieldType.number, values: [2, 0] },
        { name: 'low', type: FieldType.number, values: [0, 1] },
        { name: 'close', type: FieldType.number, values: [1, 1] },
      ],
    });
    expect(getCandlestickDataIssue(makeContext([frame], 'candlestick'))).toEqual({
      reason: 'high-below-low',
      message: CANDLESTICK_ISSUE_MESSAGES['high-below-low'](2),
    });
  });

  it('gives no issue for other series types', () => {
    expect(getCandlestickDataIssue(makeContext([withoutTime], 'boxplot'))).toBeUndefined();
  });
});

describe('unnamed fields', () => {
  // A malformed frame: its fields have no `name` (#867).
  const unnamedFrame = (): DataFrame =>
    ({
      length: 2,
      fields: [
        { type: FieldType.string, values: ['a', 'b'], config: {} },
        { type: FieldType.number, values: [1, 2], config: {} },
      ],
    }) as unknown as DataFrame;

  it('does not throw for boxplot', () => {
    expect(() => run([unnamedFrame()], 'boxplot')).not.toThrow();
    expect(() => framesLookMultiValue([unnamedFrame()])).not.toThrow();
  });
});

describe('getBoxplotDataIssue', () => {
  const box = (names: string[], rows: number[][]) =>
    toDataFrame({
      fields: [
        { name: 'service', type: FieldType.string, values: rows.map((_, i) => `s${i}`) },
        ...names.map((name, i) => ({ name, type: FieldType.number, values: rows.map((row) => row[i]) })),
      ],
    });

  it('names the first missing field', () => {
    const frame = box(['min', 'q1', 'q3', 'max'], [[1, 2, 4, 5]]);
    expect(getBoxplotDataIssue(makeContext([frame], 'boxplot'))).toEqual({
      reason: 'boxplot-fields-missing',
      message: BOXPLOT_ISSUE_MESSAGES['boxplot-fields-missing']('median'),
    });
  });

  it('names the row and the pair that are out of order', () => {
    const frame = box(
      ['min', 'q1', 'median', 'q3', 'max'],
      [
        [1, 2, 3, 4, 5],
        [3, 2, 3, 4, 5],
      ]
    );
    expect(getBoxplotDataIssue(makeContext([frame], 'boxplot'))?.message).toBe(
      BOXPLOT_ISSUE_MESSAGES['boxplot-out-of-order'](2, 'min', 'q1')
    );
  });

  it('gives no issue for ordered named fields', () => {
    expect(
      getBoxplotDataIssue(makeContext([box(['min', 'q1', 'median', 'q3', 'max'], [[1, 2, 3, 4, 5]])], 'boxplot'))
    ).toBeUndefined();
  });

  // The panel calculates the five values of raw number fields, so these frames draw.
  it('gives no issue for raw number fields', () => {
    expect(getBoxplotDataIssue(makeContext([box(['a', 'b'], [[5, 4]])], 'boxplot'))).toBeUndefined();
  });

  it('names the first field when the data has no number field', () => {
    expect(getBoxplotDataIssue(makeContext([box([], [[]])], 'boxplot'))?.message).toBe(
      BOXPLOT_ISSUE_MESSAGES['boxplot-fields-missing']('min')
    );
  });
});

describe('rawBoxplotStats', () => {
  it.each([
    // No outlier: the whiskers are the min and the max.
    { values: [4, 1, 3, 2], expected: { box: [1, 1.75, 2.5, 3.25, 4], outliers: [], mean: 2.5 } },
    // 10 is above q3 + 1.5 × IQR (7), and -9 is below q1 - 1.5 × IQR (-1).
    { values: [1, 2, 3, 4, 10], expected: { box: [1, 2, 3, 4, 4], outliers: [10], mean: 4 } },
    { values: [-9, 1, 2, 3, 4, 5, 6], expected: { box: [1, 1.5, 3, 4.5, 6], outliers: [-9], mean: 12 / 7 } },
    // Equal outliers are one point. Null and infinite values are not used.
    {
      values: [1, 1, 1, 1, 1, 1, 1, 1, 9, null, 9, Infinity],
      expected: { box: [1, 1, 1, 1, 1], outliers: [9], mean: 2.6 },
    },
    // The lower whisker does not go into the box: q1 is 75, and 0 is an outlier.
    { values: [0, 100, 101, 102], expected: { box: [75, 75, 100.5, 101.25, 102], outliers: [0], mean: 75.75 } },
    // The sum of the values overflows, and the mean does not.
    { values: [1e308, 1e308], expected: { box: [1e308, 1e308, 1e308, 1e308, 1e308], outliers: [], mean: 1e308 } },
    // A third of the largest number, three times, rounds to more than the largest number.
    {
      values: [Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE],
      expected: { box: new Array(5).fill(Number.MAX_VALUE), outliers: [], mean: Number.MAX_VALUE },
    },
    { values: [], expected: { box: [null, null, null, null, null], outliers: [], mean: null } },
  ])('gives $expected for $values', ({ values, expected }) => {
    expect(rawBoxplotStats(values)).toEqual(expected);
  });

  it('gives a finite mean when the sum overflows and the values have opposite signs', () => {
    const { mean } = rawBoxplotStats([Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE]);

    expect(mean).toBeCloseTo(Number.MAX_VALUE / 3, -295);
  });

  it('gives the outliers as points on the category index of their box, and the means with the option', () => {
    const frame = toDataFrame({
      refId: 'A',
      fields: [
        { name: 'a', type: FieldType.number, values: [1, 2, 3, 4] },
        { name: 'b', type: FieldType.number, values: [1, 2, 3, 4, 10] },
        { name: 'c', type: FieldType.number, values: [] },
      ],
    });
    const ctx = makeContext([frame], 'boxplot');
    const markers = (options: Partial<PanelOptions>) =>
      multiValueCartesianToEChartsOption({ ...ctx, options: { ...ctx.options, ...options } })!.markers;

    expect(markers({})).toMatchObject([{ name: 'Outlier', type: 'scatter', data: [[1, 10]] }]);
    expect(markers({ boxplotShowMean: true })).toMatchObject([
      { name: 'Outlier' },
      {
        name: 'Mean',
        data: [
          [0, 2.5],
          [1, 4],
          [2, null],
        ],
      },
    ]);
    // A five-number frame has no raw values.
    const summary = toDataFrame({
      fields: ['min', 'q1', 'median', 'q3', 'max'].map((name, i) => ({ name, type: FieldType.number, values: [i] })),
    });
    expect(multiValueCartesianToEChartsOption(makeContext([summary], 'boxplot'))!.markers).toEqual([]);
  });

  it('draws the markers only with their box series', () => {
    const frame = toDataFrame({
      refId: 'A',
      fields: [{ name: 'a', type: FieldType.number, values: [1, 2, 3, 4, 10] }],
    });
    const ctx = makeContext([frame], 'boxplot');
    ctx.options.boxplotShowMean = true;
    const seriesTypes = () => {
      const series = cartesianChartModule.buildOption(ctx, { isGrafanaLegend: true })?.series;
      return (Array.isArray(series) ? series : []).map(({ type }) => type);
    };

    expect(seriesTypes()).toEqual(['boxplot', 'scatter', 'scatter']);
    // A legend click on another name hides the series `A`.
    const hideA = {
      __systemRef: 'hideSeriesFrom',
      matcher: { id: 'byNames', options: { mode: 'exclude', names: ['B'], prefix: 'All except:', readOnly: true } },
      properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
    };
    ctx.fieldConfig.overrides = [hideA];
    expect(seriesTypes()).toEqual([]);
  });
});

describe('fiveNumberSummary', () => {
  it.each([
    { values: [4, 1, 3, 2], expected: [1, 1.75, 2.5, 3.25, 4] },
    { values: [9, 5, 6], expected: [5, 5.5, 6, 7.5, 9] },
    // Null and NaN values are not used.
    { values: [null, 5, NaN, 9, undefined, 6], expected: [5, 5.5, 6, 7.5, 9] },
    // Infinite values are not used (a PromQL division by zero gives +Inf).
    { values: [1, Infinity, 2, -Infinity, 3], expected: [1, 1.5, 2, 2.5, 3] },
    // One value: five equal values.
    { values: [7], expected: [7, 7, 7, 7, 7] },
    // An empty group draws no box.
    { values: [], expected: [null, null, null, null, null] },
    { values: [null, NaN], expected: [null, null, null, null, null] },
  ])('gives $expected for $values', ({ values, expected }) => {
    expect(fiveNumberSummary(values)).toEqual(expected);
  });
});
