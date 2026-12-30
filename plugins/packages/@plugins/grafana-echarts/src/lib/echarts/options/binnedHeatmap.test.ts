import { createTheme, DataFrameType, FieldType, toDataFrame } from '@grafana/data';
import { AxisPlacement } from '@grafana/schema';
import { type BinnedHeatmapData, frameToBinnedHeatmap } from 'lib/echarts/converters/binnedHeatmap';
import {
  getBinnedHeatmapBucketAxis,
  getBinnedHeatmapYAxis,
  getBinnedHeatmapYAxisLayout,
  getBinnedHeatmapYFormatter,
} from 'lib/echarts/options/binnedHeatmap';

const leRowsFrame = () =>
  toDataFrame({
    meta: { type: DataFrameType.HeatmapRows },
    fields: [
      { name: 'time', type: FieldType.time, values: [1, 2] },
      { name: 'b1', type: FieldType.number, values: [5, 6], labels: { le: '10' } },
      { name: 'b2', type: FieldType.number, values: [7, 8], labels: { le: '20' } },
      { name: 'b3', type: FieldType.number, values: [9, 10], labels: { le: '+Inf' } },
    ],
  });

const baseData = (overrides: Partial<BinnedHeatmapData>): BinnedHeatmapData => ({
  cells: [],
  valueMin: 0,
  valueMax: 1,
  yMin: 0,
  yMax: 1,
  xIsTime: true,
  yBuckets: [],
  yLabelPlacement: 'bound',
  ordinalRows: true,
  valueField: { name: 'value', type: FieldType.number, values: [], config: {} },
  valueName: 'Value',
  ...overrides,
});

describe('getBinnedHeatmapBucketAxis', () => {
  it('returns nothing when there are no buckets', () => {
    expect(getBinnedHeatmapBucketAxis(baseData({ yBuckets: [] }))).toEqual({});
  });

  it('places labels at bucket upper bounds (plus the first lower bound) for "bound" placement', () => {
    const axis = getBinnedHeatmapBucketAxis(
      baseData({
        yLabelPlacement: 'bound',
        yBuckets: [
          { start: 0, end: 10, label: '10' },
          { start: 10, end: 20, label: '20' },
          { start: 20, end: 30, label: '+Inf' },
        ],
      })
    );

    // Labels at 0, 10, 20, 30; grid lines at every boundary.
    expect((axis.axisLabel as { customValues: number[] }).customValues).toEqual([0, 10, 20, 30]);

    const formatter = (axis.axisLabel as { formatter: (v: number) => string }).formatter;
    expect(formatter(0)).toBe('0');
    expect(formatter(10)).toBe('10');
    expect(formatter(30)).toBe('+Inf');
    // Values between bounds are not drawn; they get the widest label so
    // `grid.containLabel` reserves room for it.
    expect(formatter(15)).toBe('+Inf');
  });

  // An axis break collapses its range, so breaks made from the buckets collapse all cells (#180).
  it('sets no axis breaks', () => {
    const axis = getBinnedHeatmapBucketAxis(baseData({ yBuckets: [{ start: 0, end: 10, label: '10' }] }));

    expect(axis).not.toHaveProperty('breaks');
  });

  it('places labels at bucket centers for "center" (ordinal) placement', () => {
    const axis = getBinnedHeatmapBucketAxis(
      baseData({
        yLabelPlacement: 'center',
        yBuckets: [
          { start: 0, end: 1, label: 'a' },
          { start: 1, end: 2, label: 'b' },
        ],
      })
    );

    expect((axis.axisLabel as { customValues: number[] }).customValues).toEqual([0.5, 1.5]);

    const formatter = (axis.axisLabel as { formatter: (v: number) => string }).formatter;
    expect(formatter(0.5)).toBe('a');
    expect(formatter(1.5)).toBe('b');
  });

  it('places labels at bucket lower bounds for "lowerBound" placement, and a tick at the top edge too', () => {
    const axis = getBinnedHeatmapBucketAxis(
      baseData({
        yLabelPlacement: 'lowerBound',
        yBuckets: [
          { start: 0, end: 1, label: '10' },
          { start: 1, end: 2, label: '20' },
        ],
      })
    );

    expect(axis).toMatchObject({ axisLabel: { customValues: [0, 1] }, axisTick: { customValues: [0, 1, 2] } });
    const formatter = (axis.axisLabel as { formatter: (v: number) => string }).formatter;
    expect(formatter(0)).toBe('10');
    expect(formatter(1)).toBe('20');
  });

  it.each([
    ['a named row', { start: 0, end: 1, label: 'pod-a', isName: true }],
    ['a row with no lower bound', { start: 0, end: 1, label: '10', boundLabels: ['-Inf', '10'] }],
  ])('draws a tick with no label at the bottom edge of %s', (_name, bucket) => {
    const axis = getBinnedHeatmapBucketAxis(baseData({ yLabelPlacement: 'bound', yBuckets: [bucket] }));

    expect(axis).toMatchObject({ axisLabel: { customValues: [1] }, axisTick: { customValues: [0, 1] } });
  });

  it('hides labels that overlap, but keeps the first and the last label', () => {
    const axis = getBinnedHeatmapBucketAxis(baseData({ yBuckets: [{ start: 0, end: 1, label: '1' }] }));
    expect(axis.axisLabel).toMatchObject({ hideOverlap: true, showMinLabel: true, showMaxLabel: true });
  });
});

