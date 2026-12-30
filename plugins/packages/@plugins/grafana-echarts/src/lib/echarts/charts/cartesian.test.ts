import {
  colorManipulator,
  type ConfigOverrideRule,
  createTheme,
  type DataFrame,
  dateTime,
  type FieldColor,
  FieldColorModeId,
  FieldMatcherID,
  FieldType,
  type FieldConfigSource,
  getDefaultTimeRange,
  MappingType,
  type SystemConfigOverrideRule,
  ThresholdsMode,
  toDataFrame,
} from '@grafana/data';
import {
  AxisPlacement,
  GraphThresholdsStyleMode,
  GraphTransform,
  ScaleDistribution,
  StackingMode,
  VizOrientation,
} from '@grafana/schema';
import { SeriesVisibilityChangeMode } from '@grafana/ui';
import { type CartesianSingleValueSeriesType } from 'editor/types';
import { type CallbackDataParams } from 'echarts/types/dist/shared';
import { toSymlog } from 'lib/echarts/axes/symlog';
import { cartesianChartModule } from 'lib/echarts/charts/cartesian';
import { type ChartContext } from 'lib/echarts/charts/types';
import { getBarBandCount, getNumberSpan, getTimeBandCount } from 'lib/echarts/converters/timeSeries';
import { toggleSeriesVisibilityConfig } from 'lib/grafana/fields/seriesConfig';
import { ANNOTATION_MARKER_SERIES_ID } from 'lib/echarts/options/annotationMarkers';
import { listedLegendItems } from 'lib/echarts/options/legendItems';
import { OUTER_BOUNDS_GRID } from 'lib/echarts/grid/grid';
import { applyGrafanaFieldDefaults } from 'test/panel';
import { type PanelOptions } from 'types';

// Option-level claims of the core Bar chart parity rules in the cartesian chart
// module: orientation, the category axis, stacking on a time axis.

const theme = createTheme();

const context = (
  frames: DataFrame[],
  options: Partial<PanelOptions> = {},
  seriesType: CartesianSingleValueSeriesType = 'bar'
): ChartContext<CartesianSingleValueSeriesType> => ({
  frames: applyGrafanaFieldDefaults(frames),
  theme,
  timeZone: 'utc',
  timeRange: getDefaultTimeRange(),
  options: { seriesType, ...options } as PanelOptions,
  seriesType,
  formatValue: (value) => ({ text: `${value}` }),
  fieldConfig: { defaults: {}, overrides: [] },
  replaceVariables: (value) => value,
});

const build = (ctx: ChartContext<CartesianSingleValueSeriesType>, plotWidth = 400, plotHeight = 300) => {
  const option = cartesianChartModule.buildOption(ctx, { isGrafanaLegend: true, plotWidth, plotHeight });
  if (!option) {
    throw new Error('no option');
  }
  return option;
};

const categoryFrame = () =>
  toDataFrame({
    fields: [
      { name: 'category', type: FieldType.string, values: ['a long label', 'b', 'c'] },
      { name: 'A', type: FieldType.number, values: [1, 2, 3] },
    ],
  });

describe('cartesian: annotation clustering', () => {
  // The clusters come from the plot width, so a panel resize must build the option again.
  it('builds the option again on a resize only with clustering on and an annotation frame', () => {
    const rebuild = cartesianChartModule.rebuildOnResize as (ctx: ChartContext) => boolean;
    const frame = toDataFrame({ fields: [{ name: 'time', type: FieldType.time, values: [1] }] });
    const ctx = (clustering: number, annotations: DataFrame[]) => ({
      ...context([], { annotations: { clustering } }),
      annotations,
    });
    expect(rebuild(ctx(24, [frame]))).toBe(true);
    expect(rebuild(ctx(-1, [frame]))).toBe(false);
    expect(rebuild(ctx(24, []))).toBe(false);
  });

  // Core joins the markers by their distance in the plot. The chart is wider than the grid by its value axes.
  it('joins the markers by the grid width when the chart gives it, else by the chart width', () => {
    const timeRange = getDefaultTimeRange();
    const start = timeRange.from.valueOf();
    // Two points at 20 px of a 300 px grid from each other: 26.7 px of the 400 px chart.
    const gap = (20 / 300) * (timeRange.to.valueOf() - start);
    const time = { name: 'time', type: FieldType.time, values: [start, start + gap] };
    const series = toDataFrame({ fields: [time, { name: 'A', type: FieldType.number, values: [1, 2] }] });
    const ctx = {
      ...context([series], { annotations: { clustering: 24 } }, 'line'),
      timeRange,
      annotations: [toDataFrame({ fields: [time] })],
    };
    const markers = (gridWidth?: number) => {
      const option = cartesianChartModule.buildOption(ctx, { isGrafanaLegend: true, plotWidth: 400, gridWidth });
      const series = (option?.series ?? []) as Array<{ id?: string; data: unknown[] }>;
      return series.find((entry) => entry.id === ANNOTATION_MARKER_SERIES_ID)?.data.length;
    };
    expect(markers()).toBe(2);
    expect(markers(300)).toBe(1);
  });
});

describe('cartesian bars: orientation', () => {
  it('puts the categories on y in a tall panel, as core Auto orientation', () => {
    const option = build(context([categoryFrame()], { orientation: VizOrientation.Auto }), 300, 600);
    expect(option.yAxis).toMatchObject({ type: 'category', inverse: true });
    expect(option.xAxis).toEqual([expect.objectContaining({ type: 'value', position: 'bottom' })]);
    expect(option.series).toEqual([expect.objectContaining({ xAxisIndex: 0, yAxisIndex: 0 })]);
  });

  it('keeps a category line chart upright', () => {
    const option = build(context([categoryFrame()], { orientation: VizOrientation.Horizontal }, 'line'), 300, 600);
    expect(option.xAxis).toMatchObject({ type: 'category' });
  });
});

