import { type DataFrame, DataFrameType, FieldType, type Labels, toDataFrame } from '@grafana/data';
import { HeatmapCellLayout } from '@grafana/schema';
import {
  type BinnedHeatmapCell,
  type BinnedHeatmapData,
  type BinnedHeatmapRowsScale,
  frameToBinnedHeatmap,
  isBinnedHeatmapFrame,
} from 'lib/echarts/converters/binnedHeatmap';

const findCell = (cells: BinnedHeatmapCell[], xStart: number, yStart: number): BinnedHeatmapCell | undefined =>
  cells.find((cell) => cell.xStart === xStart && cell.yStart === yStart);

describe('isBinnedHeatmapFrame', () => {
  it.each([DataFrameType.HeatmapRows, DataFrameType.HeatmapCells])('is true for %s frames', (type) => {
    const frame = toDataFrame({ meta: { type }, fields: [{ name: 'x', type: FieldType.number, values: [1] }] });
    expect(isBinnedHeatmapFrame(frame)).toBe(true);
  });

  it('is false for frames without a heatmap meta type', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'v', type: FieldType.number, values: [1] },
      ],
    });
    expect(isBinnedHeatmapFrame(frame)).toBe(false);
  });
});

describe('frameToBinnedHeatmap - heatmap-rows', () => {
  const linear = { rowsScale: { type: 'linear' } } as const;
  const rowsFrame = (): DataFrame =>
    toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1, 2] },
        { name: 'b1', type: FieldType.number, values: [5, 6], labels: { le: '10' } },
        { name: 'b2', type: FieldType.number, values: [7, 8], labels: { le: '20' } },
        { name: 'b3', type: FieldType.number, values: [9, 10], labels: { le: '+Inf' } },
      ],
    });

  it('derives bucket bounds from le labels and contiguous lower bounds on a linear scale', () => {
    const result = frameToBinnedHeatmap([rowsFrame()], undefined, linear);
    expect(result).not.toBeNull();

    // 3 buckets x 2 timestamps.
    expect(result!.cells).toHaveLength(6);

    expect(findCell(result!.cells, 1, 0)).toMatchObject({ xStart: 1, xEnd: 2, yStart: 0, yEnd: 10, value: 5 });
    expect(findCell(result!.cells, 1, 10)).toMatchObject({ yStart: 10, yEnd: 20, value: 7 });
    // The +Inf top bucket reuses the previous bucket height (10) so it stays finite.
    expect(findCell(result!.cells, 1, 20)).toMatchObject({ yStart: 20, yEnd: 30, value: 9 });
  });

  it('marks le rows on the auto scale as ordinal, and linear rows as not', () => {
    // Ordinal rows sit at row numbers, so an axis bound would name a row. Rows on a
    // linear scale sit at their real bounds.
    expect(frameToBinnedHeatmap([rowsFrame()], undefined)!.ordinalRows).toBe(true);
    expect(frameToBinnedHeatmap([rowsFrame()], undefined, linear)!.ordinalRows).toBe(false);
  });

  it('spans X cells by the smallest timestamp gap', () => {
    const result = frameToBinnedHeatmap([rowsFrame()], undefined, linear);
    expect(findCell(result!.cells, 2, 0)).toMatchObject({ xStart: 2, xEnd: 3 });
  });

  it('reports value and bucket ranges on a linear scale', () => {
    const result = frameToBinnedHeatmap([rowsFrame()], undefined, linear);
    expect(result!.valueMin).toBe(5);
    expect(result!.valueMax).toBe(10);
    expect(result!.yMin).toBe(0);
    expect(result!.yMax).toBe(30);
  });

  it('flags a time X field as a time axis', () => {
    const result = frameToBinnedHeatmap([rowsFrame()], undefined, linear);
    expect(result!.xIsTime).toBe(true);
  });

  it('derives bound-placed bucket labels from le labels on a linear scale', () => {
    const result = frameToBinnedHeatmap([rowsFrame()], undefined, linear);
    expect(result!.yLabelPlacement).toBe('bound');
    expect(result!.yBuckets).toEqual([
      { start: 0, end: 10, label: '10' },
      { start: 10, end: 20, label: '20' },
      // The `+Inf` bucket draws with the height of the bucket below it. `openEnded` keeps that it has no end.
      { start: 20, end: 30, label: '+Inf', openEnded: true },
    ]);
  });

  it('draws le buckets as equal-height ordinal rows by default (core "Auto")', () => {
    const result = frameToBinnedHeatmap([rowsFrame()]);
    expect(result!.yLabelPlacement).toBe('bound');
    expect(result!.yScale).toBeUndefined();
    // `boundLabels` are the bounds in the tooltip. As in core, the first bucket starts at "0.0".
    expect(result!.yBuckets).toEqual([
      { start: 0, end: 1, label: '10', boundLabels: ['0.0', '10'] },
      { start: 1, end: 2, label: '20', boundLabels: ['10', '20'] },
      { start: 2, end: 3, label: '+Inf', boundLabels: ['20', '+Inf'] },
    ]);
  });

  it('names the cell value as core does, and reads the interval of the x field', () => {
    const frame = rowsFrame();
    frame.fields[0].config.interval = 60000;

    expect(frameToBinnedHeatmap([frame])).toMatchObject({ valueName: 'Value', xInterval: 60000 });
    expect(frameToBinnedHeatmap([frame], undefined, linear)!.valueName).toBe('count');
    expect(frameToBinnedHeatmap([frame], undefined, { valueName: 'Requests' })!.valueName).toBe('Requests');
  });

  it('places le buckets at their bounds on a log scale, with no 0 bound', () => {
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b1', type: FieldType.number, values: [1], labels: { le: '1' } },
        { name: 'b2', type: FieldType.number, values: [2], labels: { le: '4' } },
        { name: 'b3', type: FieldType.number, values: [3], labels: { le: '+Inf' } },
      ],
    });
    const result = frameToBinnedHeatmap([frame], undefined, { rowsScale: { type: 'log', log: 2 } });
    expect(result!.yScale).toEqual({ type: 'log', log: 2 });
    // The first bucket starts one ratio (4) below its bound; +Inf reuses the previous ratio (4).
    expect(result!.yBuckets.map(({ start, end }) => [start, end])).toEqual([
      [0.25, 1],
      [1, 4],
      [4, 16],
    ]);
  });

  it('falls back to ordinal rows on a log scale when a bucket bound is 0', () => {
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b0', type: FieldType.number, values: [1], labels: { le: '0' } },
        { name: 'b1', type: FieldType.number, values: [2], labels: { le: '1' } },
      ],
    });
    const result = frameToBinnedHeatmap([frame], undefined, { rowsScale: { type: 'log', log: 2 } });
    expect(result!.yScale).toBeUndefined();
    expect(result!.yBuckets.map(({ start, end }) => [start, end])).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it('leaves out filtered cells but keeps their buckets on the axis', () => {
    const result = frameToBinnedHeatmap([rowsFrame()], undefined, { filter: { le: 6 } });
    expect(result!.cells.map((cell) => cell.value)).toEqual([7, 8, 9, 10]);
    expect(result!.valueMin).toBe(7);
    expect(result!.yBuckets).toHaveLength(3);
  });

  it('uses the first field as the X axis even when it is numeric (no time field)', () => {
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'x', type: FieldType.number, values: [1, 2] },
        { name: 'b1', type: FieldType.number, values: [5, 6], labels: { le: '10' } },
        { name: 'b2', type: FieldType.number, values: [7, 8], labels: { le: '20' } },
      ],
    });

    const result = frameToBinnedHeatmap([frame], undefined, linear);
    expect(result).not.toBeNull();
    // 2 buckets x 2 X values; the numeric X field is not treated as a bucket row.
    expect(result!.cells).toHaveLength(4);
    expect(findCell(result!.cells, 1, 0)).toMatchObject({ xStart: 1, xEnd: 2, yStart: 0, yEnd: 10, value: 5 });
    expect(findCell(result!.cells, 2, 10)).toMatchObject({ xStart: 2, xEnd: 3, yStart: 10, yEnd: 20, value: 8 });
    // A numeric X field drives a value axis, not a time axis.
    expect(result!.xIsTime).toBe(false);
  });

  it('falls back to unit-height index buckets when no le labels exist', () => {
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'a', type: FieldType.number, values: [3] },
        { name: 'b', type: FieldType.number, values: [4] },
      ],
    });

    const result = frameToBinnedHeatmap([frame]);
    expect(findCell(result!.cells, 1, 0)).toMatchObject({ yStart: 0, yEnd: 1, value: 3 });
    expect(findCell(result!.cells, 1, 1)).toMatchObject({ yStart: 1, yEnd: 2, value: 4 });
    // No le labels: rows are ordinal, labelled by field name at their center.
    expect(result!.yLabelPlacement).toBe('center');
    expect(result!.yBuckets).toEqual([
      { start: 0, end: 1, label: 'a', isName: true },
      { start: 1, end: 2, label: 'b', isName: true },
    ]);
  });
});

