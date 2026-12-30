import { FieldType, toDataFrame } from '@grafana/data';
import { type TopLevelFormatterParams } from 'echarts/types/dist/shared';
import { type TimelineModel } from 'lib/grafana/timeline/types';
import {
  buildTimelineMultiTooltipModel,
  buildTimelineSyncedTooltipModel,
  buildTimelineTooltipModel,
  findTimelineSegment,
  type TimelineItem,
} from './timeline';

const field = toDataFrame({ fields: [{ name: 'state', type: FieldType.string, values: ['OK'] }] }).fields[0];
const items: TimelineItem[] = [
  {
    laneIndex: 0,
    lane: { name: 'server A', field, lineWidth: 0, segments: [] },
    segment: {
      start: Date.UTC(2026, 0, 1, 10, 0),
      end: Date.UTC(2026, 0, 1, 11, 5),
      text: 'OK',
      color: 'green',
      fillColor: 'green',
      textColor: 'white',
      rowIndex: 3,
    },
  },
];

describe('buildTimelineTooltipModel', () => {
  it('shows start - end, the lane value with its swatch, and the duration', () => {
    const model = buildTimelineTooltipModel(items, { timeZone: 'utc' })({ dataIndex: 0 } as TopLevelFormatterParams);
    expect(model.header).toEqual({
      label: '',
      value: '2026-01-01 10:00:00 - \n2026-01-01 11:05:00',
      coordinate: { type: 'time', value: items[0].segment.start },
    });
    expect(model.rows).toEqual([
      { color: 'green', label: 'server A', value: 'OK', source: { field, rowIndex: 3 } },
      { label: 'Duration', value: '1h 5m' },
    ]);
    expect(model.source).toEqual({ field, rowIndex: 3 });
  });

  it('shows the sample time and the lane value only in samples mode', () => {
    const model = buildTimelineTooltipModel(items, { timeZone: 'utc', mode: 'samples' })({
      dataIndex: 0,
    } as TopLevelFormatterParams);
    expect(model.header).toEqual({
      label: '',
      value: '2026-01-01 10:00:00',
      coordinate: { type: 'time', value: items[0].segment.start },
    });
    expect(model.rows).toEqual([{ color: 'green', label: 'server A', value: 'OK', source: { field, rowIndex: 3 } }]);
  });
});

const seg = (start: number, end: number, text: string, rowIndex: number) => ({
  start,
  end,
  text,
  color: text === 'OK' ? 'green' : 'red',
  fillColor: 'x',
  textColor: 'white',
  rowIndex,
});
const lane = (name: string, segments: Array<ReturnType<typeof seg>>) => ({ name, field, lineWidth: 0, segments });
const multiModel: TimelineModel = {
  lanes: [lane('A', [seg(0, 10, 'OK', 0), seg(10, 20, 'ERR', 1)]), lane('B', [seg(15, 20, 'OK', 0)])],
  legendItems: [],
};
describe('findTimelineSegment', () => {
  it('finds the bar that contains the time, with the end excluded', () => {
    expect(findTimelineSegment(multiModel.lanes[0], 10)?.text).toBe('ERR');
    expect(findTimelineSegment(multiModel.lanes[0], 9.9)?.text).toBe('OK');
    expect(findTimelineSegment(multiModel.lanes[0], 20)).toBeUndefined();
  });

  it('finds the sample cell centred on the time in samples mode', () => {
    const samples = lane('S', [seg(10, 10, 'OK', 0), seg(20, 20, 'ERR', 1)]);
    expect(findTimelineSegment(samples, 14, 10)?.text).toBe('OK');
    expect(findTimelineSegment(samples, 16, 10)?.text).toBe('ERR');
    expect(findTimelineSegment(samples, 30, 10)).toBeUndefined();
  });

  it('finds nothing before the first bar, in a gap and in an empty lane', () => {
    const gap = lane('G', [seg(10, 20, 'OK', 0), seg(30, 40, 'ERR', 1)]);
    expect(findTimelineSegment(gap, 9)).toBeUndefined();
    expect(findTimelineSegment(gap, 25)).toBeUndefined();
    expect(findTimelineSegment(gap, 30)?.text).toBe('ERR');
    expect(findTimelineSegment(lane('E', []), 10)).toBeUndefined();
    expect(findTimelineSegment(lane('E', []), 10, 10)).toBeUndefined();
  });

  it('finds the nearest of two sample cells that overlap, and the earlier one at an equal distance', () => {
    const samples = lane('S', [seg(10, 10, 'OK', 0), seg(14, 14, 'ERR', 1)]);
    expect(findTimelineSegment(samples, 13, 10)?.text).toBe('ERR');
    expect(findTimelineSegment(samples, 11, 10)?.text).toBe('OK');
    expect(findTimelineSegment(samples, 12, 10)?.text).toBe('OK');
  });
});