describe('cartesian bars: category axis', () => {
  it('draws no grid lines or ticks on the category axis, as core', () => {
    expect(build(context([categoryFrame()])).xAxis).toMatchObject({
      splitLine: { show: false },
      axisTick: { show: false },
    });
  });

  it('cuts rotated tick labels at the max length and skips labels closer than the minimum spacing', () => {
    const { xAxis } = build(
      context([categoryFrame()], { xTickRotate: -45, xTickLabelMaxLength: 4, xTickLabelSpacing: 200 })
    );
    const axisLabel = (xAxis as { axisLabel: { formatter: (label: string) => string; interval: number } }).axisLabel;
    expect(axisLabel.formatter('a long label')).toBe('a lo...');
    expect(axisLabel.formatter('b')).toBe('b');
    // 400 px over 3 categories: a 200 px spacing shows every second label.
    expect(axisLabel.interval).toBe(1);
  });

  it('keeps full tick labels without rotation, as core', () => {
    const { xAxis } = build(context([categoryFrame()], { xTickLabelMaxLength: 4 }));
    expect((xAxis as { axisLabel: object }).axisLabel).not.toHaveProperty('formatter');
  });

  it('draws a band over the hovered category with "Highlight full area on hover"', () => {
    expect(build(context([categoryFrame()], { fullHighlight: true })).xAxis).toMatchObject({
      axisPointer: { show: true, type: 'shadow' },
    });
    expect(
      build(context([categoryFrame()], { fullHighlight: true, stacking: StackingMode.Normal })).xAxis
    ).not.toHaveProperty('axisPointer');
  });
});

describe('cartesian bars: time axis', () => {
  const timeFrame = (name: string, times: number[], values: number[]) =>
    toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: times },
        { name, type: FieldType.number, values },
      ],
    });

  it('joins stacked frames on time, so each stack sums the values at one timestamp', () => {
    const frames = [timeFrame('A', [1000, 2000], [10, 20]), timeFrame('B', [2000, 3000], [5, 6])];
    const { series } = build(context(frames, { stacking: StackingMode.Normal }));
    expect((series as Array<{ data: unknown }>).map(({ data }) => data)).toEqual([
      [
        [1000, 10],
        [2000, 20],
        [3000, null],
      ],
      [
        [1000, null],
        [2000, 5],
        [3000, 6],
      ],
    ]);
  });

  it('leaves unstacked frames apart', () => {
    const frames = [timeFrame('A', [1000], [10]), timeFrame('B', [2000], [5])];
    const { series } = build(context(frames));
    expect((series as Array<{ data: unknown }>).map(({ data }) => data)).toEqual([[[1000, 10]], [[2000, 5]]]);
  });

  it('counts the time bands from the smallest gap between two points', () => {
    expect(getTimeBandCount([[0, 10, 30]], 100)).toBe(10);
    expect(getTimeBandCount([[5]], 100)).toBe(0);
  });

  // Issue #1175: a bar on a number x axis takes its band from the X values of the axis, not from the dashboard
  // range, which gave millions of bands on a six-hour range and left the bar labels no room.
  it('takes the bands of a bar on a number x axis from the X values', () => {
    const sixHours = 6 * 60 * 60 * 1000;
    const xs = [[1, 2, 3]];
    expect(getBarBandCount(xs, xs, sixHours, true)).toBe(sixHours);
    // Three bars a unit apart span two units, and the axis adds a bar at each end.
    expect(getBarBandCount(xs, xs, sixHours, false)).toBe(3);
    expect(getBarBandCount([[1]], [[1]], sixHours, false)).toBe(1);
    expect(getBarBandCount([], [], sixHours, false)).toBe(0);
    expect(
      getNumberSpan([
        [1, 2, 3],
        [5, 9],
      ])
    ).toBe(8);
  });

  // ECharts puts the X values of every bar series on one axis, so the gap between a bar of one series and a bar
  // of another decides the band as well.
  it('takes the gap of a number x axis across every bar series', () => {
    const first = [1, 5, 9];
    const second = [3, 7];
    // Sorted together the values are a gap of two apart, so eight units of span hold four bands and the ends.
    expect(getBarBandCount([first, second], [first, second], 0, false)).toBe(5);
    expect(getBarBandCount([first], [first], 0, false)).toBe(3);
  });

  // A single bar has no span, and used to get no band, so its label never showed.
  it('gives a single bar on a number x axis one band', () => {
    expect(getBarBandCount([[7]], [[7]], 0, false)).toBe(1);
  });

  // The X values of a number x axis arrive in row order. Gaps read in that order are not the gaps of the axis.
  it('sorts the X values of a number x axis before taking the gaps', () => {
    const mixed = [[1, 11, 2, 12, 3, 13]];
    expect(getBarBandCount(mixed, mixed, 0, false)).toBe(13);
  });

  // The axis spans every series, so a wider range in a series that is not a bar still decides the label room.
  it('takes the span of a number x axis from every series, not only the bars', () => {
    const bars = [[1, 2, 3]];
    const scatter = [[0, 1000]];
    expect(getBarBandCount(bars, [bars[0], scatter[0]], 0, false)).toBe(1001);
    expect(getBarBandCount(bars, bars, 0, false)).toBe(3);
  });

  // An empty X cell is a missing value, not zero: reading it as zero stretched the span over the whole axis.
  it('skips an empty X cell of a number x axis', () => {
    const xs = [[1000, 1001, null, 1002]];
    expect(getNumberSpan(xs)).toBe(2);
    expect(getBarBandCount(xs, xs, 0, false)).toBe(3);
  });

  // Issue #1175 asks for this one: the dashboard range used to decide the bar label size, so the same panel read
  // one size over an hour and another over a millisecond range. The bar is an override on a scatter panel, which
  // is the only way a bar reaches a number x axis.
  it('sizes the bar labels of a number x axis the same for any dashboard range', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'x', type: FieldType.number, values: [1, 2, 3] },
        {
          name: 'v',
          type: FieldType.number,
          values: [10, 20, 30],
          config: { custom: { seriesType: 'bar' } },
        },
      ],
    });
    const labelSize = (spanMs: number) => {
      const ctx = {
        ...context([frame], { showValues: 'always' }, 'scatter'),
        timeRange: { from: dateTime(0), to: dateTime(spanMs), raw: { from: 'now-1h', to: 'now' } },
      };
      const bar = (build(ctx).series as Array<{ type?: string; label?: { fontSize?: number } }>).find(
        (entry) => entry.type === 'bar'
      );
      return bar?.label?.fontSize;
    };
    // A range short enough that the old count, the range over the one unit gap between the X values, stayed small.
    const short = labelSize(3);
    expect(short).toBeGreaterThan(0);
    expect(labelSize(60 * 60 * 1000)).toBe(short);
    expect(labelSize(24 * 60 * 60 * 1000)).toBe(short);
  });
});

