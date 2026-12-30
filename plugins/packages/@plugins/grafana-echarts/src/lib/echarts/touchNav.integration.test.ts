import { init } from 'lib/echarts/echarts';
import { registerTestFamily } from 'test/registerTestFamily';
import { drawDragLine, readGridRect, readNavGrid, type Rect, stepAcross } from './touchNav';

registerTestFamily('cartesian');

const mount = (option: object) => {
  const chart = init(document.createElement('div'), null, { width: 400, height: 300 });
  chart.setOption({ animation: false, grid: { left: 40, right: 10, top: 10, bottom: 30 }, ...option });
  return chart;
};

describe('readNavGrid on a drawn chart', () => {
  it('reads the points of time series lines', () => {
    const t0 = 1_700_000_000_000;
    const xs = [0, 1, 2, 3].map((i) => t0 + i * 60_000);
    const values = [
      [1, 2, 3, 4],
      [5, 6, 7, 8],
      [3, 3, 3, 3],
    ];
    const chart = mount({
      xAxis: { type: 'time' },
      yAxis: { type: 'value' },
      series: values.map((ys) => ({ type: 'line', data: ys.map((y, i) => [xs[i], y]) })),
    });
    const grid = readNavGrid(chart, { series: values.map((y) => ({ x: xs, y })), horizontal: false });
    expect(grid.along).toBe(0);
    const p0 = grid.pixel({ seriesIndex: 0, dataIndex: 0 });
    const p1 = grid.pixel({ seriesIndex: 0, dataIndex: 1 });
    expect(p0).not.toBeNull();
    expect(p1![0]).toBeGreaterThan(p0![0]);
    expect(grid.nearest(0, p1![0] + 2)).toEqual({ seriesIndex: 0, dataIndex: 1 });
    // Up from series 0 (value 2) is series 2 (3), then series 1 (6); back down is series 2.
    const up = stepAcross(grid, { seriesIndex: 0, dataIndex: 1 }, -1);
    expect(up).toEqual({ seriesIndex: 2, dataIndex: 1 });
    expect(stepAcross(grid, up!, -1)).toEqual({ seriesIndex: 1, dataIndex: 1 });
    expect(stepAcross(grid, { seriesIndex: 1, dataIndex: 1 }, 1)).toEqual({ seriesIndex: 2, dataIndex: 1 });
    // The rectangle that ECharts keeps for the grid, read here from the model with no helper.
    const own = (
      chart as unknown as {
        getModel(): { getComponent(type: string, index: number): { coordinateSystem: { getRect(): Rect } } };
      }
    )
      .getModel()
      .getComponent('grid', 0)
      .coordinateSystem.getRect();
    const found = readGridRect(chart)!;
    expect(found).toMatchObject({ x: 40, y: 10, height: 260 });
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(found[key] - own[key])).toBeLessThanOrEqual(1);
    }
    chart.dispose();
  });

  it('gives no item for a chart with no points', () => {
    const chart = mount({ xAxis: { type: 'value' }, yAxis: { type: 'value' }, series: [{ type: 'line', data: [] }] });
    const grid = readNavGrid(chart, undefined);
    expect(grid.pixel({ seriesIndex: 0, dataIndex: 0 })).toBeNull();
    expect(grid.nearest(0, 100)).toBeNull();
    chart.dispose();
  });

  it('puts a stacked bar at the end that ECharts draws, and steps between the stacked fields', () => {
    const chart = mount({
      xAxis: { type: 'category', data: ['a', 'b'] },
      yAxis: { type: 'value' },
      series: [
        { type: 'bar', stack: 's', data: [1, 2] },
        { type: 'bar', stack: 's', data: [3, 4] },
      ],
    });
    // The points give the top of each bar of the stack (see `categoryPoints`).
    const grid = readNavGrid(chart, {
      series: [
        { x: [0, 1], y: [1, 2] },
        { x: [0, 1], y: [4, 6] },
      ],
      horizontal: false,
    });
    const bars = chart
      .getZr()
      .storage.getDisplayList(true)
      .flatMap((e) => (e.type === 'rect' && 'shape' in e ? [e.shape as { y: number; height: number }] : []));
    // The top of the highest bar that ECharts drew is the top of the stack at category `b`.
    const top = Math.min(...bars.flatMap(({ y, height }) => [y, y + height]));
    expect(grid.pixel({ seriesIndex: 1, dataIndex: 1 })![1]).toBeCloseTo(top, 3);
    expect(stepAcross(grid, { seriesIndex: 0, dataIndex: 1 }, -1)).toEqual({ seriesIndex: 1, dataIndex: 1 });
    expect(stepAcross(grid, { seriesIndex: 1, dataIndex: 1 }, -1)).toBeNull();
    chart.dispose();
  });

  it('draws one crosshair line across the plot, and removes it', () => {
    const chart = mount({
      axisPointer: { show: true },
      xAxis: { type: 'time' },
      yAxis: { type: 'value' },
      series: [{ type: 'line', data: [[1_700_000_000_000, 1]] }],
    });
    const lines = () =>
      chart
        .getZr()
        .storage.getDisplayList(true)
        .filter((e) => e.z === 10000)
        .map((e) => ('shape' in e ? e.shape : null));
    const grid = readGridRect(chart)!;
    const line = drawDragLine(chart, 'vertical', { stroke: 'red' });
    line.move([100, 50]);
    expect(lines()).toEqual([expect.objectContaining({ x1: 100, x2: 100, y1: grid.y, y2: grid.y + grid.height })]);
    line.clear();
    expect(lines()).toEqual([]);
    chart.dispose();
  });

  describe('nearest, when the row under the finger is a gap', () => {
    const t0 = 1_700_000_000_000;
    /** One line with a point at each of `seconds`, and the row that `nearest` gives for a finger at a second. */
    const line = (seconds: number[], ys: Array<number | null>) => {
      const xs = seconds.map((s) => t0 + s * 1000);
      const chart = mount({
        xAxis: { type: 'time', min: xs[0], max: xs[xs.length - 1] },
        yAxis: { type: 'value' },
        series: [{ type: 'line', data: xs.map((x, i) => [x, ys[i]]) }],
      });
      const grid = readNavGrid(chart, { series: [{ x: xs, y: ys }], horizontal: false });
      const rowAt = (second: number) =>
        grid.nearest(0, chart.convertToPixel({ xAxisIndex: 0 }, t0 + second * 1000))?.dataIndex;
      return { chart, rowAt };
    };

    it('gives the drawn row that is nearer in time, not nearer in rows', () => {
      const { chart, rowAt } = line([0, 100, 101], [1, null, 2]);
      expect(rowAt(100)).toBe(2);
      chart.dispose();
    });

    it('gives the drawn row on the nearer side of the gap', () => {
      const { chart, rowAt } = line([0, 60, 120], [0, null, 2]);
      expect(rowAt(55)).toBe(0);
      expect(rowAt(65)).toBe(2);
      chart.dispose();
    });

    it('finds the ends of a gap of many rows', () => {
      const seconds = Array.from({ length: 200 }, (_, i) => i);
      const { chart, rowAt } = line(
        seconds,
        seconds.map((s) => (s === 0 || s === 199 ? 1 : null))
      );
      expect(rowAt(70)).toBe(0);
      expect(rowAt(120)).toBe(199);
      chart.dispose();
    });

    it('gives the one drawn row, and no row for a series with no drawn row', () => {
      const one = line([0, 1, 2], [5, null, null]);
      expect(one.rowAt(2)).toBe(0);
      one.chart.dispose();
      const none = line([0, 1, 2], [null, null, null]);
      expect(none.rowAt(1)).toBeUndefined();
      none.chart.dispose();
    });
  });

  it('finds the drawn point under the pixel by binary search', () => {
    const t0 = 1_700_000_000_000;
    const chart = mount({
      xAxis: { type: 'time' },
      yAxis: { type: 'value' },
      series: [{ type: 'line', data: [0, 1, 2].map((i) => [t0 + i * 60_000, i]) }],
    });
    const grid = readNavGrid(chart, {
      series: [{ x: [t0, t0 + 60_000, t0 + 120_000], y: [0, 1, 2] }],
      horizontal: false,
    });
    const middle = chart.convertToPixel({ seriesIndex: 0 }, [t0 + 60_000, 1]) as number[];
    expect(grid.nearest(0, middle[0])?.dataIndex).toBe(1);
    chart.dispose();
  });

  it('follows y for horizontal bars', () => {
    const chart = mount({
      yAxis: { type: 'category', data: ['a', 'b', 'c'] },
      xAxis: { type: 'value' },
      series: [{ type: 'bar', data: [1, 2, 3] }],
    });
    const grid = readNavGrid(chart, { series: [{ x: [0, 1, 2], y: [1, 2, 3] }], horizontal: true });
    expect(grid.along).toBe(1);
    const b = grid.pixel({ seriesIndex: 0, dataIndex: 1 })!;
    const c = grid.pixel({ seriesIndex: 0, dataIndex: 2 })!;
    // The longer bar ends further right, on another row.
    expect(c[0]).toBeGreaterThan(b[0]);
    expect(c[1]).not.toBeCloseTo(b[1], 0);
    expect(grid.nearest(0, b[1])).toEqual({ seriesIndex: 0, dataIndex: 1 });
    chart.dispose();
  });
});
