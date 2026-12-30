import { createTheme } from '@grafana/data';
import { type GraphicComponentOption } from 'echarts';
import {
  COLOR_SCALE_THICKNESS,
  getColorScaleTicks,
  getHeatmapColorScaleBarPosition,
  getHeatmapColorScaleLabels,
  getHeatmapColorScaleLayout,
  type HeatmapColorScaleLayout,
  type HeatmapColorScaleLayoutParams,
} from './heatmapColorScale';

const theme = createTheme();
const format = (value: number) => String(value);
const labels = (ticks: Array<{ label: string }>) => ticks.map(({ label }) => label);
const texts = (group: GraphicComponentOption) =>
  ('children' in group ? (group.children ?? []) : []).map((child) => ({
    x: child.x,
    y: child.y,
    style: 'style' in child && child.style && 'text' in child.style ? child.style : undefined,
  }));
const layoutOf = (params: Partial<HeatmapColorScaleLayoutParams>) =>
  getHeatmapColorScaleLayout({
    placement: 'right',
    min: 1,
    max: 21,
    format,
    plotWidth: 762,
    plotHeight: 322,
    ...params,
  });

describe('getColorScaleTicks', () => {
  it.each([
    ['a vertical scale of 280 px', 280, true, ['1', '4', '7', '10', '12', '15', '18', '21']],
    ['a vertical scale of 228 px', 228, true, ['1', '5', '9', '13', '17', '21']],
    ['a horizontal scale of 300 px', 300, false, ['1', '6', '11', '16', '21']],
  ])('gives the ticks of core for %s', (_name, length, vertical, expected) => {
    expect(labels(getColorScaleTicks(1, 21, format, length, vertical))).toEqual(expected);
  });

  it('puts each tick where its snapped value is on the scale', () => {
    expect(getColorScaleTicks(5, 8, format, 130, true)).toEqual([
      { position: 0, label: '5' },
      { position: 2 / 3, label: '7' },
      { position: 1, label: '8' },
    ]);
  });

  it('removes ticks until the labels are different', () => {
    expect(labels(getColorScaleTicks(0, 2, format, 280, true))).toEqual(['0', '1', '2']);
    expect(labels(getColorScaleTicks(0, 1, (value) => value.toFixed(0), 280, false))).toEqual(['0', '1']);
  });

  it('removes ticks until the widest label fits', () => {
    const units = (value: number) => (value === 0 || value === 100 ? String(value) : `${value} units`);
    expect(labels(getColorScaleTicks(0, 100, units, 300, false))).toEqual(['0', '50 units', '100']);
  });

  it('does not snap the values when a bound is not an integer', () => {
    expect(labels(getColorScaleTicks(0.5, 2.5, format, 105, true))).toEqual(['0.5', '1.5', '2.5']);
  });

  it('gives the two ends for an empty range or a scale with no length', () => {
    expect(getColorScaleTicks(5, 5, format, 280, true)).toEqual([
      { position: 0, label: '5' },
      { position: 1, label: '5' },
    ]);
    expect(labels(getColorScaleTicks(1, 21, format, 0, false))).toEqual(['1', '21']);
  });
});