describe('cartesian bars: value axis range (#999)', () => {
  const timeFrame = () =>
    toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1000, 2000, 3000] },
        { name: 'A', type: FieldType.number, values: [5, 7, 9] },
      ],
    });

  it('includes zero on a bar axis by default, as core Bar chart', () => {
    const option = build(context([timeFrame()]));
    expect(option.yAxis).toEqual([expect.objectContaining({ scale: false })]);
  });

  it('fits a bar axis to the data with barsIncludeZero false, as core Time series', () => {
    const option = build(context([timeFrame()], { barsIncludeZero: false }));
    expect(option.yAxis).toEqual([expect.objectContaining({ scale: true })]);
  });
});

describe('cartesian bars: axis label', () => {
  const labeledFrame = (axisPlacement: AxisPlacement) =>
    toDataFrame({
      fields: [
        { name: 'category', type: FieldType.string, values: ['A', 'B', 'C'] },
        {
          name: 'requests',
          type: FieldType.number,
          values: [1, 2, 3],
          config: { custom: { axisLabel: 'Requests', axisPlacement } },
        },
      ],
    });

  it.each([AxisPlacement.Auto, AxisPlacement.Left, AxisPlacement.Right])(
    'reserves outer bounds for the axis label with %s placement',
    (placement) => {
      const option = build(context([labeledFrame(placement)]));
      expect(option.grid).toMatchObject({
        containLabel: false,
        outerBoundsMode: 'same',
        outerBoundsContain: 'all',
      });
      expect(option.yAxis).toEqual([expect.objectContaining({ name: 'Requests' })]);
    }
  );

  it('keeps containLabel enabled when no axis label is configured', () => {
    const option = build(context([categoryFrame()]));
    expect(option.grid).toMatchObject({ containLabel: true });
  });

  it('keeps the outer bounds with no bottom spacing on horizontal bars with an axis label', () => {
    const option = build(context([labeledFrame(AxisPlacement.Left)], { orientation: VizOrientation.Horizontal }));
    expect(option.grid).toMatchObject(OUTER_BOUNDS_GRID);
    expect(option.grid).toMatchObject({ bottom: 0 });
  });

  it('does not add extra axis spacing when outerBoundsContain handles named axes', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'category', type: FieldType.string, values: ['A', 'B', 'C'] },
        {
          name: 'requests',
          type: FieldType.number,
          values: [1, 2, 3],
          config: { unit: 'reqps', custom: { axisLabel: 'Requests', axisPlacement: AxisPlacement.Left } },
        },
        {
          name: 'errors',
          type: FieldType.number,
          values: [1, 2, 3],
          config: { unit: 'short', custom: { axisLabel: 'Errors', axisPlacement: AxisPlacement.Left } },
        },
        {
          name: 'latency',
          type: FieldType.number,
          values: [1, 2, 3],
          config: { unit: 'ms', custom: { axisLabel: 'Latency', axisPlacement: AxisPlacement.Left } },
        },
      ],
    });
    const option = build(context([frame]));
    expect(option.grid).toMatchObject({
      left: 8,
      right: 0,
      containLabel: false,
      outerBoundsMode: 'same',
      outerBoundsContain: 'all',
    });
  });
});

describe('cartesian: Transform Constant', () => {
  it('keeps the Constant line of the first series, and its layer, next to the threshold lines', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'category', type: FieldType.string, values: ['a', 'b'] },
        {
          name: 'A',
          type: FieldType.number,
          values: [40, 90],
          config: {
            thresholds: {
              mode: ThresholdsMode.Absolute,
              steps: [
                { value: -Infinity, color: 'green' },
                { value: 100, color: 'red' },
              ],
            },
            custom: {
              thresholdsStyle: { mode: GraphThresholdsStyleMode.Line },
              transform: GraphTransform.Constant,
            },
          },
        },
      ],
    });
    const [series] = build(context([frame], { zLevel: { series: 3 } } as Partial<PanelOptions>, 'line'))
      .series as Array<{ markLine: { zlevel: number; animation: boolean; data: Array<{ yAxis: number }> } }>;
    expect(series.markLine.data.map((line) => line.yAxis)).toEqual([40, 100]);
    expect(series.markLine).toMatchObject({ zlevel: 3, z: 5, animation: false });
  });
});