describe('frameToBinnedHeatmap - tick alignment of heatmap-rows', () => {
  const { auto, le, ge, unknown } = HeatmapCellLayout;
  const rowsFrame = (labels: Labels[]) =>
    toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        ...labels.map((label) => ({ name: 'Value', type: FieldType.number, values: [1], labels: label })),
      ],
    });
  const rows = (name: string, values: string[]) => rowsFrame(values.map((value) => ({ [name]: value })));
  const leRows = rows('le', ['0.1', '0.5', '1', '+Inf']);
  const geRows = rows('ge', ['0', '0.1', '0.5', '1']);
  const numberRows = rows('bucket', ['10', '20', '40', '80']);

  it.each<[string, DataFrame, HeatmapCellLayout | undefined, BinnedHeatmapData['yLabelPlacement'], string[]]>([
    ['le', leRows, undefined, 'bound', ['0.0-0.1', '0.1-0.5', '0.5-1', '1-+Inf']],
    ['le', leRows, auto, 'bound', ['0.0-0.1', '0.1-0.5', '0.5-1', '1-+Inf']],
    ['le', leRows, le, 'bound', ['0.0-0.1', '0.1-0.5', '0.5-1', '1-+Inf']],
    ['le', leRows, unknown, 'center', ['0.1', '0.5', '1', '+Inf']],
    ['le', leRows, ge, 'lowerBound', ['0.1-0.5', '0.5-1', '1-+Inf', '+Inf-+Inf']],
    ['ge', geRows, auto, 'lowerBound', ['0-0.1', '0.1-0.5', '0.5-1', '1-+Inf']],
    ['ge', geRows, le, 'bound', ['-Inf-0', '0-0.1', '0.1-0.5', '0.5-1']],
    ['ge', geRows, unknown, 'center', ['0', '0.1', '0.5', '1']],
    ['ge', geRows, ge, 'lowerBound', ['0-0.1', '0.1-0.5', '0.5-1', '1-+Inf']],
    ['other number', numberRows, auto, 'center', ['10', '20', '40', '80']],
    ['other number', numberRows, le, 'bound', ['-Inf-10', '10-20', '20-40', '40-80']],
    ['other number', numberRows, ge, 'lowerBound', ['10-20', '20-40', '40-80', '80-+Inf']],
  ])('gives the bounds of rows with %s labels (%#)', (_name, frame, layout, placement, bounds) => {
    const { yLabelPlacement, yBuckets } = frameToBinnedHeatmap([frame], undefined, { layout })!;

    expect(yLabelPlacement).toBe(placement);
    expect(yBuckets.map((bucket) => bucket.boundLabels?.join('-'))).toEqual(bounds);
  });

  it.each([
    [auto, 'center'],
    [le, 'bound'],
    [unknown, 'center'],
    [ge, 'lowerBound'],
  ])('keeps the names of rows with a text label (%s)', (layout, placement) => {
    const { yLabelPlacement, yBuckets } = frameToBinnedHeatmap([rows('pod', ['a', 'b'])], undefined, { layout })!;

    expect(yLabelPlacement).toBe(placement);
    expect(yBuckets).toEqual([
      { start: 0, end: 1, label: 'a', isName: true },
      { start: 1, end: 2, label: 'b', isName: true },
    ]);
  });

  it.each<[string, Labels[], BinnedHeatmapData['yLabelPlacement']]>([
    ['le', [{ le: '0.1' }, { pod: 'a' }, { le: '1' }], 'bound'],
    ['ge', [{ ge: '0' }, { pod: 'a' }], 'lowerBound'],
    ['text', [{ pod: 'a' }, { le: '0.1' }, { le: '1' }], 'center'],
  ])('takes the alignment of mixed rows from the %s label of the first row', (_name, labels, placement) => {
    expect(frameToBinnedHeatmap([rowsFrame(labels)])!.yLabelPlacement).toBe(placement);
  });

  it('puts the labels at the center when two frames have different alignments', () => {
    const named = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'a', type: FieldType.number, values: [1] },
      ],
    });

    expect(frameToBinnedHeatmap([leRows, named])!.yLabelPlacement).toBe('center');
    expect(frameToBinnedHeatmap([leRows, named], undefined, { layout: ge })!.yLabelPlacement).toBe('lowerBound');
  });
});

