import { type DataFrame, FieldType, getFieldDisplayName, toDataFrame } from '@grafana/data';
import { type PanelOptions } from 'types';
import { applySeriesMapping } from './seriesMapping';

type SeriesConfig = NonNullable<PanelOptions['series']>[number];

const byName = (options: string) => ({ matcher: { id: 'byName', options } });
const frameAt = (options: number) => ({ matcher: { id: 'byIndex', options } });
const xy = (x: string, y: string, name?: string, frame = 0): SeriesConfig => ({
  frame: frameAt(frame),
  x: byName(x),
  y: byName(y),
  ...(name && { name: { fixed: name } }),
});

const numbers = (...names: string[]) =>
  toDataFrame({ fields: names.map((name) => ({ name, type: FieldType.number, values: [1, 2] })) });
const timeFrame = () =>
  toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: [1, 2] },
      { name: 'a', type: FieldType.number, values: [1, 2] },
      { name: 'b', type: FieldType.number, values: [3, 4] },
      { name: 'host', type: FieldType.string, values: ['x', 'y'] },
    ],
  });

const fieldTypes = (frames: DataFrame[]) =>
  frames.map((frame) => frame.fields.map(({ name, type }) => `${name}:${type}`));
const shownNames = (...args: Parameters<typeof applySeriesMapping>) => [
  ...(applySeriesMapping(...args).seriesNames?.values() ?? []),
];

describe('applySeriesMapping', () => {
  it('does not change the frames of a panel that is not a scatter, or of an Auto scatter with a time field', () => {
    const frames = [timeFrame()];
    expect(applySeriesMapping(frames, 'line', { mapping: 'manual', series: [xy('a', 'b')] })).toEqual({ frames });
    expect(applySeriesMapping(frames, 'scatter', { mapping: 'auto', series: [{}] }).frames).toBe(frames);
  });

  it.each([undefined, [], [{}]])(
    'draws each number field against the first one in Auto mode, with series %j',
    (series) => {
      const { frames, seriesNames } = applySeriesMapping([numbers('x', 'a', 'b')], 'scatter', { series });
      expect(fieldTypes(frames)).toEqual([['x:number', 'a:number', 'b:number']]);
      expect([...seriesNames!.values()]).toEqual(['a', 'b']);
    }
  );

  it('uses the saved X field in Auto mode, also with a time field', () => {
    const { frames } = applySeriesMapping([timeFrame()], 'scatter', { mapping: 'auto', series: [{ x: byName('b') }] });
    expect(fieldTypes(frames)).toEqual([['b:number', 'time:other', 'a:number', 'host:string']]);
  });

  it.each<[string, SeriesConfig, string[][]]>([
    ['frame and Y field', { frame: frameAt(0), y: byName('a') }, [['time:time', 'a:number', 'b:other', 'host:string']]],
    ['frame', { frame: frameAt(0) }, [['time:time', 'a:number', 'b:number', 'host:string']]],
    [
      'Y field',
      { y: byName('a') },
      [
        ['time:time', 'a:number', 'b:other', 'host:string'],
        ['time:time', 'a:number', 'b:other', 'host:string'],
      ],
    ],
  ])('keeps the time field as X in Auto mode with a saved %s', (_part, config, expected) => {
    const { frames } = applySeriesMapping([timeFrame(), timeFrame()], 'scatter', { mapping: 'auto', series: [config] });
    expect(fieldTypes(frames)).toEqual(expected);
  });

  it('makes one frame for each Manual series: X first, and only X and Y are number or time fields', () => {
    const { frames, seriesNames } = applySeriesMapping([timeFrame()], 'scatter', {
      mapping: 'manual',
      series: [xy('b', 'a', 'first'), xy('time', 'b', 'second')],
    });
    expect(fieldTypes(frames)).toEqual([
      ['b:number', 'time:other', 'a:number', 'host:string'],
      ['time:time', 'a:other', 'b:number', 'host:string'],
    ]);
    expect([...seriesNames!].map(([field, name]) => [field.name, field.state?.seriesIndex, name])).toEqual([
      ['a', 0, 'first'],
      ['b', 1, 'second'],
    ]);
  });

  it('reads the Manual fields from the frame of the series', () => {
    const { frames } = applySeriesMapping([numbers('x', 'a'), numbers('x', 'b')], 'scatter', {
      mapping: 'manual',
      series: [xy('x', 'b', undefined, 1)],
    });
    expect(fieldTypes(frames)).toEqual([['x:number', 'b:number']]);
  });

  it.each<[string, SeriesConfig]>([
    ['frame', { x: byName('x'), y: byName('a') }],
    ['X field', { frame: frameAt(0), y: byName('a') }],
    ['Y field', { frame: frameAt(0), x: byName('x') }],
  ])('draws no Manual series for a config with no %s', (_part, config) => {
    const result = applySeriesMapping([numbers('x', 'a')], 'scatter', { mapping: 'manual', series: [config] });
    expect(result).toEqual({ frames: [], seriesNames: new Map() });
  });

  it('keeps the display name that the data gives, because the overrides match it', () => {
    const named = (name: string) => ({ ...numbers('x', 'value'), name });
    const data = [named('q1'), named('q2')];
    const { frames } = applySeriesMapping(data, 'scatter', { mapping: 'manual', series: [xy('x', 'q2 value', '', 1)] });
    expect(getFieldDisplayName(frames[0].fields[1], frames[0], frames)).toBe('q2 value');
  });

  describe('series names', () => {
    it.each([
      ['the common prefix', ['server cpu', 'server mem'], ['cpu', 'mem']],
      ['the common suffix, also of names with a different length', ['cpu max total', 'mem total'], ['cpu max', 'mem']],
      ['nothing from one name', ['server cpu'], ['server cpu']],
      ['nothing when a name has only common words', ['cpu', 'cpu max'], ['cpu', 'cpu max']],
      ['nothing when the prefix and the suffix overlap', ['a b a', 'a b b a'], ['a b a', 'a b b a']],
    ])('removes %s', (_name, fields, expected) => {
      expect(shownNames([numbers('x', ...fields)], 'scatter', {})).toEqual(expected);
    });

    it('does not count a field that an override hides, for the names and for the palette, as core', () => {
      const hideFrom = { id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } };
      const { seriesNames } = applySeriesMapping(
        [numbers('x', 'price', 'server cpu', 'server mem')],
        'scatter',
        {},
        { defaults: {}, overrides: [{ ...byName('price'), properties: [hideFrom] }] }
      );
      expect([...seriesNames!].map(([field, name]) => [name, field.state?.seriesIndex])).toEqual([
        ['cpu', 0],
        ['mem', 1],
      ]);
    });

    it('accepts a saved name that is a number', () => {
      const series = [xy('x', 'a', 2024 as unknown as string), xy('x', 'b', 2025 as unknown as string)];
      expect(shownNames([numbers('x', 'a', 'b')], 'scatter', { mapping: 'manual', series })).toEqual(['2024', '2025']);
    });
  });
});