describe('cartesian: Show thresholds', () => {
  const thresholdConfig = (mode: ThresholdsMode, values: number[], custom: object = {}) => ({
    thresholds: { mode, steps: [-Infinity, ...values].map((value) => ({ value, color: 'red' })) },
    custom: { thresholdsStyle: { mode: GraphThresholdsStyleMode.Line }, ...custom },
  });
  const lines = (frame: DataFrame) =>
    (build(context([frame], {}, 'line')).series as Array<{ markLine?: { data: Array<{ yAxis: number }> } }>).map(
      (series) => series.markLine?.data.map((line) => line.yAxis)
    );
  const category = { name: 'category', type: FieldType.string, values: ['a', 'b'] };

  it('puts a percentage step in the range of the values on the axis', () => {
    const config = thresholdConfig(ThresholdsMode.Percentage, [50, 80]);
    expect(
      lines(toDataFrame({ fields: [category, { name: 'A', type: FieldType.number, values: [10, 95], config }] }))
    ).toEqual([[52.5, 78]]);
  });

  it('puts a percentage step in the range of the soft limits', () => {
    const config = thresholdConfig(ThresholdsMode.Percentage, [50, 80], { axisSoftMin: 0, axisSoftMax: 200 });
    expect(
      lines(toDataFrame({ fields: [category, { name: 'A', type: FieldType.number, values: [10, 95], config }] }))
    ).toEqual([[100, 160]]);
  });

  it('draws the steps of a field on a second axis on the series of that axis', () => {
    const frame = toDataFrame({
      fields: [
        category,
        { name: 'A', type: FieldType.number, values: [1, 2] },
        {
          name: 'B',
          type: FieldType.number,
          values: [4000, 6000],
          config: { unit: 'bytes', ...thresholdConfig(ThresholdsMode.Absolute, [5000]) },
        },
      ],
    });
    expect(lines(frame)).toEqual([undefined, [5000]]);
  });

  it('draws the steps of a field on a second axis of a time axis on the series of that axis', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1000, 2000] },
        { name: 'A', type: FieldType.number, values: [1, 2] },
        {
          name: 'B',
          type: FieldType.number,
          values: [4000, 6000],
          config: { unit: 'bytes', ...thresholdConfig(ThresholdsMode.Absolute, [5000]) },
        },
      ],
    });
    expect(lines(frame)).toEqual([undefined, [5000]]);
  });

  it('puts a percentage step in the range of Min and Max', () => {
    const config = { min: 0, max: 200, ...thresholdConfig(ThresholdsMode.Percentage, [50, 80]) };
    expect(
      lines(toDataFrame({ fields: [category, { name: 'A', type: FieldType.number, values: [10, 95], config }] }))
    ).toEqual([[100, 160]]);
  });

  it('keeps a field that is hidden from the visualization out of the range of a percentage step', () => {
    const config = thresholdConfig(ThresholdsMode.Percentage, [50, 80]);
    const hidden = { custom: { hideFrom: { viz: true, legend: false, tooltip: true } } };
    const frame = toDataFrame({
      fields: [
        category,
        { name: 'A', type: FieldType.number, values: [10, 95], config },
        { name: 'B', type: FieldType.number, values: [0, 1000], config: hidden },
      ],
    });
    expect(lines(frame)[0]).toEqual([52.5, 78]);
  });

  it('puts a percentage step in the range of the one drawn value of a Constant line', () => {
    const constant = { custom: { transform: GraphTransform.Constant } };
    const frame = toDataFrame({
      fields: [
        category,
        {
          name: 'A',
          type: FieldType.number,
          values: [0, 20],
          config: thresholdConfig(ThresholdsMode.Percentage, [50]),
        },
        { name: 'B', type: FieldType.number, values: [10, 1000], config: constant },
      ],
    });
    expect(lines(frame)[0]).toEqual([10]);
  });

  it('puts a percentage step in the range of the drawn values of a Negative Y field', () => {
    const config = thresholdConfig(ThresholdsMode.Percentage, [50, 80], { transform: GraphTransform.NegativeY });
    expect(
      lines(toDataFrame({ fields: [category, { name: 'A', type: FieldType.number, values: [10, 95], config }] }))
    ).toEqual([[-52.5, -27]]);
  });

  it('draws the threshold lines below the bars', () => {
    const config = thresholdConfig(ThresholdsMode.Absolute, [40]);
    const frame = toDataFrame({ fields: [category, { name: 'A', type: FieldType.number, values: [30, 90], config }] });
    const [series] = build(context([frame])).series as Array<{ markLine: { z: number } }>;
    expect(series.markLine.z).toBe(1);
  });

  it('draws the threshold lines below the bars and the Constant line above them', () => {
    const constant = thresholdConfig(ThresholdsMode.Absolute, [40], {
      seriesType: 'line',
      transform: GraphTransform.Constant,
    });
    const frame = toDataFrame({
      fields: [
        category,
        { name: 'A', type: FieldType.number, values: [50, 50], config: constant },
        { name: 'B', type: FieldType.number, values: [30, 90] },
      ],
    });
    const series = build(context([frame])).series as Array<{
      markLine?: { z: number; data: Array<{ yAxis: number }> };
    }>;
    expect(series.map(({ markLine }) => [markLine?.z, markLine?.data.map((line) => line.yAxis)])).toEqual([
      [5, [50]],
      [1, [40]],
    ]);
  });
});

describe('cartesian: field Fill opacity of a bar', () => {
  const frame = (color: FieldColor) =>
    toDataFrame({
      fields: [
        { name: 'category', type: FieldType.string, values: ['a', 'b'] },
        {
          name: 'A',
          type: FieldType.number,
          values: [1, 2],
          config: { color, custom: { fillOpacity: 100 } },
        },
      ],
    });

  it('fills the bar at the Fill opacity of the field, as core Time series', () => {
    const fixed = frame({ mode: FieldColorModeId.Fixed, fixedColor: '#5794F2' });
    const [series] = build(context([fixed], { barFillOpacity: 80 })).series as Array<{
      itemStyle: { color: string };
    }>;
    expect(series.itemStyle.color).toBe('#5794F2ff');
  });

  it('fills a bar with its own color at the Fill opacity of the field', () => {
    const byValue = frame({ mode: FieldColorModeId.Thresholds });
    const [series] = build(context([byValue], { barFillOpacity: 80 })).series as Array<{
      data: Array<{ itemStyle: { color: string } }>;
    }>;
    expect(series.data[0].itemStyle.color).toBe('#808080ff');
  });
});

describe('cartesian: symlog axis', () => {
  it('puts the threshold marks at the symlog positions of the steps', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'category', type: FieldType.string, values: ['a', 'b'] },
        {
          name: 'A',
          type: FieldType.number,
          values: [-40, 9000],
          config: {
            thresholds: {
              mode: ThresholdsMode.Absolute,
              steps: [
                { value: -Infinity, color: 'green' },
                { value: 100, color: 'red' },
              ],
            },
            custom: {
              thresholdsStyle: { mode: GraphThresholdsStyleMode.LineAndArea },
              scaleDistribution: { type: ScaleDistribution.Symlog, log: 10, linearThreshold: 2 },
            },
          },
        },
      ],
    });
    const [series] = build(context([frame], {}, 'line')).series as Array<{
      markLine: { data: Array<{ yAxis: number }> };
      markArea: { data: Array<Array<{ yAxis?: number }>> };
    }>;
    expect(series.markLine.data.map((line) => line.yAxis)).toEqual([toSymlog(100, 2)]);
    expect(series.markArea.data[0][1].yAxis).toBe(toSymlog(100, 2));
  });
});