describe('frameToBinnedHeatmap - heatmap-cells', () => {
  it('uses explicit min/max bounds (sparse) and the first non-axis value field', () => {
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'xMin', type: FieldType.time, values: [1000, 2000] },
        { name: 'xMax', type: FieldType.time, values: [2000, 3000] },
        { name: 'yMin', type: FieldType.number, values: [0, 10] },
        { name: 'yMax', type: FieldType.number, values: [10, 20] },
        { name: 'Count', type: FieldType.number, values: [3, 7] },
      ],
    });

    // A linear Y bucket scale keeps the bounds as they are (the default log scale has no 0).
    const result = frameToBinnedHeatmap([frame], undefined, { rowsScale: { type: 'linear' } });
    expect(result!.cells).toHaveLength(2);
    expect(result!.cells[0]).toMatchObject({ xStart: 1000, xEnd: 2000, yStart: 0, yEnd: 10, value: 3 });
    expect(result!.cells[1]).toMatchObject({ xStart: 2000, xEnd: 3000, yStart: 10, yEnd: 20, value: 7 });
    // xMin/xMax are time fields, so the axis is time-based.
    expect(result!.xIsTime).toBe(true);
    // Cell bounds give bound-placed bucket labels (the upper edge per row).
    expect(result!.yLabelPlacement).toBe('bound');
    expect(result!.yBuckets).toEqual([
      { start: 0, end: 10, label: '10' },
      { start: 10, end: 20, label: '20' },
    ]);
  });

  it('infers cell size from center x/y values when only centers are present', () => {
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'x', type: FieldType.number, values: [10, 20] },
        { name: 'y', type: FieldType.number, values: [1, 2] },
        { name: 'Count', type: FieldType.number, values: [5, 8] },
      ],
    });

    const result = frameToBinnedHeatmap([frame]);
    // x step = 10 -> +/- 5; y step = 1 -> +/- 0.5
    expect(result!.cells[0]).toMatchObject({ xStart: 5, xEnd: 15, yStart: 0.5, yEnd: 1.5, value: 5 });
    // The center `x` field is numeric, so the axis is a value axis.
    expect(result!.xIsTime).toBe(false);
  });
});

describe('frameToBinnedHeatmap - dense heatmap-cells (core calculation output)', () => {
  // Two x columns by three y buckets, as core's "Calculate from data" emits them.
  const dense = (yConfig = {}, yMin = [1, 2, 4]) =>
    toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'xMin', type: FieldType.time, values: [1000, 1000, 1000, 2000, 2000, 2000] },
        { name: 'yMin', type: FieldType.number, values: [...yMin, ...yMin], config: yConfig },
        { name: 'Count', type: FieldType.number, values: [0, 3, 1, 2, 0, 5] },
      ],
    });

  it('spans each cell from its lower bound to the next bucket and x step', () => {
    const result = frameToBinnedHeatmap([dense()]);
    expect(result!.cells[0]).toMatchObject({ xStart: 1000, xEnd: 2000, yStart: 1, yEnd: 2 });
    // The top bucket repeats the last linear step (2).
    expect(result!.yBuckets.map(({ start, end }) => [start, end])).toEqual([
      [1, 2],
      [2, 4],
      [4, 6],
    ]);
    expect(result!.yScale).toEqual({ type: 'linear' });
  });

  it('keeps every cell and one bucket per Y bound when no filter is set', () => {
    const result = frameToBinnedHeatmap([dense()]);
    expect(result!.cells.map((cell) => cell.value)).toEqual([0, 3, 1, 2, 0, 5]);
    expect(result!.yBuckets.map(({ start, end }) => [start, end])).toEqual([
      [1, 2],
      [2, 4],
      [4, 6],
    ]);
  });

  it('reads a log scale from the yMin field config and extends the top bucket by ratio', () => {
    const result = frameToBinnedHeatmap([dense({ custom: { scaleDistribution: { type: 'log', log: 2 } } })]);
    expect(result!.yScale).toEqual({ type: 'log', log: 2 });
    expect(result!.yBuckets.at(-1)).toMatchObject({ start: 4, end: 8 });
  });

  it('replaces the field config scale with the rows scale', () => {
    const log = frameToBinnedHeatmap([dense()], undefined, { rowsScale: { type: 'log', log: 2 } });
    expect(log!.yScale).toEqual({ type: 'log', log: 2 });
    expect(log!.yBuckets.at(-1)).toMatchObject({ start: 4, end: 8 });

    const logField = dense({ custom: { scaleDistribution: { type: 'log', log: 2 } } });
    const linear = frameToBinnedHeatmap([logField], undefined, { rowsScale: { type: 'linear' } });
    expect(linear!.yScale).toEqual({ type: 'linear' });
    expect(linear!.yBuckets.at(-1)).toMatchObject({ start: 4, end: 6 });
  });

  it('keeps the field config scale for a log rows scale when a bound is 0 or less', () => {
    const rowsScale = { type: 'log', log: 2 } as const;
    const zero = dense({}, [0, 1, 2]);
    expect(frameToBinnedHeatmap([zero], undefined, { rowsScale })!.yScale).toEqual({ type: 'linear' });

    // One frame with a 0 bound keeps all the dense frames linear: they draw on one axis.
    const both = frameToBinnedHeatmap([dense(), zero], undefined, { rowsScale });
    expect(both!.yScale).toEqual({ type: 'linear' });
    expect(both!.yBuckets.map(({ start, end }) => [start, end])).toEqual([
      [0, 1],
      [1, 2],
      [2, 4],
      [2, 3],
      [4, 6],
    ]);
  });

  it("hides empty cells with core's default filter (le 1e-9)", () => {
    const result = frameToBinnedHeatmap([dense()], undefined, { filter: { le: 1e-9 } });
    expect(result!.cells.map((cell) => cell.value)).toEqual([3, 1, 2, 5]);
    // The Y range still covers every bucket.
    expect([result!.yMin, result!.yMax]).toEqual([1, 6]);
  });
});