describe('buildTimelineMultiTooltipModel', () => {
  const NO_LANE = -1;
  const produce = buildTimelineMultiTooltipModel(multiModel, { timeZone: 'utc' });

  it('lists the state of each lane at the time under the pointer', () => {
    expect(produce(16, NO_LANE)?.rows).toEqual([
      { color: 'red', label: 'A', value: 'ERR', source: { field, rowIndex: 1 } },
      { color: 'green', label: 'B', value: 'OK', source: { field, rowIndex: 0 } },
    ]);
  });

  it('shows the start of the state of the hovered lane in the header', () => {
    expect(produce(16, 1)?.header).toEqual({
      label: '',
      value: '1970-01-01 00:00:00',
      coordinate: { type: 'time', value: 15 },
    });
    expect(produce(16, 0)?.header.coordinate).toEqual({ type: 'time', value: 10 });
  });

  it('shows the start of the state of the first lane with a state when no lane with a state is hovered', () => {
    expect(produce(16, NO_LANE)?.header.coordinate).toEqual({ type: 'time', value: 10 });
    expect(produce(5, 1)?.header.coordinate).toEqual({ type: 'time', value: 0 });
  });

  it('has the state of the hovered lane as its source, and none when no lane with a state is hovered', () => {
    expect(produce(16, 0)?.source).toEqual({ field, rowIndex: 1 });
    expect(produce(16, 1)?.source).toEqual({ field, rowIndex: 0 });
    expect(produce(16, NO_LANE)?.source).toBeUndefined();
    expect(produce(5, 1)?.source).toBeUndefined();
  });

  it('has no row for a lane with no state at that time', () => {
    expect(produce(5, 0)?.rows.map((row) => row.label)).toEqual(['A']);
  });

  it('has no tooltip when no lane has a state at that time', () => {
    expect(produce(20, 0)).toBeNull();
    expect(produce(-1, NO_LANE)).toBeNull();
  });

  it('shows the sample time of the cell under the pointer in samples mode', () => {
    const samples: TimelineModel = {
      lanes: [lane('S', [seg(10, 10, 'OK', 0), seg(20, 20, 'ERR', 1)])],
      legendItems: [],
    };
    const produceSamples = buildTimelineMultiTooltipModel(samples, { timeZone: 'utc' }, 8);
    expect(produceSamples(13, 0)?.header.coordinate).toEqual({ type: 'time', value: 10 });
    expect(produceSamples(23, 0)?.header.coordinate).toEqual({ type: 'time', value: 20 });
    expect(produceSamples(23, 0)?.rows.map((row) => row.value)).toEqual(['ERR']);
    expect(produceSamples(15, 0)).toBeNull();
  });
});

describe('buildTimelineSyncedTooltipModel', () => {
  const statesAt = (time: number, rangeEnd = 20) =>
    buildTimelineSyncedTooltipModel(multiModel, time, { timeZone: 'utc', rangeEnd });
  const textOf = (model: ReturnType<typeof statesAt>) => model?.rows.map(({ label, value }) => `${label} ${value}`);

  it('lists the state of each lane at the time of another panel, with that time in the header', () => {
    expect(statesAt(16)).toEqual({
      header: { label: '', value: '1970-01-01 00:00:00', coordinate: { type: 'time', value: 16 } },
      rows: [
        { color: 'red', label: 'A', value: 'ERR', source: { field, rowIndex: 1 } },
        { color: 'green', label: 'B', value: 'OK', source: { field, rowIndex: 0 } },
      ],
    });
  });

  it('has no row for a lane with no state, and no tooltip with no row', () => {
    expect(textOf(statesAt(12))).toEqual(['A ERR']);
    expect(statesAt(-1)).toBeNull();
  });

  it('shows the last states at the end of the time range, also a state that starts there', () => {
    expect(textOf(statesAt(20))).toEqual(['A ERR', 'B OK']);

    const startsAtEnd: TimelineModel = {
      lanes: [lane('A', [seg(0, 20, 'OK', 0), seg(20, 20, 'ERR', 1)])],
      legendItems: [],
    };
    const model = buildTimelineSyncedTooltipModel(startsAtEnd, 20, { timeZone: 'utc', rangeEnd: 20 });
    expect(textOf(model)).toEqual(['A ERR']);
  });

  it('ends a state before a gap in the time range', () => {
    expect(statesAt(20, 30)).toBeNull();
  });

  const samples = (...times: number[]) => times.map((time, i) => seg(time, time, time === 20 ? 'ERR' : 'OK', i));
  const sampleModel: TimelineModel = {
    lanes: [lane('A', samples(10, 20, 30)), lane('B', samples(10, 30, 40))],
    legendItems: [],
    sampleInterval: 10,
  };
  const samplesAt = (time: number) =>
    buildTimelineSyncedTooltipModel(sampleModel, time, { timeZone: 'utc', rangeEnd: 40 });

  it('lists the nearest sample in samples mode, with the sample time in the header', () => {
    expect(samplesAt(14)).toEqual({
      header: { label: '', value: '1970-01-01 00:00:00', coordinate: { type: 'time', value: 10 } },
      rows: [
        { color: 'green', label: 'A', value: 'OK', source: { field, rowIndex: 0 } },
        { color: 'green', label: 'B', value: 'OK', source: { field, rowIndex: 0 } },
      ],
    });
  });

  it('lists only the lanes with a value in that sample', () => {
    expect(textOf(samplesAt(19))).toEqual(['A ERR']);
    expect(textOf(samplesAt(25))).toEqual(['A ERR']);
  });

  it('lists the nearest sample of all lanes when the lanes have samples at different times', () => {
    const model: TimelineModel = {
      ...sampleModel,
      lanes: [lane('A', samples(10, 20)), lane('B', samples(14))],
    };
    const tooltip = buildTimelineSyncedTooltipModel(model, 13, { timeZone: 'utc', rangeEnd: 40 });
    expect(tooltip?.header.coordinate?.value).toBe(14);
    expect(textOf(tooltip)).toEqual(['B OK']);
  });

  it('shows no sample that is more than half of the interval away', () => {
    expect(textOf(samplesAt(45))).toEqual(['B OK']);
    expect(samplesAt(46)).toBeNull();
    expect(samplesAt(4)).toBeNull();
  });
});