describe('cartesian: line emphasis', () => {
  const timeFrame = toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: [1000, 2000] },
      { name: 'A', type: FieldType.number, values: [1, 2] },
    ],
  });

  it.each([
    ['time', timeFrame],
    ['category', categoryFrame()],
  ])('makes a line bolder on a %s axis, because a dense line has no symbol to scale', (_, frame) => {
    expect(build(context([frame], {}, 'line')).series).toEqual([
      expect.objectContaining({ emphasis: expect.objectContaining({ lineStyle: { width: 'bolder' } }) }),
    ]);
  });

  it('keeps the emphasis of the other series types', () => {
    expect(build(context([timeFrame], {}, 'scatter')).series).toEqual([
      expect.objectContaining({ emphasis: { focus: 'none', scale: 2 } }),
    ]);
    expect(build(context([timeFrame])).series).toEqual([expect.not.objectContaining({ emphasis: expect.anything() })]);
  });
});

describe('cartesian: legend highlight targets', () => {
  const targets = (ctx: ChartContext<CartesianSingleValueSeriesType>, label: string) =>
    cartesianChartModule.getLegendHighlightTargets?.(ctx, label);
  const timeFrame = (...names: string[]) =>
    toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1000, 2000] },
        ...names.map((name) => ({ name, type: FieldType.number, values: [1, 2] })),
      ],
    });

  it.each([
    ['time axis', () => context([timeFrame('A', 'B')], {}, 'line')],
    ['stacked bars of two queries', () => context([timeFrame('A'), timeFrame('B')], { stacking: StackingMode.Normal })],
    ['category axis', () => context([categoryFrame()])],
  ])('gives the series of a legend label by name (%s)', (_, getContext) => {
    const ctx = getContext();
    const series = [build(ctx).series].flat();
    expect(targets(ctx, 'A')).toEqual([{ seriesName: 'A' }]);
    expect(series.filter((entry) => entry?.name === 'A')).toHaveLength(1);
  });

  it('gives nothing for an unknown name and for a hidden series', () => {
    const ctx = {
      ...context([timeFrame('A', 'B')], {}, 'line'),
      fieldConfig: {
        defaults: {},
        overrides: [
          {
            matcher: { id: 'byName', options: 'B' },
            properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: true } }],
          },
        ],
      },
    };
    expect(targets(ctx, 'C')).toEqual([]);
    expect(targets(ctx, 'B')).toEqual([]);
    expect(targets(ctx, 'A')).toEqual([{ seriesName: 'A' }]);
  });
});