describe('frameToBinnedHeatmap - Prometheus native histogram (sparse heatmap-cells)', () => {
  it('ends each cell at xMax and spans the explicit y bounds', () => {
    // The shape Grafana's Prometheus datasource emits for native histograms.
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'xMax', type: FieldType.time, values: [2000, 2000, 3000] },
        { name: 'yMin', type: FieldType.number, values: [0.5, 1, 0.5] },
        { name: 'yMax', type: FieldType.number, values: [1, 2, 1] },
        { name: 'count', type: FieldType.number, values: [4, 1, 2] },
        { name: 'yLayout', type: FieldType.number, values: [0, 0, 0] },
      ],
    });
    const result = frameToBinnedHeatmap([frame]);
    expect(result!.cells[0]).toMatchObject({ xStart: 1000, xEnd: 2000, yStart: 0.5, yEnd: 1, value: 4 });
    expect(result!.cells[2]).toMatchObject({ xStart: 2000, xEnd: 3000 });
  });

  // The buckets of a native histogram are exponential: 2^(1/4) apart.
  const sparseFrame = (yMin: number[], yMax: number[]) =>
    toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'xMax', type: FieldType.time, values: yMin.map(() => 2000) },
        { name: 'yMin', type: FieldType.number, values: yMin },
        { name: 'yMax', type: FieldType.number, values: yMax },
        { name: 'count', type: FieldType.number, values: yMin.map(() => 1) },
      ],
    });
  const positive = sparseFrame([2 ** -19.25, 2 ** 1.25], [2 ** -19, 2 ** 1.5]);

  it('draws positive bounds on a log 2 scale, as in core', () => {
    expect(frameToBinnedHeatmap([positive])!.yScale).toEqual({ type: 'log', log: 2 });
  });

  it('lets the Y bucket scale replace the log 2 scale', () => {
    const scaleOf = (rowsScale: BinnedHeatmapRowsScale) =>
      frameToBinnedHeatmap([positive], [positive], { rowsScale })!.yScale;
    expect(scaleOf({ type: 'log', log: 10 })).toEqual({ type: 'log', log: 10 });
    expect(scaleOf({ type: 'linear' })).toEqual({ type: 'linear' });
  });

  it('takes the log base from the yMin field config, as in core', () => {
    const frame = sparseFrame([1, 10], [10, 100]);
    frame.fields[1].config = { custom: { scaleDistribution: { type: 'log', log: 10 } } };
    expect(frameToBinnedHeatmap([frame])!.yScale).toEqual({ type: 'log', log: 10 });
  });

  it('keeps the log scale when a bucket has a bound of 0 or less', () => {
    // The zero bucket of a native histogram crosses 0, and a negative bucket is below it.
    const result = frameToBinnedHeatmap([sparseFrame([-2, -1, 1], [-1, 1, 2])])!;
    expect(result.yScale).toEqual({ type: 'log', log: 2 });
    // The axis starts at the smallest lower bound above 0. The two other buckets end there or below.
    expect(result.cells.map((cell) => [cell.yStart, cell.yEnd])).toEqual([[1, 2]]);
    expect(result).toMatchObject({ yMin: 1, yMax: 2 });
  });

  it('starts a bucket with a lower bound of 0 at the bottom of the axis', () => {
    const result = frameToBinnedHeatmap([sparseFrame([0, 10], [10, 20])])!;
    // The smallest lower bound above 0 is 10. The whole magnitude below it is 8.
    expect(result.cells.map((cell) => [cell.yStart, cell.yEnd])).toEqual([
      [8, 10],
      [10, 20],
    ]);
    expect(result).toMatchObject({ yMin: 8, yMax: 20 });
  });

  it('keeps a floor that is a whole magnitude, on a log 10 scale', () => {
    // `Math.log(1000) / Math.log(10)` is 2.9999999999999996. The floor is 1000, not 100.
    const result = frameToBinnedHeatmap([sparseFrame([0, 1000], [2000, 10000])], undefined, {
      rowsScale: { type: 'log', log: 10 },
    })!;
    expect(result.cells.map((cell) => [cell.yStart, cell.yEnd])).toEqual([
      [1000, 2000],
      [1000, 10000],
    ]);
    expect(result).toMatchObject({ yMin: 1000, yMax: 10000 });
  });

  describe('with more than one sparse frame', () => {
    it('uses one floor for all the frames', () => {
      // The smallest lower bound above 0 is 0.5, in the first frame.
      const result = frameToBinnedHeatmap([sparseFrame([0.5], [1]), sparseFrame([0, 8], [16, 16])])!;
      expect(result.yScale).toEqual({ type: 'log', log: 2 });
      // The bucket from 0 to 16 of the second frame starts at 0.5, not at 8.
      expect(result.cells.map((cell) => [cell.yStart, cell.yEnd])).toEqual([
        [0.5, 1],
        [0.5, 16],
        [8, 16],
      ]);
      expect(result).toMatchObject({ yMin: 0.5, yMax: 16 });
    });

    it('keeps the axis above 0 when one frame has no lower bound above 0', () => {
      // The second frame has only a zero bucket and a negative bucket.
      const result = frameToBinnedHeatmap([sparseFrame([1], [2]), sparseFrame([-1, -2], [4, -1])])!;
      expect(result.yScale).toEqual({ type: 'log', log: 2 });
      // The zero bucket starts at the floor of the first frame. The negative bucket is not drawn.
      expect(result.cells.map((cell) => [cell.yStart, cell.yEnd])).toEqual([
        [1, 2],
        [1, 4],
      ]);
      expect(result).toMatchObject({ yMin: 1, yMax: 4 });
    });
  });

  it('keeps every bucket on a linear Y bucket scale', () => {
    const result = frameToBinnedHeatmap([sparseFrame([-2, -1, 1], [-1, 1, 2])], undefined, {
      rowsScale: { type: 'linear' },
    })!;
    expect(result.cells).toHaveLength(3);
    expect(result).toMatchObject({ yMin: -2, yMax: 2 });
  });

  it('keeps one label per bucket bound when no lower bound is above 0', () => {
    expect(frameToBinnedHeatmap([sparseFrame([-2, -1], [-1, 0])])!.yScale).toBeUndefined();
  });
});

