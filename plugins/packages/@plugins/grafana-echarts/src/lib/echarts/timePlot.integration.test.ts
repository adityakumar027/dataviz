import { createTheme, dateTime, type TimeRange } from '@grafana/data';
import { type StreamLayer } from 'lib/echarts/converters/stream';
import { type EChartsType, init } from 'lib/echarts/echarts';
import { registerTestFamily } from 'test/registerTestFamily';
import { getStreamSingleAxis } from 'lib/echarts/options/stream';
import { getStreamBubbleAxes } from 'lib/echarts/options/streamBubble';
import { getSingleAxisRects } from 'lib/echarts/plotArea';
import { readTimePlot } from 'lib/echarts/timePlot';

registerTestFamily('cartesian');
registerTestFamily('part-to-whole');
registerTestFamily('stream');

const from = 1_700_000_000_000;
const to = from + 3_600_000;
const middle = (from + to) / 2;
const timeRange: TimeRange = { from: dateTime(from), to: dateTime(to), raw: { from: 'now-1h', to: 'now' } };
const theme = createTheme();

// A mounted chart keeps ECharts' timers and animation frames alive until it is
// disposed, and this file mounts one per case. Track them and dispose each one
// after the test so the suite leaves no work running when it ends. #181
const mounted: EChartsType[] = [];

afterEach(() => {
  for (const chart of mounted) {
    if (!chart.isDisposed()) {
      chart.dispose();
    }
  }
  mounted.length = 0;
});

const mount = (option: object) => {
  const chart = init(document.createElement('div'), null, { width: 400, height: 300 });
  chart.setOption({ animation: false, ...option });
  mounted.push(chart);
  return chart;
};

const mountGrid = () =>
  mount({
    grid: { left: 40, right: 10, top: 10, bottom: 30 },
    xAxis: { type: 'time', min: from, max: to },
    yAxis: { type: 'value' },
    series: [
      {
        type: 'line',
        data: [
          [from, 1],
          [to, 2],
        ],
      },
    ],
  });

const mountRiver = () =>
  mount({
    singleAxis: getStreamSingleAxis(timeRange, 'utc', theme),
    series: [
      {
        type: 'themeRiver',
        data: [
          [from, 1, 'a'],
          [to, 2, 'a'],
        ],
      },
    ],
  });

const layer = (name: string): StreamLayer => ({ name, color: 'red', hidden: false, points: [[middle, 1]] });

const mountBubbles = (names: string[]) => {
  const layers = names.map(layer);
  return mount({
    singleAxis: getStreamBubbleAxes(layers, timeRange, 'utc', theme),
    series: layers.map(({ points }, singleAxisIndex) => ({
      type: 'scatter',
      coordinateSystem: 'singleAxis',
      singleAxisIndex,
      data: points,
    })),
  });
};

describe('readTimePlot', () => {
  it.each([
    ['a grid', mountGrid, 100],
    ['a river', mountRiver, 100],
    ['bubbles in rows', () => mountBubbles(['a', 'b', 'c']), 100],
    ['bubbles in one row', () => mountBubbles(['a']), 100],
  ])('converts between a time and an x on %s, and gives no time next to the axis', (_, mountChart, y) => {
    const { rect, timeToX, timeAt } = readTimePlot(mountChart())!;

    expect(timeToX(from)).toBeCloseTo(rect.x, 0);
    expect(timeToX(to)).toBeCloseTo(rect.x + rect.width, 0);
    expect(timeAt(timeToX(middle), y)).toBeCloseTo(middle, 0);
    expect(timeAt(rect.x - 2, y)).toBeNull();
    expect(timeAt(rect.x + rect.width + 2, y)).toBeNull();
  });

  it('covers the river, with no time on the labels of its axis', () => {
    const chart = mountRiver();
    const [axis] = getSingleAxisRects(chart);
    const { rect, timeAt } = readTimePlot(chart)!;

    expect(axis).toMatchObject(rect);
    expect(timeAt(200, axis.y + axis.height - 1)).not.toBeNull();
    expect(timeAt(200, axis.y + axis.height + 1)).toBeNull();
    expect(timeAt(200, axis.y - 1)).toBeNull();
  });

  it.each([[['a', 'b', 'c']], [['a']]])('covers the rows %j of bubbles down to the last axis', (names) => {
    const chart = mountBubbles(names);
    const lastRow = getSingleAxisRects(chart).at(-1)!;
    const { rect } = readTimePlot(chart)!;

    expect(rect.y).toBe(8);
    expect(rect.y + rect.height).toBe(Math.round(lastRow.y + lastRow.height));
  });

  it.each([[['a', 'b', 'c']], [['a']]])('gives a time above, between and below the rows %j of bubbles', (names) => {
    const chart = mountBubbles(names);
    const rows = getSingleAxisRects(chart);
    const { timeAt } = readTimePlot(chart)!;
    const spaceAboveFirstRow = rows[0].y - 8;
    const bottom = rows.at(-1)!.y + rows.at(-1)!.height + spaceAboveFirstRow;

    for (const y of [9, rows[0].y - 10, (rows[0].y + rows.at(-1)!.y) / 2 + 10, bottom - 1]) {
      expect(timeAt(200, y)).not.toBeNull();
    }
    expect(timeAt(200, 7)).toBeNull();
    expect(timeAt(200, bottom + 1)).toBeNull();
  });

  it('gives no plot for a chart with no axis, and for a disposed chart', () => {
    expect(readTimePlot(mount({ series: [{ type: 'pie', data: [1] }] }))).toBeNull();
    for (const chart of [mountGrid(), mountRiver()]) {
      chart.dispose();
      expect(readTimePlot(chart)).toBeNull();
    }
  });
});
