/**
 * Proximity hit-testing against a live ECharts instance, so the pixel maths runs
 * through the real coordinate system (axis bounds, multiple y axes) rather than
 * a stubbed one. Pixel expectations are derived from `convertToPixel` rather
 * than hard-coded, so they survive layout changes.
 */
import {
  createTheme,
  type DataFrame,
  dateTime,
  FieldType,
  type TimeRange,
  toDataFrame,
  type ValueFormatter,
} from '@grafana/data';
import {
  GraphTransform,
  LegendDisplayMode,
  StackingMode,
  TooltipDisplayMode,
  type VizLegendOptions,
} from '@grafana/schema';
import { seriesTypePath } from 'editor/constants';
import { cartesianChartModule } from 'lib/echarts/charts/cartesian';
import { type ChartContext } from 'lib/echarts/charts/types';
import { type EChartsType, init } from 'lib/echarts/echarts';
import { registerTestFamily } from 'test/registerTestFamily';
import { buildPanelChartOption } from 'lib/echarts/options/panelOption';
import { type PanelOptions } from 'types';
import { FOCUS_PROXIMITY_PX, findHoveredPoint, nearestIndex, type SeriesPoints } from './proximity';

registerTestFamily('cartesian');

const FROM = 1783137094497;
const TO = 1783147894497;
const timeRange: TimeRange = { from: dateTime(FROM), to: dateTime(TO), raw: { from: 'now-3h', to: 'now' } };
const formatValue: ValueFormatter = (value) => ({ text: String(value) });
const legend: VizLegendOptions = {
  showLegend: true,
  displayMode: LegendDisplayMode.List,
  placement: 'bottom',
  calcs: [],
};

/** Five evenly spaced timestamps across the panel range. */
const TIMES = [0, 1, 2, 3, 4].map((i) => FROM + ((TO - FROM) * i) / 4);

const frameOf = (values: Record<string, Array<number | null>>): DataFrame =>
  toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: TIMES },
      ...Object.entries(values).map(([name, vals]) => ({ name, type: FieldType.number, values: vals })),
    ],
  });

const makeContext = (
  frames: DataFrame[],
  mode = TooltipDisplayMode.Single,
  options?: Partial<PanelOptions>
): ChartContext => ({
  frames,
  theme: createTheme(),
  timeZone: 'utc',
  timeRange,
  options: {
    [seriesTypePath]: 'line',
    legend,
    tooltip: { mode, sort: undefined, hideZeros: false },
    ...options,
  } as unknown as PanelOptions,
  seriesType: 'line',
  formatValue,
  replaceVariables: (value: string) => value,
  fieldConfig: { defaults: {}, overrides: [] },
});

/** Mount a live 400x300 chart for `frames` and return it with the hover points of its module. */
function mount(
  frames: DataFrame[],
  mode = TooltipDisplayMode.Single,
  patchAxisPointer?: Record<string, unknown>,
  options?: Partial<PanelOptions>
): { chart: EChartsType; series: SeriesPoints[] } {
  const ctx = makeContext(frames, mode, options);
  // Non-null: every fixture here is a cartesian frame the family can draw.
  const option = buildPanelChartOption(ctx, { isGrafanaLegend: true })!;
  if (patchAxisPointer) {
    Object.assign(option.axisPointer as object, patchAxisPointer);
    Object.assign((option.tooltip as { axisPointer: object }).axisPointer, patchAxisPointer);
  }
  const dom = document.createElement('div');
  dom.style.width = '400px';
  dom.style.height = '300px';
  document.body.appendChild(dom);
  const chart = init(dom);
  chart.setOption(option, { notMerge: true });

  return { chart, series: cartesianChartModule.getHoverPoints!(ctx)! };
}

/** The pixel position where ECharts draws one point of a line series (the `points` layout of the series). */
const drawnPixelOf = (chart: EChartsType, seriesIndex: number, dataIndex: number) => {
  const points = (
    chart as unknown as {
      getModel(): { getSeriesByIndex(index: number): { getData(): { getLayout(key: string): ArrayLike<number> } } };
    }
  )
    .getModel()
    .getSeriesByIndex(seriesIndex)
    .getData()
    .getLayout('points');
  return { x: points[dataIndex * 2], y: points[dataIndex * 2 + 1] };
};

/** Pixel position of one datapoint, as the chart lays it out. */
const pixelOf = (chart: EChartsType, series: SeriesPoints[], seriesIndex: number, dataIndex: number) => {
  const [x, y] = chart.convertToPixel({ seriesIndex }, [
    series[seriesIndex].x[dataIndex],
    series[seriesIndex].y[dataIndex] as number,
  ]) as number[];
  return { x, y };
};