describe('frameToBinnedHeatmap - large inputs', () => {
  it('collects 200,000 cells without spreading them into a call', () => {
    const count = 200_000;
    const zeros = new Array<number>(count).fill(0);
    const ones = new Array<number>(count).fill(1);
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'xMin', type: FieldType.time, values: zeros },
        { name: 'xMax', type: FieldType.time, values: ones },
        { name: 'yMin', type: FieldType.number, values: zeros },
        { name: 'yMax', type: FieldType.number, values: ones },
        { name: 'Count', type: FieldType.number, values: ones },
      ],
    });

    const result = frameToBinnedHeatmap([frame], undefined, { rowsScale: { type: 'linear' } });

    expect(result!.cells).toHaveLength(count);
  });
});

describe('frameToBinnedHeatmap - the column of a cell', () => {
  const columnOf = (frames: DataFrame[], value: number, options?: Parameters<typeof frameToBinnedHeatmap>[2]) => {
    const { cells, columns } = frameToBinnedHeatmap(frames, undefined, options)!;
    const { field, rowIndex } = cells.find((cell) => cell.value === value)!;
    return columns?.get(field)?.(rowIndex);
  };
  const leRows = (les: string[], counts: number[][]) =>
    toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1, 2] },
        ...les.map((le, i) => ({ name: le, type: FieldType.number, values: counts[i], labels: { le } })),
      ],
    });
  const cellsFrame = (y: Record<string, number[]>) =>
    toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'xMin', type: FieldType.time, values: [1, 1, 2, 2] },
        ...Object.entries(y).map(([name, values]) => ({ name, type: FieldType.number, values })),
        { name: 'count', type: FieldType.number, values: [3, 4, 5, 6] },
      ],
    });

  it('has the le rows from the lowest bound up', () => {
    const frame = leRows(
      ['+Inf', '1', '5'],
      [
        [30, 31],
        [10, 11],
        [20, 21],
      ]
    );
    expect(columnOf([frame], 21)).toEqual({ counts: [11, 21, 31], active: 1 });
  });

  it('has the counts of the cells that the filter hides, as core', () => {
    const frame = leRows(
      ['1', '5', '+Inf'],
      [
        [2, 2],
        [9, 9],
        [40, 40],
      ]
    );
    expect(columnOf([frame], 9, { filter: { le: 5, ge: 20 } })).toEqual({ counts: [2, 9, 40], active: 1 });
  });

  it('has the rows of the frame of the cell only', () => {
    const frames = [
      leRows(
        ['1', '5'],
        [
          [1, 2],
          [3, 4],
        ]
      ),
      leRows(
        ['1', '5'],
        [
          [5, 6],
          [7, 8],
        ]
      ),
    ];
    expect(columnOf(frames, 2)).toEqual({ counts: [2, 4], active: 0 });
    expect(columnOf(frames, 7)).toEqual({ counts: [5, 7], active: 1 });
  });

  it.each(['yMin', 'yMax', 'y'])('has the buckets of a dense frame with the bound %s', (name) => {
    expect(columnOf([cellsFrame({ [name]: [10, 20, 10, 20] })], 6)).toEqual({ counts: [5, 6], active: 1 });
  });

  it('is not available for a sparse frame, as core', () => {
    expect(columnOf([cellsFrame({ yMin: [1, 2, 1, 2], yMax: [2, 4, 2, 4] })], 6)).toBeUndefined();
  });
});

describe('frameToBinnedHeatmap - no usable data', () => {
  it('returns null when no cells can be derived', () => {
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [{ name: 'time', type: FieldType.time, values: [1] }],
    });
    expect(frameToBinnedHeatmap([frame])).toBeNull();
  });
});