describe('cartesian scatter: number x axis (#1065)', () => {
  const xyFrame = () =>
    toDataFrame({
      fields: [
        { name: 'host', type: FieldType.string, values: ['a', 'b', 'c'] },
        { name: 'duration', type: FieldType.number, values: [10, 1, 5], config: { unit: 'ms', decimals: 1 } },
        { name: 'size', type: FieldType.number, values: [3, 4, 5] },
        { name: 'count', type: FieldType.number, values: [6, 7, 8] },
      ],
    });

  it('draws each other number field against the first number field, also with a string field', () => {
    const option = build(context([xyFrame()], {}, 'scatter'));
    expect(option.xAxis).toMatchObject({ type: 'value', scale: true });
    expect(option.series).toEqual([
      expect.objectContaining({
        name: 'size',
        type: 'scatter',
        data: [
          [10, 3],
          [1, 4],
          [5, 5],
        ],
      }),
      expect.objectContaining({
        name: 'count',
        type: 'scatter',
        data: [
          [10, 6],
          [1, 7],
          [5, 8],
        ],
      }),
    ]);
  });

  it('gives the x tick labels and the X row of the tooltip the unit and the decimals of the X field', () => {
    const ctx = context([xyFrame()], {}, 'scatter');
    const { xAxis } = build(ctx) as { xAxis: { axisLabel: { formatter: (value: number) => string } } };
    expect(xAxis.axisLabel.formatter(5)).toBe('5.0 ms');
    const model = cartesianChartModule.getTooltipItemModel?.(ctx)?.({
      componentType: 'series',
      seriesIndex: 1,
      dataIndex: 2,
    } as CallbackDataParams);
    expect(model?.rows[0]).toEqual({ label: 'duration', value: '5.0 ms' });
  });

  it('keeps the X field out of the legend', () => {
    const items = cartesianChartModule.buildLegendItems(context([xyFrame()], {}, 'scatter'), []);
    expect(items.map((item) => item.label)).toEqual(['size', 'count']);
  });

  it('does not list a field that "Hide in area" hides from the chart, as core XY chart (#1136)', () => {
    const hideFrom = { id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } };
    const listed = (...overrides: ConfigOverrideRule[]) => {
      const ctx = { ...context([xyFrame()], {}, 'scatter'), fieldConfig: { defaults: {}, overrides } };
      return listedLegendItems(cartesianChartModule.buildLegendItems(ctx, [])).map((item) => [
        item.label,
        item.disabled,
      ]);
    };
    const byName: ConfigOverrideRule = { matcher: { id: 'byName', options: 'count' }, properties: [hideFrom] };
    expect(listed(byName)).toEqual([['size', false]]);
    // A series that a legend click hides stays in the legend, so that the user can show it again.
    const legendClick: SystemConfigOverrideRule = {
      __systemRef: 'hideSeriesFrom',
      matcher: { id: 'byNames', options: { mode: 'exclude', names: ['size'] } },
      properties: [hideFrom],
    };
    expect(listed(legendClick)).toEqual([
      ['size', false],
      ['count', true],
    ]);
  });

  it('shows the name of the X field below the axis, as core XY chart', () => {
    expect(build(context([xyFrame()], {}, 'scatter')).xAxis).toMatchObject({
      name: 'duration',
      nameLocation: 'middle',
    });
  });

  it('gives the first series the first palette color, as core XY chart: the X field takes no color', () => {
    const ctx = context([xyFrame()], {}, 'scatter');
    const palette = theme.visualization.palette.map((name) => theme.visualization.getColorByName(name));
    const items = cartesianChartModule.buildLegendItems(ctx, []);
    expect(items.map((item) => item.color)).toEqual([palette[0], palette[1]]);
    expect(build(ctx).series).toEqual([
      expect.objectContaining({ itemStyle: expect.objectContaining({ borderColor: palette[0] }) }),
      expect.objectContaining({ itemStyle: expect.objectContaining({ borderColor: palette[1] }) }),
    ]);
  });

  it('draws the points with the core XY chart defaults (#1066)', () => {
    const color = colorManipulator.alpha(theme.visualization.getColorByName(theme.visualization.palette[0]), 0.5);
    expect(build(context([xyFrame()], {}, 'scatter')).series).toMatchObject([
      { type: 'scatter', symbol: 'circle', itemStyle: { color, borderWidth: 1, opacity: 1 } },
      { type: 'scatter' },
    ]);
  });

  it('draws a line in row order for Show: Lines and Both, and keeps the points of the other field (#1066)', () => {
    const frame = xyFrame();
    frame.fields[2].config = { custom: { show: 'lines', lineWidth: 0 } };
    const data = [
      [10, 3],
      [1, 4],
      [5, 5],
    ];
    // No `sampling`: the X values are not in order, and LTTB needs them in order.
    expect(build(context([frame], {}, 'scatter')).series).toMatchObject([
      { type: 'line', data, showSymbol: false, lineStyle: { width: 0 } },
      { type: 'scatter' },
    ]);
    expect(build(context([frame], {}, 'scatter')).series).not.toHaveProperty('0.sampling', 'lttb');
    frame.fields[2].config = { custom: { show: 'points+lines', pointShape: 'square' } };
    const [both] = build(context([frame], {}, 'scatter')).series as object[];
    expect(both).toMatchObject({ type: 'line', data, symbol: 'rect', symbolSize: 10, lineStyle: { width: 2 } });
    expect(both).not.toHaveProperty('showSymbol', false);
  });

  it.each(['lines', 'points+lines'])('joins the line over a null value for Show: %s, as core (#1066)', (show) => {
    const frame = xyFrame();
    frame.fields[2] = { ...frame.fields[2], values: [3, null, 5], config: { custom: { show } } };
    const data = [
      [10, 3],
      [1, null],
      [5, 5],
    ];
    expect(build(context([frame], {}, 'scatter')).series).toMatchObject([
      { type: 'line', data, connectNulls: true },
      { type: 'scatter' },
    ]);
  });

  it('ignores the XY chart settings on a time axis (#1066)', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1, 2] },
        { name: 'size', type: FieldType.number, values: [3, 4], config: { custom: { show: 'lines' } } },
      ],
    });
    expect(build(context([frame], {}, 'scatter')).series).toMatchObject([{ type: 'scatter' }]);
  });

  it('keeps the category axis for a scatter override on a bar panel', () => {
    const frame = xyFrame();
    frame.fields[2].config = { custom: { seriesType: 'scatter' } };
    expect(build(context([frame])).xAxis).toMatchObject({ type: 'category' });
  });
});

describe('cartesian scatter: number x axis, data issue and line override (#1065)', () => {
  const frame = (fields: Array<{ name: string; values: Array<number | null>; custom?: Record<string, unknown> }>) =>
    toDataFrame({
      fields: fields.map(({ name, values, custom }) => ({
        name,
        type: FieldType.number,
        values,
        config: custom ? { custom } : {},
      })),
    });

  it('gives a data issue when no frame has a second number field, as "No data" of core XY chart', () => {
    const one = context([frame([{ name: 'x', values: [1, 2] }])], {}, 'scatter');
    expect(cartesianChartModule.getDataIssue?.(one)).toMatchObject({ reason: 'scatter-y-field-missing' });
    // Two frames with one number field each have an X field and no series.
    const twoFrames = context(
      [frame([{ name: 'x', values: [1, 2] }]), frame([{ name: 'y', values: [3, 4] }])],
      {},
      'scatter'
    );
    expect(cartesianChartModule.getDataIssue?.(twoFrames)).toMatchObject({ reason: 'scatter-y-field-missing' });
  });

  it('gives no data issue with two number fields, or on a bar panel with one', () => {
    const two = context(
      [
        frame([
          { name: 'x', values: [1, 2] },
          { name: 'y', values: [3, 4] },
        ]),
      ],
      {},
      'scatter'
    );
    expect(cartesianChartModule.getDataIssue?.(two)).toBeUndefined();
    expect(cartesianChartModule.getDataIssue?.(context([frame([{ name: 'x', values: [1, 2] }])]))).toBeUndefined();
  });

  // A line override with a "Connect null values" threshold: the number x axis has an x distance, so the line
  // connects, and the series has no point for the null row.
  const lineFrame = () =>
    frame([
      { name: 'x', values: [1, 2, 3] },
      { name: 'y', values: [5, null, 7], custom: { seriesType: 'line', spanNulls: 10 } },
    ]);

  it('gives no "Connect null values" notice for a line override', () => {
    expect(cartesianChartModule.getNotices?.(context([lineFrame()], {}, 'scatter'))).toEqual([]);
  });

  it('maps the data index of a point back to its frame row', () => {
    const resolve = cartesianChartModule.getTooltipFieldResolver?.(context([lineFrame()], {}, 'scatter'));
    expect(resolve?.({ seriesIndex: 0, dataIndex: 1 })).toMatchObject({ rowIndex: 2 });
  });
});