describe('getBinnedHeatmapYAxis', () => {
  const buckets = [
    { start: 0, end: 1, label: '1' },
    { start: 1, end: 2, label: '512' },
  ];
  const labelFormatter = (axis: object) =>
    (axis as { axisLabel: { formatter: (v: number) => string } }).axisLabel.formatter;

  it('formats numeric bucket labels with the unit and decimals, and reverses', () => {
    const axis = getBinnedHeatmapYAxis(baseData({ yLabelPlacement: 'center', yBuckets: buckets }), {
      unit: 'kwatt',
      decimals: 1,
      reverse: true,
    });
    expect(labelFormatter(axis)(1.5)).toBe('512.0 kW');
    expect(axis).toMatchObject({ inverse: true });
  });

  it('ignores Y min and max on bucket rows, as core does', () => {
    // On a category axis ECharts reads min and max as row numbers, so a rule for a
    // numeric Y axis cut the lowest buckets or squeezed the rows into part of the plot.
    const axis = getBinnedHeatmapYAxis(baseData({ yBuckets: buckets }), { min: 2, max: 10 });
    expect(axis).not.toHaveProperty('min');
    expect(axis).not.toHaveProperty('max');
  });

  it('keeps Y min and max on rows that sit at real numbers', () => {
    // A linear bucket scale places row r at its real bounds, not at r, so a bound
    // names a value and core applies it.
    const axis = getBinnedHeatmapYAxis(baseData({ ordinalRows: false, yBuckets: buckets }), { min: 2, max: 10 });
    expect(axis).toMatchObject({ min: 2, max: 10 });
  });

  it('keeps Y min and max on le rows drawn on a linear bucket scale', () => {
    const data = frameToBinnedHeatmap([leRowsFrame()], undefined, { rowsScale: { type: 'linear' } })!;
    const axis = getBinnedHeatmapYAxis(data, { min: 15, max: 100 });
    expect(axis).toMatchObject({ min: 15, max: 100 });
  });

  it('sets Y min and max on a numeric Y axis', () => {
    const axis = getBinnedHeatmapYAxis(baseData({ yScale: { type: 'linear' } }), { min: 2, max: 10 });
    expect(axis).toMatchObject({ type: 'value', min: 2, max: 10 });
  });

  it('uses a log axis snapped to whole magnitudes for a log Y scale', () => {
    const axis = getBinnedHeatmapYAxis(baseData({ yScale: { type: 'log', log: 10 }, yMin: 0.02, yMax: 15000 }), {
      min: 700,
    });
    expect(axis).toMatchObject({ type: 'log', logBase: 10, min: 100, max: 100000 });
  });

  it('sets log ticks at an equal distance, a tick for each second power of 2 in a 370 px plot', () => {
    // A native histogram from 36 µs to 2.83 s on a log 2 axis: 17 magnitudes.
    const data = baseData({ yScale: { type: 'log', log: 2 }, yMin: 2 ** -14.75, yMax: 2 ** 1.5 });
    const axis = getBinnedHeatmapYAxis(data, undefined, 370);
    expect(axis).toMatchObject({ min: 2 ** -15, max: 4 });
    const ticks = [-14, -12, -10, -8, -6, -4, -2, 0, 2].map((e) => 2 ** e);
    expect(axis).toMatchObject({ axisLabel: { customValues: ticks }, axisTick: { customValues: ticks } });
  });

  it('uses a larger tick step in a short plot', () => {
    const data = baseData({ yScale: { type: 'log', log: 2 }, yMin: 2 ** -14.75, yMax: 2 ** 1.5 });
    const axis = getBinnedHeatmapYAxis(data, undefined, 150);
    const ticks = [-15, -10, -5, 0].map((e) => 2 ** e);
    expect(axis).toMatchObject({ axisLabel: { customValues: ticks } });
  });

  it('formats a log tick the same with and without float noise', () => {
    // `10 ** -4` is 0.00009999999999999999 in some Node versions, which gave "100.0 µs" for "100 µs".
    const axis = getBinnedHeatmapYAxis(baseData({ yScale: { type: 'log', log: 10 }, yMin: 0.00002, yMax: 0.5 }), {
      unit: 's',
    });
    const format = (axis.axisLabel as { formatter: (value: number) => string }).formatter;
    expect(format(0.00009999999999999999)).toBe('100 µs');
    expect(format(0.0001)).toBe('100 µs');
  });

  it('keeps a whole magnitude whole in the log range', () => {
    const axis = getBinnedHeatmapYAxis(baseData({ yScale: { type: 'log', log: 10 }, yMin: 1000, yMax: 1000000 }), {});
    expect(axis).toMatchObject({ min: 1000, max: 1000000 });
  });

  it('leaves a linear range to ECharts unless min/max are set', () => {
    const axis = getBinnedHeatmapYAxis(baseData({ yScale: { type: 'linear' } }), { max: '15000' });
    expect(axis).toMatchObject({ type: 'value', min: undefined, max: 15000 });
  });
});