describe('nearestIndex', () => {
  it('returns -1 for an empty series', () => {
    expect(nearestIndex([], 5)).toBe(-1);
  });

  it('finds the closest value and clamps outside the range', () => {
    const xs = [0, 10, 20, 30];
    expect(nearestIndex(xs, -100)).toBe(0);
    expect(nearestIndex(xs, 9)).toBe(1);
    expect(nearestIndex(xs, 11)).toBe(1);
    expect(nearestIndex(xs, 16)).toBe(2);
    expect(nearestIndex(xs, 999)).toBe(3);
  });

  it('breaks an exact midpoint tie toward the lower index', () => {
    expect(nearestIndex([0, 10], 5)).toBe(0);
  });
});

describe('findHoveredPoint', () => {
  let chart: EChartsType | undefined;
  afterEach(() => {
    chart?.dispose();
    chart = undefined;
  });

  it('resolves the point directly under the cursor', () => {
    const mounted = mount([frameOf({ a: [10, 20, 30, 40, 50] })]);
    chart = mounted.chart;
    const target = pixelOf(chart, mounted.series, 0, 2);

    expect(findHoveredPoint(chart, target, mounted.series)).toMatchObject({ seriesIndex: 0, dataIndex: 2 });
  });

  it('resolves a point the cursor is only near, within the focus band', () => {
    const mounted = mount([frameOf({ a: [10, 20, 30, 40, 50] })]);
    chart = mounted.chart;
    const target = pixelOf(chart, mounted.series, 0, 2);

    const near = findHoveredPoint(chart, { x: target.x, y: target.y - (FOCUS_PROXIMITY_PX - 5) }, mounted.series);
    expect(near).toMatchObject({ seriesIndex: 0, dataIndex: 2 });
  });

  it('reports no hit beyond the focus band, so Single mode shows nothing', () => {
    const mounted = mount([frameOf({ a: [10, 20, 30, 40, 50] })]);
    chart = mounted.chart;
    const target = pixelOf(chart, mounted.series, 0, 2);

    expect(findHoveredPoint(chart, { x: target.x, y: target.y - (FOCUS_PROXIMITY_PX + 5) }, mounted.series)).toBeNull();
  });

  it('is unbounded horizontally: snaps to a far-off x while vertically close', () => {
    // A single flat series: anywhere along its height the nearest point wins,
    // however far the cursor is from that point horizontally.
    const mounted = mount([frameOf({ a: [10, 10, 10, 10, 10] })]);
    chart = mounted.chart;
    const first = pixelOf(chart, mounted.series, 0, 0);
    const last = pixelOf(chart, mounted.series, 0, 4);

    // Just inside the grid on the left, at the line's height -> nearest is idx 0.
    expect(findHoveredPoint(chart, { x: first.x + 1, y: first.y }, mounted.series)).toMatchObject({ dataIndex: 0 });
    // Same, at the right edge -> nearest is idx 4.
    expect(findHoveredPoint(chart, { x: last.x - 1, y: last.y }, mounted.series)).toMatchObject({ dataIndex: 4 });
  });

  it('picks the vertically closest series when several overlap in x', () => {
    const mounted = mount([frameOf({ low: [10, 10, 10, 10, 10], high: [90, 90, 90, 90, 90] })]);
    chart = mounted.chart;
    const low = pixelOf(chart, mounted.series, 0, 2);
    const high = pixelOf(chart, mounted.series, 1, 2);

    expect(findHoveredPoint(chart, low, mounted.series)).toMatchObject({ seriesIndex: 0, dataIndex: 2 });
    expect(findHoveredPoint(chart, high, mounted.series)).toMatchObject({ seriesIndex: 1, dataIndex: 2 });

    // Just above the low line, still nearer to it than to the high one.
    expect(findHoveredPoint(chart, { x: low.x, y: low.y - 10 }, mounted.series)).toMatchObject({ seriesIndex: 0 });
  });

  it('breaks a vertical tie toward the lower series index', () => {
    const mounted = mount([frameOf({ a: [50, 50, 50, 50, 50], b: [50, 50, 50, 50, 50] })]);
    chart = mounted.chart;
    const target = pixelOf(chart, mounted.series, 0, 2);

    expect(findHoveredPoint(chart, target, mounted.series)).toMatchObject({ seriesIndex: 0 });
  });

  it('skips gaps and scans outward to a real point', () => {
    const mounted = mount([frameOf({ a: [10, 10, null, 10, 10] })]);
    chart = mounted.chart;
    const gapX = chart.convertToPixel({ seriesIndex: 0 }, [TIMES[2], 10]) as number[];
    const neighbour = pixelOf(chart, mounted.series, 0, 1);

    // Hovering the gap itself resolves to a neighbouring real point, never index 2.
    const hit = findHoveredPoint(chart, { x: gapX[0], y: neighbour.y }, mounted.series);
    expect(hit?.dataIndex).not.toBe(2);
  });

  it('returns null outside the plot grid', () => {
    const mounted = mount([frameOf({ a: [10, 20, 30, 40, 50] })]);
    chart = mounted.chart;

    expect(findHoveredPoint(chart, { x: 1, y: 1 }, mounted.series)).toBeNull();
  });

  it('honours an explicit hoverProximity as both the x and the y limit', () => {
    const mounted = mount([frameOf({ a: [10, 10, 10, 10, 10] })]);
    chart = mounted.chart;
    const target = pixelOf(chart, mounted.series, 0, 2);

    // Vertically inside the default band but outside a tight explicit one.
    expect(findHoveredPoint(chart, { x: target.x, y: target.y - 20 }, mounted.series)).not.toBeNull();
    expect(
      findHoveredPoint(chart, { x: target.x, y: target.y - 20 }, mounted.series, { hoverProximity: 10 })
    ).toBeNull();

    // Horizontally far from any point: allowed by default, rejected when limited.
    const between = { x: (pixelOf(chart, mounted.series, 0, 2).x + pixelOf(chart, mounted.series, 0, 3).x) / 2 };
    expect(findHoveredPoint(chart, { x: between.x, y: target.y }, mounted.series)).not.toBeNull();
    expect(findHoveredPoint(chart, { x: between.x, y: target.y }, mounted.series, { hoverProximity: 5 })).toBeNull();
  });

  it('the All-mode axis pointer emphasises no series of its own', () => {
    // ECharts' axis pointer highlights *every* series at the snapped x, which
    // would light up a whole column of points instead of the one focused point.
    // `triggerEmphasis: false` (set in `getCrosshairAxisPointer`) suppresses it,
    // leaving the tooltip's own single `highlight` as the only marker.
    const frames = [frameOf({ a: [10, 20, 30, 40, 50], b: [60, 70, 80, 90, 95] })];

    const highlightsFor = (patchAxisPointer?: Record<string, unknown>) => {
      const mounted = mount(frames, TooltipDisplayMode.Multi, patchAxisPointer);
      const batches: unknown[] = [];
      mounted.chart.on('highlight', (params) => {
        batches.push(params);
      });
      const at = pixelOf(mounted.chart, mounted.series, 0, 2);
      mounted.chart.dispatchAction({ type: 'updateAxisPointer', x: at.x, y: at.y });
      mounted.chart.dispose();
      return batches;
    };

    // Control: with ECharts' default the axis pointer does emphasise on its own,
    // which is the behaviour being suppressed.
    expect(highlightsFor({ triggerEmphasis: true })).not.toHaveLength(0);
    // As shipped: nothing is emphasised by the axis pointer.
    expect(highlightsFor()).toHaveLength(0);
  });

  it('keeps the tooltip’s own highlight through an axis-pointer update', () => {
    // The axis pointer reconciles its emphasis by downplaying whatever it
    // highlighted last. That bookkeeping must not reach the point the tooltip
    // highlighted itself, or the marker would be wiped on the next mouse move.
    const mounted = mount([frameOf({ a: [10, 20, 30, 40, 50], b: [60, 70, 80, 90, 95] })], TooltipDisplayMode.Multi);
    chart = mounted.chart;
    const downplayed: unknown[] = [];

    chart.dispatchAction({ type: 'highlight', seriesIndex: 1, dataIndex: 2 });
    chart.on('downplay', (params) => {
      downplayed.push(params);
    });

    const at = pixelOf(chart, mounted.series, 0, 2);
    chart.dispatchAction({ type: 'updateAxisPointer', x: at.x, y: at.y });

    expect(downplayed).toHaveLength(0);
  });

  it('resolves per-series y axes independently', () => {
    // Distinct units put each field on its own y axis; a shared-axis assumption
    // would compute the wrong pixel for at least one of them. The two series run
    // in opposite directions so that no index maps them to the same pixel — with
    // proportional values each axis would scale them onto identical heights.
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: TIMES },
        { name: 'bytes', type: FieldType.number, values: [100, 200, 300, 400, 500], config: { unit: 'bytes' } },
        { name: 'pct', type: FieldType.number, values: [5, 4, 3, 2, 1], config: { unit: 'percentunit' } },
      ],
    });
    const mounted = mount([frame]);
    chart = mounted.chart;

    expect(findHoveredPoint(chart, pixelOf(chart, mounted.series, 0, 1), mounted.series)).toMatchObject({
      seriesIndex: 0,
      dataIndex: 1,
    });
    expect(findHoveredPoint(chart, pixelOf(chart, mounted.series, 1, 3), mounted.series)).toMatchObject({
      seriesIndex: 1,
      dataIndex: 3,
    });
  });

  it('finds a "Constant" line at a time that is not the time of its first value', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: TIMES },
        { name: 'a', type: FieldType.number, values: [40, 50, 60, 50, 40] },
        {
          name: 'limit',
          type: FieldType.number,
          values: [4, 7, 2, 9, 1],
          config: { custom: { transform: GraphTransform.Constant } },
        },
      ],
    });
    const mounted = mount([frame]);
    chart = mounted.chart;
    // On the line (the first value, 4) at the second time. The series draws no point there.
    const [x, y] = chart.convertToPixel({ seriesIndex: 1 }, [TIMES[1], 4]) as number[];

    expect(findHoveredPoint(chart, { x, y }, mounted.series)).toMatchObject({ seriesIndex: 1, dataIndex: 1 });
  });

  describe('drawn data', () => {
    const stacked = (mode: StackingMode) => ({ stacking: mode }) as Partial<PanelOptions>;

    it('measures a stacked line at the top of its stack', () => {
      const mounted = mount(
        [frameOf({ a: [10, 10, 10, 10, 10], b: [10, 10, 10, 10, 10] })],
        TooltipDisplayMode.Single,
        undefined,
        stacked(StackingMode.Normal)
      );
      chart = mounted.chart;
      const target = drawnPixelOf(chart, 1, 2);

      expect(mounted.series[1].y[2]).toBe(20);
      expect(pixelOf(chart, mounted.series, 1, 2).y).toBeCloseTo(target.y);
      expect(findHoveredPoint(chart, target, mounted.series)).toMatchObject({ seriesIndex: 1, dataIndex: 2 });
    });

    it('measures a percent stack at the share of the stack', () => {
      const mounted = mount(
        [frameOf({ a: [10, 10, 10, 10, 10], b: [30, 30, 30, 30, 30] })],
        TooltipDisplayMode.Single,
        undefined,
        stacked(StackingMode.Percent)
      );
      chart = mounted.chart;
      const target = drawnPixelOf(chart, 1, 2);

      expect([mounted.series[0].y[2], mounted.series[1].y[2]]).toEqual([0.25, 1]);
      expect(findHoveredPoint(chart, target, mounted.series)).toMatchObject({ seriesIndex: 1, dataIndex: 2 });
    });

    it('gives the data index of the drawn point when a line connects over a null', () => {
      const frame = toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: TIMES },
          {
            name: 'a',
            type: FieldType.number,
            values: [10, null, 30, 40, 50],
            config: { custom: { spanNulls: TO - FROM } },
          },
        ],
      });
      const mounted = mount([frame]);
      chart = mounted.chart;

      // The series leaves out the null row, so the value 30 is the data item 1.
      expect(Array.from(mounted.series[0].y)).toEqual([10, 30, 40, 50]);
      expect(findHoveredPoint(chart, drawnPixelOf(chart, 0, 1), mounted.series)).toMatchObject({
        seriesIndex: 0,
        dataIndex: 1,
      });
    });

    it('uses the rows of the time join for stacked frames with different timestamps', () => {
      const frameAt = (name: string, times: number[], values: number[]) =>
        toDataFrame({
          fields: [
            { name: 'time', type: FieldType.time, values: times },
            { name, type: FieldType.number, values },
          ],
        });
      const mounted = mount(
        [frameAt('a', [TIMES[0], TIMES[2], TIMES[4]], [10, 10, 10]), frameAt('b', [TIMES[1], TIMES[2]], [5, 5])],
        TooltipDisplayMode.Single,
        undefined,
        stacked(StackingMode.Normal)
      );
      chart = mounted.chart;

      // Row 1 of frame `b` is row 2 of the join, where `b` draws on top of `a`.
      expect(Array.from(mounted.series[1].x)).toEqual(TIMES.filter((_, i) => i !== 3));
      expect(mounted.series[1].y[2]).toBe(15);
      expect(findHoveredPoint(chart, drawnPixelOf(chart, 1, 2), mounted.series)).toMatchObject({
        seriesIndex: 1,
        dataIndex: 2,
      });
    });
  });
});
