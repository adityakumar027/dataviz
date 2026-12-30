import { createTheme, type DisplayProcessor } from '@grafana/data';
import { interpolateOranges, interpolateSpectral } from 'd3-scale-chromatic';
import { COLOR_SCHEMES, CORE_HEATMAP_SCHEMES, getCoreHeatmapColors } from './constants';
import {
  getHeatmapColorAt,
  getHeatmapColorGroup,
  getHeatmapColorScale,
  getHeatmapColorScaleLegend,
  getHeatmapVisualMap,
  type HeatmapVisualMapParams,
} from './heatmapVisualMap';
import { type HeatmapColorScheme } from './types';

const dark = createTheme({ colors: { mode: 'dark' } });
const light = createTheme({ colors: { mode: 'light' } });
const formatDisplayValue: DisplayProcessor = (value) => ({ text: String(value), numeric: Number(value) });

const visualMap = (params: Partial<HeatmapVisualMapParams>) =>
  getHeatmapVisualMap({
    valueMin: 0,
    valueMax: 8,
    dimension: 2,
    theme: dark,
    seriesIndex: 0,
    formatDisplayValue,
    ...params,
  });

// The expected colors are the result of `quantizeScheme` of core Heatmap:
// https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/heatmap/palettes.ts
describe('getCoreHeatmapColors', () => {
  it('gives the default number of steps of core', () => {
    expect(getCoreHeatmapColors('Oranges', true)).toHaveLength(64);
  });

  it.each(Object.keys(CORE_HEATMAP_SCHEMES) as Array<keyof typeof CORE_HEATMAP_SCHEMES>)(
    'gives the colors of the d3 scheme %s',
    (scheme) => {
      const colors = getCoreHeatmapColors(scheme, true, 4);
      expect(colors).toHaveLength(4);
      expect(colors.every((color) => /^(#|rgb)/.test(color))).toBe(true);
    }
  );

  it('reverses a scheme in the theme in which core reverses it', () => {
    // `Oranges` is `dark`: the dark theme has the dark color for the low value.
    expect(getCoreHeatmapColors('Oranges', true, 2)).toEqual([interpolateOranges(1), interpolateOranges(0)]);
    expect(getCoreHeatmapColors('Oranges', false, 2)).toEqual([interpolateOranges(0), interpolateOranges(1)]);
    // `Spectral` is `always`.
    expect(getCoreHeatmapColors('Spectral', false, 3)).toEqual([1, 0.5, 0].map(interpolateSpectral));
  });

  it('reverses the colors again for `reverse`', () => {
    expect(getCoreHeatmapColors('Oranges', true, 5, true)).toEqual(getCoreHeatmapColors('Oranges', true, 5).reverse());
  });

  it('keeps the number of steps in the range of the core editor', () => {
    expect(getCoreHeatmapColors('Oranges', true, 1)).toHaveLength(2);
    expect(getCoreHeatmapColors('Oranges', true, 500)).toHaveLength(128);
  });
});

describe('getHeatmapVisualMap', () => {
  it('gives one piece of the same width for each step of a core scheme, lowest value first', () => {
    const [cells] = visualMap({ scheme: 'Oranges', color: { steps: 4 } });
    const colors = getCoreHeatmapColors('Oranges', true, 4);
    expect(cells).toMatchObject({ type: 'piecewise', show: false, dimension: 2, seriesIndex: 0 });
    // `toEqual`: the end pieces must have no outer limit, or a value at the end of the range gets no color.
    expect('pieces' in cells && cells.pieces).toEqual([
      { lt: 2, color: colors[0] },
      { gte: 2, lt: 4, color: colors[1] },
      { gte: 4, lt: 6, color: colors[2] },
      { gte: 6, color: colors[3] },
    ]);
  });

  const schemes = [...Object.keys(CORE_HEATMAP_SCHEMES), ...Object.keys(COLOR_SCHEMES)] as HeatmapColorScheme[];
  it.each(schemes)('shows a scale with handles for the scheme %s, after the colors of the cells', (scheme) => {
    expect(visualMap({ scheme }).at(-1)).toMatchObject({ type: 'continuous', show: true, calculable: true });
  });

  it('shows the same scale for a core scheme and for a gradient', () => {
    const geometry = (params: Partial<HeatmapVisualMapParams>) => {
      const { inRange, controller, target, formatter, ...scale } = visualMap(params).at(-1)!;
      return scale;
    };
    const params = [{}, { placement: 'bottom' }, { placement: 'none' }, { color: { min: 2, max: 5 } }] as const;
    params.forEach((param) =>
      expect(geometry({ scheme: 'Oranges', ...param })).toEqual(geometry({ scheme: 'blues', ...param }))
    );
  });

  it.each([2, 3, 10, 64, 100, 128])('gives each of %d steps one color and the same length on the bar', (steps) => {
    const stops: string[] = visualMap({ scheme: 'Turbo', color: { steps } }).at(-1)?.controller?.inRange?.color;
    const colors = getCoreHeatmapColors('Turbo', true, steps);
    const intervals = stops.length - 1;
    expect(intervals % steps).toBe(0);
    expect(stops).toEqual(stops.map((_, i) => colors[Math.min(steps - 1, Math.floor((i * steps) / intervals))]));
  });

  it('uses the fixed color range and the theme', () => {
    const map = visualMap({ scheme: 'Oranges', theme: light, color: { steps: 2, min: 10, max: 20, reverse: true } });
    expect(map).toMatchObject([
      {
        pieces: [
          { lt: 15, color: interpolateOranges(1) },
          { gte: 15, color: interpolateOranges(0) },
        ],
      },
      { min: 10, max: 20 },
    ]);
  });

  it('keeps a gradient continuous, and reverses it for `reverse`', () => {
    expect(visualMap({ scheme: 'blues', color: { steps: 4 } })).toMatchObject([
      { type: 'continuous', inRange: { color: COLOR_SCHEMES.blues } },
    ]);
    expect(visualMap({ scheme: 'blues', color: { reverse: true } })).toMatchObject([
      { inRange: { color: [...COLOR_SCHEMES.blues].reverse() } },
    ]);
  });

  it('keeps opacity mode continuous for a core scheme, with the handles', () => {
    expect(visualMap({ scheme: 'Oranges', color: { mode: 'opacity' } })).toMatchObject([
      { type: 'continuous', calculable: true },
    ]);
  });
});

describe('getHeatmapColorScaleLegend', () => {
  const plot = { plotWidth: 762, plotHeight: 322 };
  const scale = (params: Partial<HeatmapVisualMapParams>) =>
    getHeatmapColorScaleLegend({
      valueMin: 0,
      valueMax: 8,
      dimension: 2,
      theme: dark,
      seriesIndex: 0,
      formatDisplayValue,
      ...plot,
      ...params,
    });

  it.each(['Oranges', 'blues'] as const)(
    'places the bar so that its handles stay in the color scale space: %s',
    (scheme) => {
      const vertical = scale({ scheme }).visualMap.at(-1);
      const horizontal = scale({ scheme, placement: 'bottom' }).visualMap.at(-1);
      expect(vertical).toMatchObject({ right: 41 - 8 - 9 - 1.9, top: 'middle', itemWidth: 9, itemHeight: 280 });
      expect(horizontal).toMatchObject({ left: 25 - 2.3, bottom: 26 - 1.9, itemWidth: 9, itemHeight: 300 });
      expect([vertical?.padding, horizontal?.padding]).toEqual([0, 0]);
    }
  );

  it.each(['Oranges', 'blues'] as const)(
    'hides the value labels of the handles and of the hover marker, because the labels of the scale show the values: %s',
    (scheme) => {
      const bar = scale({ scheme }).visualMap.at(-1);
      const formatter = bar && 'formatter' in bar ? bar.formatter : undefined;
      expect(typeof formatter === 'function' && formatter(4, 4)).toBe('');
    }
  );

  it('gives the labels and the space of the color scale', () => {
    expect(scale({ scheme: 'Oranges' })).toMatchObject({ right: 41, bottom: 0, labels: { type: 'group' } });
    expect(scale({ scheme: 'Oranges', placement: 'bottom' })).toMatchObject({ right: 0, bottom: 45 });
    expect(scale({ scheme: 'Oranges', width: 120 })).toMatchObject({
      right: 120,
      visualMap: [{ show: false }, { right: 120 - 17 - 1.9 }],
    });
  });

  it('gives no labels, no space and no bar size when the color scale is hidden', () => {
    const hidden = scale({ scheme: 'Oranges', placement: 'none' });
    expect(hidden).toMatchObject({ right: 0, bottom: 0, visualMap: [{ show: false }, { show: false }] });
    expect(hidden.labels).toBeUndefined();
    expect(hidden.visualMap.at(-1)).not.toHaveProperty('itemHeight');
  });

  const labelTexts = ({ labels }: ReturnType<typeof scale>) => {
    const children = (labels && 'children' in labels && labels.children) || [];
    return children.map((child) => ('style' in child && child.style && 'text' in child.style ? child.style.text : ''));
  };

  it('labels the fixed color range', () => {
    const texts = labelTexts(scale({ scheme: 'Oranges', color: { min: 10, max: 20 } }));
    expect([texts[0], texts[texts.length - 1]]).toEqual(['10', '20']);
  });

  it('labels a range of one value with that value, as core, and gives its colors a wider range', () => {
    const one = scale({ scheme: 'blues', valueMin: 7, valueMax: 7 });
    expect(labelTexts(one)).toEqual(['7', '7']);
    expect(one.visualMap).toMatchObject([{ min: 7, max: 8 }]);
  });
});

describe('getHeatmapColorAt', () => {
  const continuous = [
    {
      type: 'continuous' as const,
      min: 0,
      max: 10,
      inRange: { color: ['#000000', '#ffffff', 'rgba(255, 0, 0, 0.5)'] },
    },
  ];

  it('interpolates between the two color stops around the value', () => {
    expect(getHeatmapColorAt(continuous, 0)).toBe('rgba(0, 0, 0, 1)');
    expect(getHeatmapColorAt(continuous, 2.5)).toBe('rgba(128, 128, 128, 1)');
    expect(getHeatmapColorAt(continuous, 7.5)).toBe('rgba(255, 128, 128, 0.75)');
  });

  it('keeps a value outside the range on the first or the last stop', () => {
    expect(getHeatmapColorAt(continuous, -5)).toBe('rgba(0, 0, 0, 1)');
    expect(getHeatmapColorAt(continuous, 50)).toBe('rgba(255, 0, 0, 0.5)');
  });

  it('gives the color of the piece of the value on the scale of a core scheme', () => {
    // Four pieces of the width 2 from 0 to 8. The end pieces have no outer limit.
    const map = visualMap({ scheme: 'Oranges', color: { steps: 4 } });
    const colors = getCoreHeatmapColors('Oranges', true, 4);
    expect([-1, 0, 3, 4, 100].map((value) => getHeatmapColorAt(map, value))).toEqual([
      colors[0],
      colors[0],
      colors[1],
      colors[2],
      colors[3],
    ]);
  });

  it('gives no color when the scale has no stops or the value is not a number', () => {
    expect(getHeatmapColorAt([{ type: 'continuous', min: 0, max: 10 }], 5)).toBeUndefined();
    expect(getHeatmapColorAt(continuous, NaN)).toBeUndefined();
  });
});

describe('getHeatmapColorScale', () => {
  const colorScale = (params: Partial<HeatmapVisualMapParams>) =>
    getHeatmapColorScale(visualMap(params)[0], { valueMin: 0, valueMax: 8, ...params });

  it.each(['right', 'bottom', 'none'] as const)(
    'gives one band for each step of a core scheme, lowest value first, with the placement %s',
    (placement) => {
      const [low, high] = getCoreHeatmapColors('Oranges', true, 2);
      expect(colorScale({ scheme: 'Oranges', color: { steps: 2 }, placement })).toEqual({
        gradient: `linear-gradient(90deg, ${low} 0% 50%, ${high} 50% 100%)`,
        min: 0,
        max: 8,
      });
    }
  );

  it('gives the color stops of a gradient, in the sequence of the cells', () => {
    const stops = COLOR_SCHEMES.blues;
    expect(colorScale({ scheme: 'blues' }).gradient).toBe(`linear-gradient(90deg, ${stops.join(', ')})`);
    expect(colorScale({ scheme: 'blues', color: { reverse: true } }).gradient).toBe(
      `linear-gradient(90deg, ${[...stops].reverse().join(', ')})`
    );
  });

  it('has the range of the color scale of the chart', () => {
    expect(colorScale({ color: { min: 2, max: 5 } })).toMatchObject({ min: 2, max: 5 });
    expect(colorScale({ valueMin: 3, valueMax: 3 })).toMatchObject({ min: 3, max: 4 });
  });
});

describe('getHeatmapColorGroup', () => {
  it.each([2, 3, 4, 64, 128])(
    'gives one color and near values to each group of a core scheme with %d steps',
    (steps) => {
      const map = visualMap({ scheme: 'Turbo', color: { steps } });
      const groups = new Map<number, number[]>();
      for (let value = 0; value <= 8; value += 1 / 512) {
        const group = getHeatmapColorGroup(map, value);
        groups.set(group, [...(groups.get(group) ?? []), value]);
      }
      expect(groups.size).toBeLessThanOrEqual(256 + steps);
      groups.forEach((values) => {
        expect(new Set(values.map((value) => getHeatmapColorAt(map, value))).size).toBe(1);
        expect(values[values.length - 1] - values[0]).toBeLessThanOrEqual(8 / 256);
      });
    }
  );

  it('gives a core scheme one group to each side out of the range, and one group to the cells with no value', () => {
    const map = visualMap({ scheme: 'Oranges', color: { steps: 4 } });
    const groupOf = (value: number | null) => getHeatmapColorGroup(map, value);
    expect(groupOf(-1)).toBe(groupOf(-100));
    expect(groupOf(9)).toBe(groupOf(100));
    expect(groupOf(null)).toBe(groupOf(NaN));
    const inRange = [0, 2, 4, 6, 8].map(groupOf);
    expect(new Set([groupOf(-1), groupOf(9), groupOf(null), ...inRange]).size).toBe(8);
  });

  it('gives 256 groups to the range of a continuous scale, and one group to each side out of the range', () => {
    const map = [{ type: 'continuous' as const, min: 0, max: 256 }];
    expect([0, 0.9, 1, 255.5, 256].map((value) => getHeatmapColorGroup(map, value))).toEqual([0, 0, 1, 255, 255]);
    const [below, above] = [getHeatmapColorGroup(map, -1), getHeatmapColorGroup(map, 257)];
    expect(below).not.toBe(above);
    expect([below, above].every((group) => group < 0 || group > 255)).toBe(true);
  });

  it('gives one group to the cells with no value', () => {
    const map = [{ type: 'continuous' as const, min: 0, max: 10 }];
    expect(getHeatmapColorGroup(map, null)).toBe(getHeatmapColorGroup(map, NaN));
    expect(getHeatmapColorGroup(map, null)).not.toBe(getHeatmapColorGroup(map, 0));
  });
});