describe('frameToBinnedHeatmap - one number field per frame', () => {
  // grafana/dataviz#798: each frame gave its single field the row [0, 1), so
  // every frame drew in the same row.
  const oneFieldFrame = (name: string, values: number[]): DataFrame =>
    toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1, 2] },
        { name, type: FieldType.number, values },
      ],
    });

  it('gives each frame its own row', () => {
    const result = frameToBinnedHeatmap([oneFieldFrame('A-series', [1, 2]), oneFieldFrame('B-series', [3, 4])]);

    expect(result).not.toBeNull();
    expect(result!.yBuckets.map((bucket) => bucket.label)).toEqual(['A-series', 'B-series']);
    expect(result!.yBuckets.map((bucket) => bucket.start)).toEqual([0, 1]);
    expect(result!.yBuckets.map((bucket) => bucket.end)).toEqual([1, 2]);
    // Two rows x two timestamps, no cell sharing a position with another frame.
    expect(result!.cells).toHaveLength(4);
    expect(findCell(result!.cells, 1, 0)).toMatchObject({ value: 1, yEnd: 1 });
    expect(findCell(result!.cells, 1, 1)).toMatchObject({ value: 3, yEnd: 2 });
    expect(new Set(result!.cells.map((cell) => `${cell.yStart}`)).size).toBe(2);
  });

  it('gives each frame with several fields its own block of rows', () => {
    const twoFieldFrame = (prefix: string, valuesA: number[], valuesB: number[]): DataFrame =>
      toDataFrame({
        meta: { type: DataFrameType.HeatmapRows },
        fields: [
          { name: 'time', type: FieldType.time, values: [1, 2] },
          { name: `${prefix}-A`, type: FieldType.number, values: valuesA },
          { name: `${prefix}-B`, type: FieldType.number, values: valuesB },
        ],
      });
    const result = frameToBinnedHeatmap([
      twoFieldFrame('first', [1, 2], [3, 4]),
      twoFieldFrame('second', [5, 6], [7, 8]),
    ]);

    expect(result).not.toBeNull();
    expect(result!.yBuckets.map((bucket) => bucket.label)).toEqual(['first-A', 'first-B', 'second-A', 'second-B']);
    expect(result!.yBuckets.map((bucket) => bucket.start)).toEqual([0, 1, 2, 3]);
    expect(result!.yBuckets.map((bucket) => bucket.end)).toEqual([1, 2, 3, 4]);
    expect(findCell(result!.cells, 1, 2)).toMatchObject({ value: 5, yEnd: 3 });
  });

  it('keeps the single frame layout', () => {
    const result = frameToBinnedHeatmap([oneFieldFrame('A-series', [1, 2])]);

    expect(result!.yBuckets.map((bucket) => bucket.start)).toEqual([0]);
    expect(result!.yBuckets.map((bucket) => bucket.end)).toEqual([1]);
    expect(findCell(result!.cells, 1, 0)).toMatchObject({ yStart: 0, yEnd: 1, value: 1 });
  });

  it('joins one-field frames on a numeric X field when there is no time field', () => {
    const numericFrame = (name: string, values: number[]): DataFrame =>
      toDataFrame({
        meta: { type: DataFrameType.HeatmapRows },
        fields: [
          { name: 'x', type: FieldType.number, values: [1, 2] },
          { name, type: FieldType.number, values },
        ],
      });
    const result = frameToBinnedHeatmap([numericFrame('first', [1, 2]), numericFrame('second', [3, 4])]);

    expect(result).not.toBeNull();
    expect(result!.xIsTime).toBe(false);
    expect(result!.yBuckets.map((bucket) => bucket.label)).toEqual(['first', 'second']);
    expect(result!.yBuckets.map((bucket) => bucket.start)).toEqual([0, 1]);
    expect(result!.yBuckets.map((bucket) => bucket.end)).toEqual([1, 2]);
    expect(findCell(result!.cells, 1, 0)).toMatchObject({ value: 1 });
    expect(findCell(result!.cells, 1, 1)).toMatchObject({ value: 3 });
  });

  it('keeps a field display name when joining one-field frames', () => {
    const named = oneFieldFrame('a', [1, 2]);
    named.fields[1].state = { ...named.fields[1].state, displayName: 'Requests', multipleFrames: true };
    const result = frameToBinnedHeatmap([named, oneFieldFrame('b', [3, 4])]);

    expect(result!.yBuckets.map((bucket) => bucket.label)).toEqual(['Requests', 'b']);
  });

  it('keeps the value field of the first frame when a cells frame sits between series frames', () => {
    const cells = toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'xMin', type: FieldType.time, values: [1000] },
        { name: 'xMax', type: FieldType.time, values: [2000] },
        { name: 'yMin', type: FieldType.number, values: [0] },
        { name: 'yMax', type: FieldType.number, values: [1] },
        { name: 'Count', type: FieldType.number, values: [4] },
      ],
    });
    const result = frameToBinnedHeatmap([oneFieldFrame('A-series', [1, 2]), cells, oneFieldFrame('B-series', [3, 4])]);

    expect(result!.valueField.name).toBe('A-series');
  });
});

