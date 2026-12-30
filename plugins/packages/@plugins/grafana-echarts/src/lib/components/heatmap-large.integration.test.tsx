import { type DataFrame, DataFrameType, FieldType, toDataFrame } from '@grafana/data';
import { HEATMAP_LARGE_THRESHOLD } from 'lib/echarts/options/constants';
import { SortOrder, TooltipDisplayMode } from '@grafana/schema';
import { act, screen } from '@testing-library/react';
import { readCanvasLayer, SERIES_LAYER_SELECTOR } from 'test/canvas';
import { type CellRect, cellRects, colorScaleHandles, heatmapCanvasOptions, renderHeatmap } from 'test/heatmapCanvas';
import { defaultTimeRange } from 'test/panel';
import { dispatch, renderTooltipPanel, tooltipText } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';

// The large mode of the binned heatmap (`getLargeBinnedHeatmapSeries`): from `HEATMAP_LARGE_THRESHOLD` cells,
// the cells of one color are one path. The frame has exactly that count of cells, over the full time range.
const [COLUMNS, ROWS] = [60, 50];
const START = defaultTimeRange.from.valueOf();
const STEP = (defaultTimeRange.to.valueOf() - START) / COLUMNS;
/** Seven values, so the color scale has seven colors and many cells have the color of an adjacent cell. */
const countOf = (column: number, row: number) => ((column * 3 + row * 5) % 7) + 1;

/** The cells of each frame. `skip` removes one cell, which puts the frame below the threshold. */
const gridCells = (skip?: number) =>
  Array.from({ length: COLUMNS * ROWS }, (_, index) => ({
    column: Math.floor(index / ROWS),
    row: index % ROWS,
  })).filter((_, index) => index !== skip);

/** Dense heatmap-cells: the lower bound of each cell on each axis. */
const cellsFrame = (skip?: number): DataFrame => {
  const cells = gridCells(skip);
  return toDataFrame({
    meta: { type: DataFrameType.HeatmapCells },
    fields: [
      { name: 'xMin', type: FieldType.time, values: cells.map(({ column }) => START + column * STEP) },
      { name: 'yMin', type: FieldType.number, values: cells.map(({ row }) => row) },
      { name: 'Count', type: FieldType.number, values: cells.map(({ column, row }) => countOf(column, row)) },
    ],
  });
};

/** Sparse heatmap-cells: the two Y bounds of each cell. The buckets grow by a constant ratio, on a log scale. */
const sparseFrame = (skip?: number): DataFrame => {
  const cells = gridCells(skip);
  return toDataFrame({
    meta: { type: DataFrameType.HeatmapCells },
    fields: [
      { name: 'xMax', type: FieldType.time, values: cells.map(({ column }) => START + (column + 1) * STEP) },
      { name: 'yMin', type: FieldType.number, values: cells.map(({ row }) => 1.1 ** row) },
      { name: 'yMax', type: FieldType.number, values: cells.map(({ row }) => 1.1 ** (row + 1)) },
      { name: 'Count', type: FieldType.number, values: cells.map(({ column, row }) => countOf(column, row)) },
    ],
  });
};