describe('cartesian scatter: number x axis, fields with one name (#1065)', () => {
  // Two number fields with the same raw name and different labels, as a Prometheus instant query gives.
  // Only the X field itself is left out of the series, as core XY chart (`field === x`).
  it('draws a Y field that has the name of the X field', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'Value', type: FieldType.number, values: [1, 2], labels: { axis: 'x' } },
        { name: 'Value', type: FieldType.number, values: [3, 4], labels: { axis: 'y' } },
      ],
    });
    const ctx = context([frame], {}, 'scatter');

    expect(cartesianChartModule.getDataIssue?.(ctx)).toBeUndefined();
    expect(build(ctx).series).toEqual([
      expect.objectContaining({
        type: 'scatter',
        data: [
          [1, 3],
          [2, 4],
        ],
      }),
    ]);
  });
});

describe('cartesian scatter: number x axis, X field of the axis (#1065)', () => {
  // Query A has one number field, so it draws no series. Query B draws Speed against Distance.
  // The axis is that of the first series, as core XY chart (`xySeries[0].x.field`).
  it('takes the name and the unit from the X field of the first series, not from a frame with one number field', () => {
    const temperature = toDataFrame({
      refId: 'A',
      fields: [{ name: 'Temperature', type: FieldType.number, values: [20, 21], config: { unit: 'celsius' } }],
    });
    const trip = toDataFrame({
      refId: 'B',
      fields: [
        { name: 'Distance', type: FieldType.number, values: [1, 2], config: { unit: 'lengthkm' } },
        { name: 'Speed', type: FieldType.number, values: [50, 60], config: { unit: 'velocitykmh' } },
      ],
    });
    const ctx = context([temperature, trip], {}, 'scatter');
    const { xAxis } = build(ctx) as {
      xAxis: { name: string; axisLabel: { formatter: (value: number) => string } };
    };

    expect(xAxis.name).toBe('Distance');
    expect(xAxis.axisLabel.formatter(2)).toBe('2 km');
    // The X row of the tooltip has the same field.
    const model = cartesianChartModule.getTooltipItemModel?.(ctx)?.({
      componentType: 'series',
      seriesIndex: 0,
      dataIndex: 1,
    } as CallbackDataParams);
    expect(model?.rows[0]).toEqual({ label: 'Distance', value: '2 km' });
  });
});

describe('cartesian scatter: tooltip of a point on the number x axis (#1067)', () => {
  const xyFrame = () =>
    toDataFrame({
      fields: [
        {
          name: 'host',
          type: FieldType.string,
          values: ['web-1', null, 'web-3'],
          config: { mappings: [{ type: MappingType.ValueToText, options: { 'web-1': { text: 'Primary' } } }] },
        },
        { name: 'duration', type: FieldType.number, values: [1, 2, 10], config: { unit: 'ms', decimals: 1 } },
        { name: 'size', type: FieldType.number, values: [5, 8, 30] },
        { name: 'count', type: FieldType.number, values: [12, 9, 22] },
        { name: 'ok', type: FieldType.boolean, values: [true, false, null] },
      ],
    });
  const withConfig = (frames: DataFrame[], fieldConfig: FieldConfigSource) => ({
    ...context([], {}, 'scatter'),
    frames: applyGrafanaFieldDefaults(frames, fieldConfig),
    fieldConfig,
  });
  const hideFrom = (name: string, tooltip: boolean, viz = false) => ({
    matcher: { id: FieldMatcherID.byName, options: name },
    properties: [{ id: 'custom.hideFrom', value: { viz, legend: false, tooltip } }],
  });
  const point = (ctx: ChartContext<CartesianSingleValueSeriesType>, item: Partial<CallbackDataParams>) =>
    cartesianChartModule.getTooltipItemModel?.(ctx)?.({ componentType: 'series', ...item } as CallbackDataParams);
  const rows = (ctx: ChartContext<CartesianSingleValueSeriesType>, seriesIndex: number, dataIndex: number) =>
    point(ctx, { seriesIndex, dataIndex })?.rows.map(({ label, value }) => [label, value]);

  it('has the series name and the solid point color in the header, as core XY chart', () => {
    const ctx = context([xyFrame()], {}, 'scatter');
    const colors = { seriesType: 'scatter', color: 'rgba(242, 204, 12, 0.5)', borderColor: '#F2CC0C' };
    expect(point(ctx, { seriesIndex: 1, dataIndex: 2, ...colors })?.header).toEqual({
      label: 'count',
      value: '',
      color: '#F2CC0C',
      coordinate: { type: 'number', value: 10, text: '10.0 ms' },
    });
  });

  it('lists X, Y and then the other fields of the row with their display values, and no other series', () => {
    const ctx = context([xyFrame()], {}, 'scatter');
    expect(rows(ctx, 0, 0)).toEqual([
      ['duration', '1.0 ms'],
      ['size', '5'],
      ['host', 'Primary'],
      ['ok', 'true'],
    ]);
    expect(rows(ctx, 1, 1)).toEqual([
      ['duration', '2.0 ms'],
      ['count', '9'],
      ['host', ''],
      ['ok', 'false'],
    ]);
  });

  it('gives the footer the Y field only, so the data links are the links of the Y field', () => {
    const ctx = context([xyFrame()], {}, 'scatter');
    const size = ctx.frames[0].fields[2];
    const model = point(ctx, { seriesIndex: 0, dataIndex: 2 });
    expect(model?.source).toEqual({ field: size, rowIndex: 2 });
    expect(model?.rows.map((row) => row.source)).toEqual([
      undefined,
      { field: size, rowIndex: 2 },
      undefined,
      undefined,
    ]);
  });

  it('leaves out each field with Hide in tooltip, and keeps the header and the other rows for a hidden Y field', () => {
    const fieldConfig = { defaults: {}, overrides: [hideFrom('duration', true), hideFrom('ok', true)] };
    expect(rows(withConfig([xyFrame()], fieldConfig), 0, 0)).toEqual([
      ['size', '5'],
      ['host', 'Primary'],
    ]);
    const hiddenY = withConfig([xyFrame()], { defaults: {}, overrides: [hideFrom('size', true)] });
    const model = point(hiddenY, { seriesIndex: 0, dataIndex: 0 });
    expect(model?.header.label).toBe('size');
    expect(model?.rows.map(({ label }) => label)).toEqual(['duration', 'host', 'ok']);
    expect(model?.source).toEqual({ field: hiddenY.frames[0].fields[2], rowIndex: 0 });
  });

  it('removes the series name from a label with a space, as core stripSeriesName', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'x', type: FieldType.number, values: [1] },
        { name: 'cpu', type: FieldType.number, values: [2] },
        { name: 'cpu host', type: FieldType.string, values: ['a'] },
        { name: 'cpuhost', type: FieldType.string, values: ['b'] },
      ],
    });
    expect(rows(context([frame], {}, 'scatter'), 0, 0)).toEqual([
      ['x', '1'],
      ['cpu', '2'],
      ['host', 'a'],
      ['cpuhost', 'b'],
    ]);
  });

  it('names the series of each frame as the legend does', () => {
    const named = (name: string) => {
      const frame = xyFrame();
      frame.name = name;
      return frame;
    };
    const ctx = context([named('q1'), named('q2')], {}, 'scatter');
    const labels = cartesianChartModule.buildLegendItems(ctx, []).map((item) => item.label);
    expect([0, 1, 2, 3].map((seriesIndex) => point(ctx, { seriesIndex, dataIndex: 0 })?.header.label)).toEqual(labels);
  });

  it('reads the frame row of a point of a line override with a "Connect null values" threshold', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'x', type: FieldType.number, values: [1, 2, 3] },
        {
          name: 'y',
          type: FieldType.number,
          values: [5, null, 7],
          config: { custom: { seriesType: 'line', spanNulls: 10 } },
        },
      ],
    });
    expect(rows(context([frame], {}, 'scatter'), 0, 1)).toEqual([
      ['x', '3'],
      ['y', '7'],
    ]);
  });

  it('leaves a threshold line and a time axis to the tooltip of the other series types', () => {
    const ctx = context([xyFrame()], {}, 'scatter');
    expect(point(ctx, { componentType: 'markLine', seriesIndex: 0, dataIndex: 0 })).toBeUndefined();
    const timeFrame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1, 2] },
        { name: 'size', type: FieldType.number, values: [3, 4] },
      ],
    });
    expect(cartesianChartModule.getTooltipItemModel?.(context([timeFrame], {}, 'scatter'))).toBeUndefined();
    expect(cartesianChartModule.getTooltipItemModel?.(context([xyFrame()], {}, 'line'))).toBeUndefined();
  });

  it('draws the All mode as Single, as core XY chart', () => {
    expect(cartesianChartModule.singleTooltipOnly).toBeInstanceOf(Function);
    const single = cartesianChartModule.singleTooltipOnly as (ctx: ChartContext) => boolean;
    expect(single(context([xyFrame()], {}, 'scatter'))).toBe(true);
    expect(single(context([xyFrame()], {}, 'line'))).toBe(false);
  });
});

