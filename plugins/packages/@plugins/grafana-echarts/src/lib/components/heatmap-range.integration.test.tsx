import { type DataFrame, DataFrameType, FieldType, LoadingState, toDataFrame } from '@grafana/data';
import { render } from '@testing-library/react';
import { HEATMAP_LARGE_THRESHOLD } from 'lib/echarts/options/constants';
import { getChart, readCanvasLayer, SERIES_LAYER_SELECTOR } from 'test/canvas';
import { cellRects, dragHandle, heatmapCanvasOptions } from 'test/heatmapCanvas';
import { defaultTimeRange, getComponent, waitForFinished } from 'test/panel';
import { type PanelOptions } from 'types';

// Each update of the panel makes a new color scale in ECharts (`useChartOption`). These tests drag a handle, update
// the panel, and count the cells that have a color.

const START = defaultTimeRange.from.valueOf();
const MINUTE = 60_000;
const CLEAR = 'rgba(0, 0, 0, 0)';

/** The cells have the values 1 to 12, times `factor`. */
const valuesOf = (count: number, factor: number, first = 0) =>
  Array.from({ length: count }, (_, index) => (((first + index) % 12) + 1) * factor);

const numberFields = (count: number, length: number, factor: number) =>
  Array.from({ length: count }, (_, field) => ({
    name: `field ${field}`,
    type: FieldType.number,
    labels: { le: String(field + 1) },
    values: valuesOf(length, factor, field * length),
  }));

const ROWS = 50;
const largeCells = Array.from({ length: HEATMAP_LARGE_THRESHOLD }, (_, index) => index);

const layouts = {
  binned: {
    cells: 12,
    frame: (factor: number) =>
      toDataFrame({
        meta: { type: DataFrameType.HeatmapRows },
        fields: [
          { name: 'time', type: FieldType.time, values: [START, START + 60 * MINUTE, START + 120 * MINUTE] },
          ...numberFields(4, 3, factor),
        ],
      }),
  },
  large: {
    cells: largeCells.length,
    frame: (factor: number) =>
      toDataFrame({
        meta: { type: DataFrameType.HeatmapCells },
        fields: [
          {
            name: 'xMin',
            type: FieldType.time,
            values: largeCells.map((index) => START + Math.floor(index / ROWS) * MINUTE),
          },
          { name: 'yMin', type: FieldType.number, values: largeCells.map((index) => index % ROWS) },
          { name: 'count', type: FieldType.number, values: valuesOf(largeCells.length, factor) },
        ],
      }),
  },
  matrix: {
    cells: 12,
    frame: (factor: number) =>
      toDataFrame({
        fields: [{ name: 'row', type: FieldType.string, values: ['a', 'b', 'c', 'd'] }, ...numberFields(3, 4, factor)],
      }),
  },
} satisfies Record<string, { cells: number; frame: (factor: number) => DataFrame }>;

const renderPanel = async (layout: keyof typeof layouts = 'binned', options: Partial<PanelOptions> = {}) => {
  const { cells, frame } = layouts[layout];
  const heatmapLayout = layout === 'matrix' ? 'matrix' : 'binned';
  const panel = (factor: number, newOptions?: Partial<PanelOptions>, state = LoadingState.Done) =>
    getComponent(
      [frame(factor)],
      'heatmap',
      heatmapCanvasOptions({ heatmapLayout, ...options, ...newOptions }),
      { state },
      undefined,
      'heatmap'
    );
  const { container, rerender } = render(panel(1));
  const chart = () => getChart(container).chart!;
  await waitForFinished(chart());
  return {
    chart,
    container,
    /** The share of the cells that have a color. A hidden cell is transparent, and the large mode does not draw it. */
    colored: () =>
      cellRects(readCanvasLayer(container, SERIES_LAYER_SELECTOR)).filter(({ fillStyle }) => fillStyle !== CLEAR)
        .length / cells,
    /** New data, with the values 1 to 12 times `factor`. */
    update: async (factor: number, newOptions?: Partial<PanelOptions>) => {
      rerender(panel(factor, newOptions));
      await waitForFinished(chart());
    },
    stream: () => rerender(panel(1, undefined, LoadingState.Streaming)),
  };
};