describe('frameToBinnedHeatmap - one number field per frame with le labels', () => {
  // grafana/dataviz#798 follow-up: six Random Walk series, each frame one field
  // with `le=$seriesIndex`, must draw six rows like core, not one row at 0.
  const leFrame = (le: string, value: number): DataFrame =>
    toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'value', type: FieldType.number, values: [value], labels: { le } },
      ],
    });

  it('gives each one-field le frame its own row', () => {
    const frames = ['0', '1', '2', '3', '4', '5'].map((le, i) => leFrame(le, i + 1));
    const result = frameToBinnedHeatmap(frames);

    expect(result).not.toBeNull();
    expect(result!.yBuckets).toHaveLength(6);
    expect(result!.yBuckets.map((bucket) => bucket.label)).toEqual(['0', '1', '2', '3', '4', '5']);
    expect(result!.yBuckets.map((bucket) => bucket.start)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(result!.yBuckets.map((bucket) => bucket.end)).toEqual([1, 2, 3, 4, 5, 6]);
    // As in core, the merged rows use the previous series label as the lower bound.
    expect(result!.yBuckets.map((bucket) => bucket.boundLabels?.[0])).toEqual(['0.0', '0', '1', '2', '3', '4']);
    expect(new Set(result!.cells.map((cell) => cell.yStart)).size).toBe(6);
    expect(findCell(result!.cells, 1, 2)).toMatchObject({ yStart: 2, yEnd: 3, value: 3 });
  });

  it.each<[string, BinnedHeatmapRowsScale]>([
    ['auto', { type: 'auto' }],
    ['linear', { type: 'linear' }],
    ['log', { type: 'log', log: 2 }],
  ])('matches one wide frame on the %s scale', (_name, rowsScale) => {
    // le 10, 5, 1 in that order: core joins the one-field frames and sorts
    // them by le, so every scale matches one wide frame (grafana/dataviz#799).
    const frames = [leFrame('10', 10), leFrame('5', 5), leFrame('1', 1)];
    const wide = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b10', type: FieldType.number, values: [10], labels: { le: '10' } },
        { name: 'b5', type: FieldType.number, values: [5], labels: { le: '5' } },
        { name: 'b1', type: FieldType.number, values: [1], labels: { le: '1' } },
      ],
    });
    const result = frameToBinnedHeatmap(frames, undefined, { rowsScale });
    const expected = frameToBinnedHeatmap([wide], undefined, { rowsScale });

    expect(result!.yScale).toEqual(expected!.yScale);
    expect(result!.yBuckets).toEqual(expected!.yBuckets);
    expect(
      result!.cells.map(({ xStart, xEnd, yStart, yEnd, value }) => ({ xStart, xEnd, yStart, yEnd, value }))
    ).toEqual(expected!.cells.map(({ xStart, xEnd, yStart, yEnd, value }) => ({ xStart, xEnd, yStart, yEnd, value })));
  });

  it('gives the link of a cell its row in the source frame when the le frames have different times', () => {
    const frames = [
      { le: '1', times: [1, 2, 3], values: [11, 12, 13] },
      { le: '5', times: [2, 3], values: [22, 23] },
    ].map(({ le, times, values }) =>
      toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: times },
          { name: 'count', type: FieldType.number, values, labels: { le } },
        ],
      })
    );
    for (const { fields } of frames) {
      const [, count] = fields;
      count.getLinks = ({ valueRowIndex }) => [
        { href: '', title: String(count.values[valueRowIndex!]), target: undefined, origin: count },
      ];
    }
    const cells = frameToBinnedHeatmap(frames)!.cells.filter(({ value }) => value != null);
    expect(cells.map(({ value }) => value)).toEqual([11, 12, 13, 22, 23]);
    expect(cells.map(({ field, rowIndex }) => field.getLinks!({ valueRowIndex: rowIndex })[0].title)).toEqual(
      cells.map(({ value }) => String(value))
    );
  });

  it('sorts one-field le frames and uses their le bounds on linear and log scales', () => {
    const frames = [leFrame('10', 10), leFrame('5', 5), leFrame('1', 1)];
    const linear = frameToBinnedHeatmap(frames, undefined, { rowsScale: { type: 'linear' } });
    expect(linear!.yBuckets.map(({ start, end, label }) => [start, end, label])).toEqual([
      [0, 1, '1'],
      [1, 5, '5'],
      [5, 10, '10'],
    ]);

    const log = frameToBinnedHeatmap(frames, undefined, { rowsScale: { type: 'log', log: 2 } });
    expect(log!.yScale).toEqual({ type: 'log', log: 2 });
    expect(log!.yBuckets.map(({ start, end, label }) => [start, end, label])).toEqual([
      [0.2, 1, '1'],
      [1, 5, '5'],
      [5, 10, '10'],
    ]);
  });

  it('keeps the row of a frame whose every cell the default filter hides', () => {
    // grafana/dataviz#799: core keeps an empty `zero` row. The frame was skipped
    // before its row was counted, so the panel drew two rows instead of three.
    const oneFieldFrame = (name: string, values: number[]): DataFrame =>
      toDataFrame({
        meta: { type: DataFrameType.HeatmapRows },
        fields: [
          { name: 'time', type: FieldType.time, values: values.map((_, index) => index + 1) },
          { name, type: FieldType.number, values },
        ],
      });
    const result = frameToBinnedHeatmap(
      [oneFieldFrame('zero', [0, 0]), oneFieldFrame('middle', [1, 1]), oneFieldFrame('top', [2, 2])],
      undefined,
      { filter: { le: 1e-9 } }
    );

    expect(result).not.toBeNull();
    expect(result!.yBuckets.map((bucket) => bucket.label)).toEqual(['zero', 'middle', 'top']);
    expect(result!.yBuckets.map((bucket) => bucket.start)).toEqual([0, 1, 2]);
    expect(result!.yBuckets.map((bucket) => bucket.end)).toEqual([1, 2, 3]);
    expect(result!.cells.map((cell) => cell.value)).toEqual([1, 1, 2, 2]);
  });

  it('keeps the rows when the default filter hides every cell', () => {
    const oneFieldFrame = (name: string, values: number[]): DataFrame =>
      toDataFrame({
        meta: { type: DataFrameType.HeatmapRows },
        fields: [
          { name: 'time', type: FieldType.time, values: values.map((_, index) => index + 1) },
          { name, type: FieldType.number, values },
        ],
      });
    const result = frameToBinnedHeatmap([oneFieldFrame('zero', [0]), oneFieldFrame('also zero', [0])], undefined, {
      filter: { le: 1e-9 },
    });

    expect(result).not.toBeNull();
    expect(result!.cells).toEqual([]);
    expect(result!.yBuckets.map((bucket) => bucket.label)).toEqual(['zero', 'also zero']);
  });

  it('still shares the bounds of one histogram frame with several le buckets', () => {
    const frame = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b0', type: FieldType.number, values: [1], labels: { le: '0' } },
        { name: 'b1', type: FieldType.number, values: [2], labels: { le: '1' } },
      ],
    });
    const result = frameToBinnedHeatmap([frame]);

    expect(result!.yBuckets.map((bucket) => bucket.start)).toEqual([0, 1]);
    expect(result!.yBuckets.map((bucket) => bucket.end)).toEqual([1, 2]);
    expect(result!.yBuckets.map((bucket) => bucket.label)).toEqual(['0', '1']);
  });

  it('does not offset a histogram frame after a named frame', () => {
    // A named frame owns row [0, 1), but the numeric `le` bounds of the
    // histogram frame must not move with it (grafana/dataviz#799 review).
    const named = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'value', type: FieldType.number, values: [1] },
      ],
    });
    const histogram = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b0', type: FieldType.number, values: [1], labels: { le: '10' } },
        { name: 'b1', type: FieldType.number, values: [2], labels: { le: '20' } },
      ],
    });
    const result = frameToBinnedHeatmap([named, histogram], undefined, { rowsScale: { type: 'linear' } });

    expect(result!.yBuckets.find((bucket) => bucket.label === 'value')).toMatchObject({ start: 0, end: 1 });
    expect(result!.yBuckets.find((bucket) => bucket.label === '10')).toMatchObject({ start: 0, end: 10 });
    expect(result!.yBuckets.find((bucket) => bucket.label === '20')).toMatchObject({ start: 10, end: 20 });
  });

  it('keeps the shared histogram bounds when the histogram comes first', () => {
    // Named rows and histogram frames share coordinates by design; only an
    // owning frame moves its row block.
    const named = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'value', type: FieldType.number, values: [1] },
      ],
    });
    const histogram = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b0', type: FieldType.number, values: [1], labels: { le: '10' } },
        { name: 'b1', type: FieldType.number, values: [2], labels: { le: '20' } },
      ],
    });
    const result = frameToBinnedHeatmap([histogram, named], undefined, { rowsScale: { type: 'linear' } });

    expect(result!.yBuckets.find((bucket) => bucket.label === 'value')).toMatchObject({ start: 0, end: 1 });
    expect(result!.yBuckets.find((bucket) => bucket.label === '10')).toMatchObject({ start: 0, end: 10 });
    expect(result!.yBuckets.find((bucket) => bucket.label === '20')).toMatchObject({ start: 10, end: 20 });
  });

  it('drops the log scale when a named row shares the axis with a log histogram', () => {
    const histogram = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b0', type: FieldType.number, values: [1], labels: { le: '1' } },
        { name: 'b1', type: FieldType.number, values: [2], labels: { le: '4' } },
      ],
    });
    const named = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'named', type: FieldType.number, values: [1] },
      ],
    });
    const result = frameToBinnedHeatmap([named, histogram], undefined, { rowsScale: { type: 'log', log: 2 } });

    expect(result!.yScale).toBeUndefined();
  });

  it('applies the log scale to an one-field le frame next to a histogram', () => {
    const series = leFrame('2', 1);
    const histogram = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b0', type: FieldType.number, values: [1], labels: { le: '1' } },
        { name: 'b1', type: FieldType.number, values: [2], labels: { le: '4' } },
        { name: 'b2', type: FieldType.number, values: [3], labels: { le: '+Inf' } },
      ],
    });
    const result = frameToBinnedHeatmap([series, histogram], undefined, { rowsScale: { type: 'log', log: 2 } });

    expect(result!.yScale).toEqual({ type: 'log', log: 2 });
    expect(result!.yMin).toBe(0.25);
    expect(result!.yBuckets.find((bucket) => bucket.label === '2')).toMatchObject({ start: 1, end: 2 });
  });

  it('does not take the lower label from a histogram that takes no row', () => {
    const histogram = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'b0', type: FieldType.number, values: [1], labels: { le: '1' } },
        { name: 'b1', type: FieldType.number, values: [2], labels: { le: '4' } },
      ],
    });
    const result = frameToBinnedHeatmap([leFrame('1', 1), leFrame('2', 2), histogram, leFrame('5', 5)]);

    expect(result!.yBuckets.find((bucket) => bucket.label === '5')).toMatchObject({ boundLabels: ['2', '5'] });
  });

  it('does not take the lower label from a cells frame that takes no row', () => {
    const cells = toDataFrame({
      meta: { type: DataFrameType.HeatmapCells },
      fields: [
        { name: 'xMin', type: FieldType.time, values: [1000] },
        { name: 'xMax', type: FieldType.time, values: [2000] },
        { name: 'yMin', type: FieldType.number, values: [10] },
        { name: 'yMax', type: FieldType.number, values: [11] },
        { name: 'Count', type: FieldType.number, values: [1] },
      ],
    });
    const result = frameToBinnedHeatmap([leFrame('1', 1), cells, leFrame('3', 3)]);

    expect(result!.yBuckets.find((bucket) => bucket.label === '3')).toMatchObject({ boundLabels: ['1', '3'] });
  });

  it('clears the lower label after a named row', () => {
    const named = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'value', type: FieldType.number, values: [1] },
      ],
    });
    const result = frameToBinnedHeatmap([leFrame('1', 1), named, leFrame('3', 3)]);

    expect(result!.yBuckets.find((bucket) => bucket.label === '3')).toMatchObject({ boundLabels: ['0.0', '3'] });
  });
});