describe('binned heatmap in large mode', () => {
  it('has a frame at the threshold', () => {
    expect(COLUMNS * ROWS).toBe(HEATMAP_LARGE_THRESHOLD);
  });

  // The cell gap changes the size of each rect. The Y limits clip the cells at the grid. The sparse frame has
  // its own bounds for each cell, which the pixel cache of the large mode reads.
  it.each<[string, (skip?: number) => DataFrame, Partial<PanelOptions>]>([
    ['dense cells', cellsFrame, {}],
    ['a cell gap', cellsFrame, { cellGap: 2 }],
    ['Y limits', cellsFrame, { yAxis: { min: 10, max: 40 } }],
    ['sparse cells', sparseFrame, {}],
  ])('draws each cell as the per-cell mode does, with one fill for each color: %s', async (_, frame, options) => {
    const large = (await renderHeatmap([frame()], options)).seriesEvents;
    // The frame with no cell 1234 (column 24, row 34) is below the threshold.
    const perCell = (await renderHeatmap([frame(1234)], options)).seriesEvents;
    // Columns are more than 1 px apart, and the two modes give one position to 0.001 px. A cell that the Y
    // limit clips has the position of the cell below it, so the height puts the two in one order.
    const byPosition = (a: CellRect, b: CellRect) => {
      if (Math.abs(a.x - b.x) > 0.01) {
        return a.x - b.x;
      }
      return Math.abs(a.y - b.y) > 0.01 ? a.y - b.y : a.height - b.height;
    };
    const largeCells = cellRects(large).sort(byPosition);
    const perCellCells = cellRects(perCell).sort(byPosition);

    expect(perCellCells.length).toBeGreaterThan(1000);
    expect(largeCells).toHaveLength(perCellCells.length + 1);
    // The large frame has one more cell. Each other cell has the rect and the color of the per-cell mode.
    let extra = 0;
    perCellCells.forEach((cell, index) => {
      const candidate = largeCells[index];
      if (extra === 0 && (Math.abs(candidate.x - cell.x) > 0.01 || Math.abs(candidate.y - cell.y) > 0.01)) {
        extra = 1;
      }
      const largeCell = largeCells[index + extra];
      expect(largeCell.fillStyle).toBe(cell.fillStyle);
      expect(largeCell.x).toBeCloseTo(cell.x, 3);
      expect(largeCell.y).toBeCloseTo(cell.y, 3);
      expect(largeCell.width).toBeCloseTo(cell.width, 3);
      expect(largeCell.height).toBeCloseTo(cell.height, 3);
    });

    const fills = (events: typeof large) => events.filter((event) => event.type === 'fill').length;
    expect(fills(perCell)).toBe(perCellCells.length);
    expect(fills(large)).toBe(7);
  });

  it('draws no more than 256 colors when each cell has a different value', async () => {
    const frame = cellsFrame();
    frame.fields[2].values = frame.fields[2].values.map((_, index) => index);
    const events = (await renderHeatmap([frame])).seriesEvents;

    expect(cellRects(events)).toHaveLength(HEATMAP_LARGE_THRESHOLD);
    const fills = events.filter((event) => event.type === 'fill').length;
    expect(fills).toBeGreaterThan(200);
    expect(fills).toBeLessThanOrEqual(256);
  });

  it('does not paint the cells again on a hover', async () => {
    const chart = await renderTooltipPanel({ frames: [cellsFrame()], seriesType: 'heatmap', family: 'heatmap' });
    // The cells and the axes are on the canvas layer -1. The axis pointer and the color scale, which change on
    // a hover, are on the default layer.
    const cellRectsDrawn = () =>
      readCanvasLayer(chart.getDom(), 'canvas[data-zr-dom-id^="zr_-1"]').filter((event) => event.type === 'rect')
        .length;
    const drawn = cellRectsDrawn();
    expect(drawn).toBeGreaterThanOrEqual(HEATMAP_LARGE_THRESHOLD);

    for (const center of [
      [START + 10.5 * STEP, 7.5],
      [START + 30.5 * STEP, 20.5],
    ]) {
      const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, center);
      await dispatch(chart, 'mousemove', x, y);
      expect(tooltipText()).not.toBe('');
    }
    expect(cellRectsDrawn()).toBe(drawn);
  });

  it('shows the tooltip of the cell below the pointer', async () => {
    const chart = await renderTooltipPanel({ frames: [cellsFrame()], seriesType: 'heatmap', family: 'heatmap' });
    // The first two cells have one value, so they are in one path: the pointer moves in one element. They
    // have different rows, so the tooltip of the first cell is not correct for the second cell.
    const cells = [
      [10, 7],
      [11, 5],
      [40, 33],
    ];
    expect(countOf(10, 7)).toBe(countOf(11, 5));
    for (const [column, row] of cells) {
      const center = [START + (column + 0.5) * STEP, row + 0.5];
      const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, center);
      await dispatch(chart, 'mousemove', x, y);
      expect(tooltipText()).toContain(`Count${countOf(column, row)}Bucket${row}-${row + 1}`);
    }
  });

  it('shows the histogram of the column of the cell below the pointer', async () => {
    const chart = await renderTooltipPanel({
      frames: [cellsFrame()],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: { tooltip: { mode: TooltipDisplayMode.Single, sort: SortOrder.None, yHistogram: true } },
    });
    for (const [column, row] of [
      [10, 7],
      [11, 5],
    ]) {
      const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [START + (column + 0.5) * STEP, row + 0.5]);
      await dispatch(chart, 'mousemove', x, y);
      const [bars, active] = Array.from(screen.getByTestId('tooltip-histogram').querySelectorAll('path'), (path) =>
        Array.from(path.getAttribute('d')!.matchAll(/v-(\d+)/g), ([, height]) => Number(height))
      );
      const heights = Array.from({ length: ROWS }, (_, i) => Math.round((64 * countOf(column, i)) / 7));
      expect(active).toEqual([heights[row]]);
      expect(bars).toEqual(heights.filter((_, i) => i !== row));
    }
  });

  // The handles of a continuous color scale select a value range, and ECharts hides each series item that has
  // a value out of the range. One item of the large mode is a group of cells that can have different values.
  it.each<[string, Partial<PanelOptions>]>([
    ['a gradient', {}],
    ['a core scheme', { heatmapColorScheme: 'Turbo', color: { steps: 4 } }],
  ])('hides only the cells out of the range when a handle divides a color group: %s', async (_, options) => {
    // Values 0 to 1,000: more than 256 values, so a group is one of 256 color levels. The values 98 to 101
    // have one level, and the cell with 98 is the first cell of the group.
    const frame = cellsFrame();
    const values = frame.fields[2].values.map((_, index) => index % 1001);
    frame.fields[2].values = values;
    const chart = await renderTooltipPanel({
      frames: [frame],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: heatmapCanvasOptions(options),
    });
    /** The fill of the cell that the last paint drew at the cell with this index in the frame. */
    const fillOf = (index: number) => {
      const center = [START + (Math.floor(index / ROWS) + 0.5) * STEP, (index % ROWS) + 0.5];
      const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, center);
      return drawn().find((cell) => x > cell.x && x < cell.x + cell.width && y > cell.y && y < cell.y + cell.height)
        ?.fillStyle;
    };
    const drawn = () => cellRects(readCanvasLayer(chart.getDom(), SERIES_LAYER_SELECTOR));
    const [fill100, fill101] = [fillOf(100), fillOf(101)];
    expect(fill100).toBeDefined();
    expect(fill101).toBe(fill100);

    // The lower handle of the color scale goes to 101.
    // https://echarts.apache.org/en/api.html#action.visualMap.selectDataRange
    const visualMapIndex = (chart.getOption().visualMap as unknown[]).length - 1;
    const action = { type: 'selectDataRange', visualMapIndex, selected: [101, 1000] };
    act(() => chart.dispatchAction(action, { flush: true }));

    expect(fillOf(101)).toBe(fill101);
    expect(fillOf(100)).toBeUndefined();
    expect(drawn()).toHaveLength(values.filter((value) => value >= 101).length);

    // The per-cell mode shows the same cells: it gives a hidden cell a transparent fill. Its frame has no
    // cell 1234, which has the value 233.
    const perCellFrame = cellsFrame(1234);
    perCellFrame.fields[2].values = gridCells(1234).map(({ column, row }) => (column * ROWS + row) % 1001);
    const perCell = await renderTooltipPanel({
      frames: [perCellFrame],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: heatmapCanvasOptions(options),
    });
    act(() => perCell.dispatchAction(action, { flush: true }));
    const shown = cellRects(readCanvasLayer(perCell.getDom(), SERIES_LAYER_SELECTOR)).filter(
      (cell) => cell.fillStyle !== 'rgba(0, 0, 0, 0)'
    );
    expect(shown).toHaveLength(drawn().length - 1);
  });

  it('marks a value next to the value of the hovered cell on the color scale of a core scheme', async () => {
    const frame = cellsFrame();
    frame.fields[2].values = frame.fields[2].values.map((_, index) => index % 1001);
    const chart = await renderTooltipPanel({
      frames: [frame],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: heatmapCanvasOptions({ heatmapColorScheme: 'Turbo', color: { steps: 4 } }),
    });
    const markedValue = () => {
      const [low, high] = colorScaleHandles(chart).map(([, handleY]) => handleY);
      const shapes = chart.getZr().storage.getDisplayList(true);
      const marker = shapes.find((el) => el.silent && el.cursor === 'move' && !el.invisible);
      return marker && ((low - marker.transformCoordToGlobal(0, 0)[1]) / (low - high)) * 1000;
    };
    expect(markedValue()).toBeUndefined();
    for (const value of [240, 620, 990]) {
      const center = [START + (Math.floor(value / ROWS) + 0.5) * STEP, (value % ROWS) + 0.5];
      const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, center);
      await dispatch(chart, 'mousemove', x, y);
      expect(Math.abs(Number(markedValue()) - value)).toBeLessThanOrEqual(1000 / 256);
    }
  });
});