describe('getBinnedHeatmapYFormatter', () => {
  it('shows a number with no unit as it is, and keeps the label of an ordinal bucket', () => {
    const format = getBinnedHeatmapYFormatter(undefined);
    expect([format(5000), format('0.005'), format('+Inf')]).toEqual(['5000', '0.005', '+Inf']);
  });

  it('formats numbers and numeric labels with the unit and the decimals', () => {
    const format = getBinnedHeatmapYFormatter({ unit: 's', decimals: 1 });
    expect([format(0.01), format('0.005'), format('+Inf')]).toEqual(['10.0 ms', '5.0 ms', '+Inf']);
  });
});

describe('getBinnedHeatmapYAxisLayout', () => {
  const theme = createTheme();
  const layout = (yAxis: Parameters<typeof getBinnedHeatmapYAxisLayout>[0]) =>
    getBinnedHeatmapYAxisLayout(yAxis, theme);

  it('keeps the axis on the left with no option, and with Left', () => {
    expect(layout(undefined)).toEqual({ side: 'left', axis: {}, space: { left: 20, right: 0 }, size: 50 });
    expect(layout({ axisPlacement: AxisPlacement.Left })).toEqual(layout(undefined));
  });

  it('puts the axis on the right, with the padding of core on the left', () => {
    expect(layout({ axisPlacement: AxisPlacement.Right })).toEqual({
      side: 'right',
      axis: { position: 'right' },
      space: { left: 8, right: 0 },
      size: 50,
    });
  });

  it('draws no labels, ticks or grid lines when hidden, and ignores the width and the label', () => {
    expect(layout({ axisPlacement: AxisPlacement.Hidden, axisWidth: 80, axisLabel: 'Requests' })).toEqual({
      side: 'hidden',
      axis: { axisLabel: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
      space: { left: 8, right: 0 },
      size: 0,
    });
  });

  it('cuts a longer label, and measures the box of each label', () => {
    expect(layout({ axisWidth: 80 }).axis.axisLabel).toEqual({
      margin: 8,
      width: 72,
      overflow: 'truncate',
      lineHeight: 12,
    });
  });

  it.each([80, 9, 5, 1])('fits the labels and their margin into a width of %i px', (axisWidth) => {
    const { axis, space } = layout({ axisWidth });
    const { width, margin } = axis.axisLabel as { width: number; margin: number };
    expect(space.left + width + margin).toBe(axisWidth);
  });

  it('keeps the width on the right side', () => {
    const { axis, space } = layout({ axisPlacement: AxisPlacement.Right, axisWidth: 80 });
    expect(axis).toMatchObject({ position: 'right', axisLabel: { margin: 8, width: 72 } });
    expect(space).toEqual({ left: 8, right: 0 });
  });

  it.each([0, -10])('fits the labels for a width of %i', (axisWidth) => {
    expect(layout({ axisWidth })).toEqual(layout(undefined));
  });

  it('puts the label 8 px out of a fixed width, in 20 px, as core', () => {
    const { axis, space } = layout({ axisWidth: 80, axisLabel: 'Requests' });
    expect(axis).toMatchObject({
      name: 'Requests',
      nameLocation: 'middle',
      nameGap: 88,
      nameMoveOverlap: false,
      nameRotate: 90,
    });
    expect(space).toEqual({ left: 20, right: 0 });
  });

  it('moves the label out of the labels of an Auto width, in 28 px, as core', () => {
    const { axis, space } = layout({ axisLabel: 'Requests' });
    expect(axis).toMatchObject({ name: 'Requests', nameGap: 8, nameMoveOverlap: true, nameRotate: 90 });
    expect(space).toEqual({ left: 20 + 28, right: 0 });
  });

  it('turns the label of a right axis the other way', () => {
    const { axis, space } = layout({ axisPlacement: AxisPlacement.Right, axisLabel: 'Requests' });
    expect(axis).toMatchObject({ position: 'right', nameRotate: -90 });
    expect(space).toEqual({ left: 8, right: 28 });
  });

  it.each([
    [{ axisWidth: 100 }, 100],
    [{ axisWidth: 100, axisLabel: 'Requests' }, 100 + 20],
    [{ axisLabel: 'Requests' }, 50 + 28],
  ])('gives an overlay axis the space of the width and the label for %j', (yAxis, size) => {
    expect(layout(yAxis).size).toBe(size);
    expect(layout({ ...yAxis, axisPlacement: AxisPlacement.Right }).size).toBe(size);
  });

  it('shows no label for an empty text', () => {
    expect(layout({ axisLabel: '' })).toEqual(layout(undefined));
  });
});
