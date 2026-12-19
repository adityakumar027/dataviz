import path from 'node:path';
import type { YAXisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { AXIS_OFFSET_STEP } from 'lib/echarts/axes/yAxes';
import { type EChartsType } from 'lib/echarts/echarts';
import { isOnXAxisLabels, panTimeRange, rangeTransform, X_AXIS_LABEL_BAND, yAxisAt } from './timePan';

// Core `calculatePanRange` is `@internal` and not in the exports of `@grafana/ui`, so the test loads its file.
// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/XAxisInteractionAreaPlugin.tsx
const { calculatePanRange } = require(
  path.join(path.dirname(require.resolve('@grafana/ui')), 'components/uPlot/plugins/XAxisInteractionAreaPlugin.cjs')
);

// Viz contract 26.1: the pan gives the same range as core `calculatePanRange` of `@grafana/ui`.
describe('panTimeRange', () => {
  const range = { from: 1_000_000, to: 1_600_000 };
  const plotWidth = 600;
  const perPixel = (range.to - range.from) / plotWidth;

  it.each([100, -100, 3, -250])('gives the range of core for a drag of %d px', (dragPixels) => {
    expect(panTimeRange(range, dragPixels, perPixel)).toEqual(
      calculatePanRange(range.from, range.to, dragPixels, plotWidth)
    );
  });

  it('keeps the width, and a drag to the right shows earlier time', () => {
    const next = panTimeRange(range, 100, perPixel);
    expect(next.to - next.from).toBe(range.to - range.from);
    expect(next.from).toBeLessThan(range.from);
  });

  it.each([
    [100, { from: 950_000, to: 1_550_000 }],
    [-100, { from: 1_050_000, to: 1_650_000 }],
    [20, { from: 980_000, to: 1_580_000 }],
  ])('stops a drag of %d px at the ends of the bounds, with the same width', (dragPixels, expected) => {
    expect(panTimeRange(range, dragPixels, perPixel, { from: 950_000, to: 1_650_000 })).toEqual(expected);
  });
});

describe('rangeTransform', () => {
  const start = { from: 1_000_000, to: 1_600_000 };

  it('shifts the picture by the px of a pan, with no scale', () => {
    expect(rangeTransform(start, { from: 900_000, to: 1_500_000 }, 600)).toEqual({ scale: 1, shift: 100 });
  });

  it('puts each time of a pinch on its pixel of the shown range', () => {
    const shown = { from: 1_150_000, to: 1_450_000 };
    const { scale, shift } = rangeTransform(start, shown, 600);
    // 1_300_000 is at 300 px of both ranges, and the start of the shown range goes to 0 px.
    expect(scale * 300 + shift).toBe(300);
    expect(scale * 150 + shift).toBe(0);
  });
});

// Issue #559: which y axis has a point on its labels.
describe('yAxisAt', () => {
  // A plot grid from x 100 to 300 and y 10 to 200, in a chart of 400 px.
  const chart = {
    getWidth: () => 400,
    containPixel: (_finder: unknown, [x, y]: number[]) => x >= 100 && x <= 300 && y >= 10 && y <= 200,
  } as unknown as EChartsType;
  const at = (axes: YAXisOption[], x: number, y = 100) => yAxisAt(chart, axes, x, y);

  it('gives the axis of the side of the point, and no axis in the grid or out of its height', () => {
    const axes: YAXisOption[] = [{ position: 'left' }, { position: 'right' }];
    expect(at(axes, 80)).toBe(0);
    expect(at(axes, 320)).toBe(1);
    expect(at(axes, 200)).toBeNull();
    expect(at(axes, 80, 5)).toBeNull();
    expect(at(axes, 80, 205)).toBeNull();
  });

  it('gives each axis of a side its own step, and the outer axis the px to the edge of the chart', () => {
    const axes: YAXisOption[] = [
      { position: 'left', offset: AXIS_OFFSET_STEP },
      { position: 'left', offset: 0 },
    ];
    expect(at(axes, 99)).toBe(1);
    expect(at(axes, 100 - AXIS_OFFSET_STEP)).toBe(1);
    expect(at(axes, 99 - AXIS_OFFSET_STEP)).toBe(0);
    expect(at(axes, 1)).toBe(0);
    // With one axis, that axis is the outer axis.
    expect(at([{ position: 'left' }], 1)).toBe(0);
  });

  it.each<[string, YAXisOption]>([
    ['a category axis', { type: 'category', position: 'left' }],
    ['a time axis', { type: 'time', position: 'left' }],
    ['a value axis along x (horizontal bars)', { type: 'value', position: 'bottom' }],
    ['an axis with no labels', { position: 'left', axisLabel: { show: false } }],
  ])('gives no pan to %s', (_name, axis) => {
    expect(at([axis], 80)).toBeNull();
    // The axis is also not the outer axis of the side.
    expect(at([axis, { position: 'left', type: 'log' }], 1)).toBe(1);
  });
});

// A chart whose grid ends at `bottom`: a point is in the grid when its y is at most `bottom`.
const gridEndingAt = (bottom: number) =>
  ({ containPixel: (_finder: unknown, point: number[]) => point[1] <= bottom }) as unknown as EChartsType;

describe('isOnXAxisLabels', () => {
  it('counts the band under the grid as the labels', () => {
    const chart = gridEndingAt(200);
    expect(isOnXAxisLabels(chart, 10, 201)).toBe(true);
    expect(isOnXAxisLabels(chart, 10, 200 + X_AXIS_LABEL_BAND)).toBe(true);
    expect(isOnXAxisLabels(chart, 10, 200 + X_AXIS_LABEL_BAND + 1)).toBe(false);
  });

  it('counts the band it is given, for the lanes that push the labels down', () => {
    // Three lanes of markers move the labels 21 px down, so the band is 24 + 21 (issue #1081).
    const chart = gridEndingAt(200);
    const band = X_AXIS_LABEL_BAND + 21;
    expect(isOnXAxisLabels(chart, 10, 200 + X_AXIS_LABEL_BAND + 5, band)).toBe(true);
    expect(isOnXAxisLabels(chart, 10, 200 + band)).toBe(true);
    expect(isOnXAxisLabels(chart, 10, 200 + band + 1, band)).toBe(false);
  });

  it('does not count a point in the plot', () => {
    expect(isOnXAxisLabels(gridEndingAt(200), 10, 100)).toBe(false);
  });
});