describe('getHeatmapColorScaleLayout', () => {
  it('gives no layout when the color scale is hidden', () => {
    expect(layoutOf({ placement: 'none' })).toBeUndefined();
  });

  it('puts a bar of at most 300 px below the plot, 25 px from the left edge', () => {
    expect(layoutOf({ placement: 'bottom' })).toMatchObject({
      orient: 'horizontal',
      length: 300,
      right: 0,
      bottom: 45,
    });
    expect(layoutOf({ placement: 'bottom', plotWidth: 200 })?.length).toBe(175);
    expect(layoutOf({ placement: 'bottom', plotWidth: 10 })?.length).toBe(0);
    expect(layoutOf({ placement: 'bottom', plotWidth: undefined })?.length).toBe(300);
  });

  it('puts a bar of at most 280 px in a column on the right that fits the labels', () => {
    expect(layoutOf({})).toMatchObject({ orient: 'vertical', length: 280, right: 49, bottom: 0 });
    expect(layoutOf({ plotHeight: 248 })?.length).toBe(228);
    expect(layoutOf({ plotHeight: 15 })?.length).toBe(0);
    expect(layoutOf({ plotHeight: undefined })?.length).toBe(280);
    expect(layoutOf({ max: 21000 })?.right).toBe(73);
  });

  it.each([
    ['a number of px', 200, 762, 200],
    ['a number of px over 60% of the panel', 400, 500, 300],
    ['a string of px', '200px', 762, 200],
    ['a string of px in capitals, with spaces around it', ' 200PX ', 762, 200],
    ['a percent of the panel width', '35%', 762, 266.7],
    ['a percent over the panel width', '150%', 762, 762],
    ['a fitted column over 60% of the panel', undefined, 60, 36],
  ])('makes the column on the right as wide as %s', (_name, width, plotWidth, right) => {
    expect(layoutOf({ width, plotWidth })?.right).toBeCloseTo(right, 1);
  });

  it.each([
    ['no width', undefined],
    ['0', 0],
    ['a negative number', -20],
    ['an empty string', ''],
    ['a number with no unit', '200'],
    ['a unit that is not px or %', '20em'],
    ['a space between the number and the unit', '35 %'],
  ])('fits the column to the labels for %s', (_name, width) => {
    expect(layoutOf({ width })?.right).toBe(49);
  });

  it('fits the column to the labels for a percent when the panel width is not known', () => {
    expect(layoutOf({ width: '35%', plotWidth: undefined })?.right).toBe(49);
  });
});

describe('getHeatmapColorScaleBarPosition', () => {
  const horizontal = layoutOf({ placement: 'bottom' }) as HeatmapColorScaleLayout;
  const vertical = layoutOf({ width: 200 }) as HeatmapColorScaleLayout;

  it('puts the bar 25 px from the left edge, above the label row', () => {
    expect(getHeatmapColorScaleBarPosition(horizontal, { side: 0, end: 0 })).toEqual({ left: 25, bottom: 26 });
    expect(getHeatmapColorScaleBarPosition(horizontal, { side: 2, end: 3 })).toEqual({ left: 22, bottom: 24 });
  });

  it('puts the bar 8 px from the left edge of the column, in the middle of the plot height', () => {
    expect(getHeatmapColorScaleBarPosition(vertical, { side: 0, end: 0 })).toEqual({
      right: 200 - 8 - COLOR_SCALE_THICKNESS,
      top: 'middle',
    });
    expect(getHeatmapColorScaleBarPosition(vertical, { side: 2, end: 3 })).toEqual({ right: 181, top: 'middle' });
  });
});

describe('getHeatmapColorScaleLabels', () => {
  const style = { fill: theme.colors.text.disabled, fontSize: 11, fontFamily: theme.typography.fontFamily };

  it('puts the labels below the bar: the first at the start, the last at the end, the others centered', () => {
    const group = getHeatmapColorScaleLabels(layoutOf({ placement: 'bottom' }) as HeatmapColorScaleLayout, theme);
    expect(group).toMatchObject({
      type: 'group',
      left: 25,
      bottom: 26,
      silent: true,
    });
    expect(texts(group).map(({ x, style: textStyle }) => [x, textStyle])).toEqual([
      [0, expect.objectContaining({ ...style, text: '1', align: 'left', verticalAlign: 'middle' })],
      [75, expect.objectContaining({ text: '6', align: 'center' })],
      [150, expect.objectContaining({ text: '11', align: 'center' })],
      [225, expect.objectContaining({ text: '16', align: 'center' })],
      [300, expect.objectContaining({ text: '21', align: 'right' })],
    ]);
  });

  it('puts the labels right of the bar, the end labels inside its ends, with no line height', () => {
    const group = getHeatmapColorScaleLabels(layoutOf({}) as HeatmapColorScaleLayout, theme);
    expect(group).toMatchObject({ right: 49 - 8 - 9 - 8, top: 'middle', height: 280 });
    const drawn = texts(group);
    const first = drawn[0];
    const last = drawn[drawn.length - 1];
    expect([first.x, first.y, first.style]).toEqual([
      0,
      280 - 5.5,
      expect.objectContaining({ ...style, text: '1', align: 'left', verticalAlign: 'middle' }),
    ]);
    expect([last.y, last.style]).toEqual([5.5, expect.objectContaining({ text: '21', verticalAlign: 'middle' })]);
    expect(drawn.map(({ style: textStyle }) => textStyle && 'lineHeight' in textStyle)).not.toContain(true);
  });
});