describe('heatmap color scale range', () => {
  const coreScheme: Partial<PanelOptions> = { heatmapColorScheme: 'Turbo', color: { steps: 4 } };

  it.each<[string, keyof typeof layouts, Partial<PanelOptions>]>([
    ['binned, a gradient', 'binned', {}],
    ['binned, a core scheme', 'binned', coreScheme],
    ['binned, opacity mode', 'binned', { color: { mode: 'opacity' } }],
    ['large mode, a gradient', 'large', {}],
    ['large mode, a core scheme', 'large', coreScheme],
    ['matrix, a gradient', 'matrix', {}],
    ['matrix, a core scheme', 'matrix', coreScheme],
  ])('keeps the low limit with new data, and the high end goes with the new scale: %s', async (_, layout, options) => {
    const { chart, colored, update } = await renderPanel(layout, options);
    expect(colored()).toBe(1);
    // To the middle of the scale: 6.5.
    await dragHandle(chart(), 'low', 0.5);
    expect(colored()).toBe(6 / 12);

    await update(1);
    expect(colored()).toBe(6 / 12);
    // 2, 4 and 6 are out of the range.
    await update(2);
    expect(colored()).toBe(9 / 12);
  });

  it('keeps the high limit with new data, and the low end goes with the new scale', async () => {
    const { chart, colored, update } = await renderPanel();
    await dragHandle(chart(), 'high', 0.5);
    expect(colored()).toBe(6 / 12);

    // 2, 4 and 6 are in the range.
    await update(2);
    expect(colored()).toBe(3 / 12);
    // 0.5 to 6 are in the range.
    await update(0.5);
    expect(colored()).toBe(1);
  });

  it('shows all cells when no value is in the range, until new data has values in the range', async () => {
    const { chart, colored, update } = await renderPanel();
    await dragHandle(chart(), 'low', 0.5);

    await update(0.5);
    expect(colored()).toBe(1);
    await update(1);
    expect(colored()).toBe(6 / 12);
  });

  it('shows all cells after the handle goes back to the end of a new scale', async () => {
    const { chart, colored, update } = await renderPanel();
    await dragHandle(chart(), 'low', 0.5);
    await update(2);
    await dragHandle(chart(), 'low', -1);

    await update(1);
    expect(colored()).toBe(1);
  });

  it('keeps the range in a new chart after a streaming state', async () => {
    const { chart, colored, container, stream, update } = await renderPanel();
    await dragHandle(chart(), 'low', 0.5);
    stream();
    expect(container.querySelector('canvas')).toBeNull();

    await update(1);
    expect(colored()).toBe(6 / 12);
  });

  it('gives no high limit when new data comes during a drag of the low handle', async () => {
    const { chart, colored, update } = await renderPanel();
    await dragHandle(chart(), 'low', 0.5, () => update(2));

    await update(2);
    expect(colored()).toBe(9 / 12);
  });

  it('shows all cells while the color scale is hidden', async () => {
    const { chart, colored, update } = await renderPanel();
    await dragHandle(chart(), 'low', 0.5);

    await update(1, { heatmapColorScale: { placement: 'none' } });
    expect(colored()).toBe(1);
    await update(1, { heatmapColorScale: { placement: 'bottom' } });
    expect(colored()).toBe(6 / 12);
  });

  it.each([{ min: 2 }, { max: 10 }])('shows all cells after a new start or end value: %o', async (color) => {
    const { chart, colored, update } = await renderPanel();
    await dragHandle(chart(), 'low', 0.5);

    await update(1, { color });
    expect(colored()).toBe(1);
  });
});