describe('cartesian: every value field hidden (issue #1259)', () => {
  const valuesFrame = () =>
    toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1000, 2000, 3000] },
        { name: 'A', type: FieldType.number, values: [1, 2, 3] },
        { name: 'B', type: FieldType.number, values: [4, 5, 6] },
      ],
    });
  const scatterFrame = () =>
    toDataFrame({
      fields: [
        { name: 'x', type: FieldType.number, values: [1, 2, 3] },
        { name: 'y', type: FieldType.number, values: [10, 20, 30] },
        { name: 'z', type: FieldType.number, values: [7, 8, 9] },
      ],
    });
  const hiddenInArea = (...names: string[]): FieldConfigSource => ({
    defaults: {},
    overrides: names.map((name) => ({
      matcher: { id: FieldMatcherID.byName, options: name },
      properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
    })),
  });
  const hiddenByLegend = (seriesNames: string[]): FieldConfigSource =>
    toggleSeriesVisibilityConfig(
      { defaults: {}, overrides: [] },
      [],
      SeriesVisibilityChangeMode.SetExactly,
      seriesNames
    );

  it('keeps a time series when a Hide in area override hides every value field, as core Time series', () => {
    const ctx = { ...context([valuesFrame()]), fieldConfig: hiddenInArea('A', 'B') };
    expect(cartesianChartModule.getDataIssue?.(ctx)).toBeUndefined();
  });

  it('keeps the chart when only some value fields are hidden', () => {
    const ctx = { ...context([valuesFrame()]), fieldConfig: hiddenInArea('A') };
    expect(cartesianChartModule.getDataIssue?.(ctx)).toBeUndefined();
  });

  it('gives no issue when the legend hides every value field, so a click can show them again', () => {
    const ctx = { ...context([valuesFrame()]), fieldConfig: hiddenByLegend(['A', 'B']) };
    expect(cartesianChartModule.getDataIssue?.(ctx)).toBeUndefined();
  });

  it('gives No data for a scatter whose Y fields a Hide in area override hides, as core XY chart', () => {
    const ctx = { ...context([scatterFrame()], {}, 'scatter'), fieldConfig: hiddenInArea('y', 'z') };
    expect(cartesianChartModule.getDataIssue?.(ctx)).toEqual({ reason: 'all-values-hidden', message: 'No data' });
  });

  it('keeps the chart in the Renderer, whose legend shows a field the viz spec hides', () => {
    const ctx = {
      ...context([scatterFrame()], {}, 'scatter'),
      fieldConfig: hiddenInArea('y', 'z'),
      isRenderer: true,
    };
    expect(cartesianChartModule.getDataIssue?.(ctx)).toBeUndefined();
  });

  it('gives no issue for a scatter whose Y fields the legend hides, so the legend stays', () => {
    const ctx = { ...context([scatterFrame()], {}, 'scatter'), fieldConfig: hiddenByLegend(['x', 'y', 'z']) };
    expect(cartesianChartModule.getDataIssue?.(ctx)).toBeUndefined();
  });
});
