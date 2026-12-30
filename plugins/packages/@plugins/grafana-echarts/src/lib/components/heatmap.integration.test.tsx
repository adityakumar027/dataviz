import {
  axisLabelYs,
  cellHeights,
  cellRects,
  colorScaleHandles,
  denseCellsFrame,
  dragLowHandle,
  geRowsFrame,
  heatmapCanvasOptions,
  largestCell,
  leRowsFrame,
  manyLeRowsFrame,
  matrixFrame,
  namedRowsFrame,
  oneFieldFrames,
  renderHeatmap,
  sparseCellsFrame,
  wideSparseCellsFrame,
} from 'test/heatmapCanvas';
import { type DataFrame, DataFrameType, FieldType, toDataFrame } from '@grafana/data';
import { AxisPlacement, HeatmapCellLayout, SortOrder, TooltipDisplayMode } from '@grafana/schema';
import { fireEvent, render, screen } from '@testing-library/react';
import { TooltipActionContext } from 'lib/components/tooltip/tooltipActionContext';
import React from 'react';
import { getCoreHeatmapColors } from 'lib/echarts/options/constants';
import { getChart, readCanvasLayer, SERIES_LAYER_SELECTOR } from 'test/canvas';
import { getComponent, waitForFinished, width } from 'test/panel';
import { clickAt, dispatch, renderTooltipPanel, tooltipEl, tooltipText } from 'test/tooltipPointer';
import { askInChat } from '../../renderer/pointMessage';
import { type PanelOptions } from 'types';

// Heatmap core-parity claims, stated as counts and as differences between two
// renders. No baselines here: the drawn geometry is pinned next door in
// `heatmap.canvas.test.tsx`. See `test/heatmapCanvas.tsx` for the fixtures.

// `setOption` and the action that arms the time brush each updated and painted the chart (`useChartOption`).
// The fix relies on ECharts: the action runs the update that a lazy `setOption` left pending.
describe('heatmap paint count', () => {
  it('draws each cell one time for one option', async () => {
    const chart = await renderTooltipPanel({
      frames: [leRowsFrame],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: heatmapCanvasOptions(),
    });
    // A second paint comes in the next animation frame.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const events = readCanvasLayer(chart.getDom(), SERIES_LAYER_SELECTOR);
    const rects = events.filter((event) => event.type === 'rect');

    expect(rects.length).toBeGreaterThan(0);
    // `cellRects` reads the last paint only.
    expect(rects).toHaveLength(cellRects(events).length);
  });
});

describe('heatmap Y bucket scale for le rows', () => {
  it('draws every le bucket at the same height by default (core "Auto")', async () => {
    const { seriesEvents } = await renderHeatmap([leRowsFrame]);
    expect(cellHeights(cellRects(seriesEvents))).toHaveLength(1);
  });

  it('draws exponential le buckets at different heights on a linear scale', async () => {
    const { seriesEvents } = await renderHeatmap([leRowsFrame], { rowsFrame: { yBucketScale: { type: 'linear' } } });
    expect(cellHeights(cellRects(seriesEvents)).length).toBeGreaterThan(1);
  });

  it('draws buckets that grow by a constant ratio at one height on a log scale', async () => {
    // Bounds 1, 4, 16 and +Inf grow by 4 each: one height on a log axis.
    const { seriesEvents } = await renderHeatmap([leRowsFrame], {
      rowsFrame: { yBucketScale: { type: 'log', log: 2 } },
    });
    expect(cellHeights(cellRects(seriesEvents))).toHaveLength(1);
  });

  // ECharts reports an option that needs a feature that is not registered, such as axis `breaks` (#180).
  it('logs no ECharts AxisBreak error for the bucket axis', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderHeatmap([leRowsFrame]);
    const messages = consoleError.mock.calls.map((args) => args.join(' '));
    consoleError.mockRestore();
    expect(messages.filter((message) => message.includes('AxisBreak'))).toEqual([]);
  });
});

describe('heatmap one-field frames', () => {
  it('draws one row for each frame and every cell', async () => {
    const { seriesEvents } = await renderHeatmap(oneFieldFrames);
    const rects = cellRects(seriesEvents);

    expect(rects).toHaveLength(9);
    expect(new Set(rects.map((rect) => Math.floor(rect.y))).size).toBe(3);
  });
});

describe('heatmap dense cells (calculate from data output)', () => {
  it('draws doubling buckets at growing heights on a linear axis', async () => {
    const { seriesEvents } = await renderHeatmap([denseCellsFrame()]);
    expect(cellHeights(cellRects(seriesEvents)).length).toBeGreaterThan(1);
  });

  it('draws doubling buckets at one height on a log2 axis', async () => {
    const { seriesEvents } = await renderHeatmap([denseCellsFrame(2)]);
    expect(cellHeights(cellRects(seriesEvents))).toHaveLength(1);
  });
});

describe('heatmap sparse cells (Prometheus native histogram)', () => {
  it('draws doubling buckets at one height by default (core log 2)', async () => {
    const { seriesEvents } = await renderHeatmap([sparseCellsFrame()]);
    const rects = cellRects(seriesEvents);
    expect(rects).toHaveLength(12);
    expect(cellHeights(rects)).toHaveLength(1);
  });

  it('draws doubling buckets at growing heights on a linear Y bucket scale', async () => {
    const { seriesEvents } = await renderHeatmap([sparseCellsFrame()], {
      rowsFrame: { yBucketScale: { type: 'linear' } },
    });
    expect(cellHeights(cellRects(seriesEvents)).length).toBeGreaterThan(1);
  });

  it('keeps the log scale with a zero bucket, and draws only the buckets above 0', async () => {
    const { seriesEvents } = await renderHeatmap([sparseCellsFrame(true)]);
    const rects = cellRects(seriesEvents);
    // Four of the six buckets in each of the three columns, as in core.
    expect(rects).toHaveLength(12);
    expect(cellHeights(rects)).toHaveLength(1);
  });
});

describe('heatmap cell display', () => {
  it('leaves out cells at or below filterValues.le', async () => {
    const all = cellRects((await renderHeatmap([leRowsFrame])).seriesEvents);
    const kept = cellRects((await renderHeatmap([leRowsFrame], { filterValues: { le: 1e-9 } })).seriesEvents);
    // The fixture has three empty cells.
    expect(all.length - kept.length).toBe(3);
  });

  it('keeps the Y range of every bucket when cells are hidden', async () => {
    const all = cellRects((await renderHeatmap([leRowsFrame])).seriesEvents);
    const kept = cellRects((await renderHeatmap([leRowsFrame], { filterValues: { le: 1e-9 } })).seriesEvents);
    const span = (rects: typeof all) => [
      Math.min(...rects.map((r) => r.y)),
      Math.max(...rects.map((r) => r.y + r.height)),
    ];
    expect(span(kept)).toEqual(span(all));
  });

  it('shrinks each cell by cellGap', async () => {
    const flush = largestCell(cellRects((await renderHeatmap([leRowsFrame], { cellGap: 0 })).seriesEvents));
    const gapped = largestCell(cellRects((await renderHeatmap([leRowsFrame], { cellGap: 3 })).seriesEvents));
    // No gap adds 0.5 px to close seams; a gap removes its size.
    expect(flush.width - gapped.width).toBeCloseTo(3.5);
    expect(flush.height - gapped.height).toBeCloseTo(3.5);
  });
});

describe('heatmap colors', () => {
  const alpha = (fill?: string) => Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(fill ?? '')?.[1] ?? 1);

  it('fades the fill from clear to solid in opacity mode', async () => {
    const rects = cellRects(
      (await renderHeatmap([leRowsFrame], { color: { mode: 'opacity', fill: 'blue', scale: 'linear' } })).seriesEvents
    );
    const alphas = rects.map((rect) => alpha(rect.fillStyle));
    expect(Math.min(...alphas)).toBeLessThan(0.05);
    expect(Math.max(...alphas)).toBeGreaterThan(0.95);
  });

  it('keeps low values more visible with the exponential scale', async () => {
    const opts = (scale: 'linear' | 'exponential') => ({ color: { mode: 'opacity' as const, fill: 'blue', scale } });
    const mean = (rects: ReturnType<typeof cellRects>) =>
      rects.reduce((sum, rect) => sum + alpha(rect.fillStyle), 0) / rects.length;
    const linear = cellRects((await renderHeatmap([leRowsFrame], opts('linear'))).seriesEvents);
    const exponential = cellRects((await renderHeatmap([leRowsFrame], opts('exponential'))).seriesEvents);
    expect(mean(exponential)).toBeGreaterThan(mean(linear));
  });

  it('maps colors against color.min and color.max instead of the data range', async () => {
    const fills = async (color?: { min?: number; max?: number }) =>
      cellRects((await renderHeatmap([leRowsFrame], { color: { mode: 'scheme', ...color } })).seriesEvents).map(
        (rect) => rect.fillStyle
      );
    // A max far above the data squeezes every cell into the low end of the scale.
    const wide = new Set(await fills({ min: 0, max: 1000 }));
    const data = new Set(await fills());
    expect(wide.size).toBeLessThan(data.size);
  });
});

describe('heatmap color scale handles', () => {
  const CLEAR = 'rgba(0, 0, 0, 0)';
  const layouts = { binned: leRowsFrame, matrix: matrixFrame };
  const cases: Array<[keyof typeof layouts, string, Partial<PanelOptions>]> = [
    ['binned', 'a gradient', {}],
    ['binned', 'a core scheme', { heatmapColorScheme: 'Oranges', color: { steps: 4 } }],
    [
      'binned',
      'a core scheme at the bottom',
      { heatmapColorScheme: 'Turbo', heatmapColorScale: { placement: 'bottom' } },
    ],
    ['binned', 'opacity mode', { heatmapColorScheme: 'Oranges', color: { mode: 'opacity' } }],
    ['matrix', 'a gradient', {}],
    ['matrix', 'a core scheme', { heatmapColorScheme: 'Oranges' }],
  ];

  it.each(cases)('a drag hides the cells out of the range in the %s layout: %s', async (heatmapLayout, _, options) => {
    const chart = await renderTooltipPanel({
      frames: [layouts[heatmapLayout]],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: heatmapCanvasOptions({ heatmapLayout, ...options }),
    });
    const [{ data }] = chart.getOption().series as Array<{ data: number[][] }>;
    const values = data.map((cell) => cell[cell.length - 1]);
    const fills = () =>
      cellRects(readCanvasLayer(chart.getDom(), SERIES_LAYER_SELECTOR))
        .map((cell) => cell.fillStyle)
        .filter((fill) => fill !== CLEAR);
    const before = fills();
    const middle = (Math.min(...values) + Math.max(...values)) / 2;
    expect(colorScaleHandles(chart)).toHaveLength(2);
    expect(before).toHaveLength(values.length);

    await dragLowHandle(chart, 0.5);
    expect(fills()).toEqual(before.filter((_fill, index) => values[index] >= middle));
    expect(fills().length).toBeLessThan(before.length);
  });

  it('draws the bar and the cells of a core scheme in the colors of its steps only', async () => {
    const chart = await renderTooltipPanel({
      frames: [leRowsFrame],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: heatmapCanvasOptions({ heatmapColorScheme: 'Turbo', color: { steps: 4 } }),
    });
    const opaque = (color: string) => color.replace(/\s/g, '').replace(/^rgb\((.*)\)$/, 'rgba($1,1)');
    const steps = getCoreHeatmapColors('Turbo', true, 4).map(opaque);
    const bar = chart
      .getZr()
      .storage.getDisplayList(true)
      .find((el) => el.draggable && el.type === 'polygon');
    const { colorStops } = bar?.style.fill as { colorStops: Array<{ offset: number; color: string }> };
    expect(colorStops.length).toBeGreaterThan(50);
    colorStops.forEach(({ offset, color }) => expect(opaque(color)).toBe(steps[Math.min(3, Math.floor(offset * 4))]));
    const cells = cellRects(readCanvasLayer(chart.getDom(), SERIES_LAYER_SELECTOR)).map((cell) => cell.fillStyle);
    expect(new Set(cells).size).toBe(4);
  });
});

describe('heatmap log Y axis ticks', () => {
  // The largest difference between two label gaps, in pixels. Equal steps on a log axis give 0 or 1.
  const gapSpread = (drawn: ReturnType<typeof axisLabelYs>) => {
    const gaps = drawn.slice(1).map((label, i) => label.y - drawn[i].y);
    return Math.max(...gaps) - Math.min(...gaps);
  };

  it('draws the labels of a sparse frame at an equal distance on the default log 2 scale', async () => {
    const { axisEvents } = await renderHeatmap([wideSparseCellsFrame()]);
    const drawn = axisLabelYs(axisEvents);
    // 17 magnitudes in a 300 px panel: a label for each third power of 2, from 2^0 down to 2^-15.
    expect(drawn).toHaveLength(6);
    expect(drawn[0].text).toBe('1');
    expect(gapSpread(drawn)).toBeLessThanOrEqual(1);
  });

  it('draws the labels of a sparse frame at an equal distance on a log 10 scale', async () => {
    const { axisEvents } = await renderHeatmap([wideSparseCellsFrame()], {
      rowsFrame: { yBucketScale: { type: 'log', log: 10 } },
    });
    const drawn = axisLabelYs(axisEvents);
    // 2^-15 to 4 goes out to 10^-5 and 10: a label for each of the 7 powers of 10.
    expect(drawn.map((label) => label.text)).toEqual([
      '10',
      '1',
      '0.100',
      '0.0100',
      '0.00100',
      '0.000100',
      '0.0000100',
    ]);
    expect(gapSpread(drawn)).toBeLessThanOrEqual(1);
  });
});

describe('heatmap Y labels with more buckets than the labels that fit', () => {
  // 60 buckets have 61 bounds. The plot is too short for 61 lines of 12 px text.
  const FONT_SIZE = 12;
  const labels = async (buckets: number, options?: Parameters<typeof renderHeatmap>[1]) =>
    axisLabelYs((await renderHeatmap([manyLeRowsFrame(buckets)], options)).axisEvents);
  const gaps = (drawn: Awaited<ReturnType<typeof labels>>) => drawn.slice(1).map((label, i) => label.y - drawn[i].y);

  it.each([
    ['Auto', 59, undefined],
    ['Auto', 60, undefined],
    ['Linear', 60, { rowsFrame: { yBucketScale: { type: 'linear' as const } } }],
  ])('does not draw labels that overlap on the %s scale with %i buckets', async (_name, buckets, options) => {
    const drawn = await labels(buckets, options);
    expect(drawn.length).toBeGreaterThan(2);
    expect(drawn.length).toBeLessThan(buckets);
    expect(Math.min(...gaps(drawn))).toBeGreaterThanOrEqual(FONT_SIZE);
    // The axis keeps its two bounds.
    expect(drawn[0].text).toBe('+Inf');
    expect(drawn[drawn.length - 1].text).toBe('0');
  });
});

describe('heatmap tick alignment', () => {
  const { auto, le, ge, unknown } = HeatmapCellLayout;
  const draw = async (frame: DataFrame, options: Partial<PanelOptions>) => {
    const { axisEvents, seriesEvents } = await renderHeatmap([frame], options);
    const cells = cellRects(seriesEvents);
    const top = Math.min(...cells.map((cell) => cell.y));
    const bottom = Math.max(...cells.map((cell) => cell.y + cell.height));
    const rowHeight = (bottom - top) / (frame.fields.length - 1);
    const rowOf = (y: number) => Math.round((2 * (bottom - y)) / rowHeight) / 2;
    return { cells, labels: axisLabelYs(axisEvents).map(({ text, y }) => `${text} at ${rowOf(y)}`) };
  };

  it.each([
    ['le', leRowsFrame, auto, ['+Inf at 4', '16 at 3', '4 at 2', '1 at 1', '0 at 0']],
    ['le', leRowsFrame, le, ['+Inf at 4', '16 at 3', '4 at 2', '1 at 1', '0 at 0']],
    ['le', leRowsFrame, unknown, ['+Inf at 3.5', '16 at 2.5', '4 at 1.5', '1 at 0.5']],
    ['le', leRowsFrame, ge, ['+Inf at 3', '16 at 2', '4 at 1', '1 at 0']],
    ['ge', geRowsFrame, auto, ['4 at 2', '1 at 1', '0 at 0']],
    ['ge', geRowsFrame, le, ['4 at 3', '1 at 2', '0 at 1']],
    ['named', namedRowsFrame, auto, ['20-30 at 2.5', '10-20 at 1.5', '0-10 at 0.5']],
    ['named', namedRowsFrame, le, ['20-30 at 3', '10-20 at 2', '0-10 at 1']],
    ['named', namedRowsFrame, ge, ['20-30 at 2', '10-20 at 1', '0-10 at 0']],
  ])('draws the labels of %s rows at the core positions (%#)', async (_name, frame, layout, labels) => {
    expect((await draw(frame, { rowsFrame: { layout } })).labels).toEqual(labels);
  });

  it('follows a reversed Y axis', async () => {
    const { labels } = await draw(leRowsFrame, { rowsFrame: { layout: ge }, yAxis: { reverse: true } });
    expect(labels).toEqual(['1 at 4', '4 at 3', '16 at 2', '+Inf at 1']);
  });

  it.each([le, unknown, ge])('draws each cell at the same place with the layout %s', async (layout) => {
    const { cells } = await draw(leRowsFrame, { rowsFrame: { layout } });
    expect(cells).toEqual((await draw(leRowsFrame, {})).cells);
  });

  it('has no effect on a linear Y bucket scale', async () => {
    const yBucketScale = { type: 'linear' as const };
    const { labels } = await draw(leRowsFrame, { rowsFrame: { layout: ge, yBucketScale } });
    expect(labels).toEqual((await draw(leRowsFrame, { rowsFrame: { yBucketScale } })).labels);
  });
});

describe('heatmap Y label width', () => {
  it('moves the cells right to fit a long unit label', async () => {
    const left = async (unit?: string) =>
      Math.min(
        ...cellRects((await renderHeatmap([leRowsFrame], { yAxis: { unit, decimals: 1 } })).seriesEvents).map(
          (r) => r.x
        )
      );
    // "16.0 kW" is wider than "16.0"; `grid.containLabel` must reserve that room.
    expect(await left('kwatt')).toBeGreaterThan(await left());
  });
});

describe('heatmap Y axis placement, width and label', () => {
  // The width of the color scale when each of its labels has one character.
  const COLOR_SCALE_WIDTH = 41;

  const drawAxis = async (yAxis: PanelOptions['yAxis']) => {
    const { seriesEvents, axisEvents } = await renderHeatmap([leRowsFrame], { yAxis });
    const cells = cellRects(seriesEvents);
    return {
      left: Math.min(...cells.map((cell) => cell.x)),
      right: Math.max(...cells.map((cell) => cell.x + cell.width)),
      axisEvents,
      labels: axisEvents
        .filter((event) => event.type === 'fillText')
        .map((event) => ({
          text: String(event.props?.text),
          x: event.transform?.[4] ?? 0,
          turned: (event.transform?.[1] ?? 0) !== 0,
        })),
    };
  };

  it('keeps the plot of the default axis with Left', async () => {
    expect((await drawAxis({ axisPlacement: AxisPlacement.Left })).left).toBe((await drawAxis({})).left);
  });

  it.each([80, 5])('starts the plot at an axis width of %i px, as core', async (axisWidth) => {
    expect((await drawAxis({ axisWidth })).left).toBe(axisWidth);
  });

  it('ends the plot at the axis width on the right, next to the color scale', async () => {
    const { right } = await drawAxis({ axisPlacement: AxisPlacement.Right, axisWidth: 80 });
    expect(right).toBe(width - COLOR_SCALE_WIDTH - 80);
  });

  it('draws the labels on the right of the cells, and starts the plot 8 px from the left, as core', async () => {
    const { left, right, labels } = await drawAxis({ axisPlacement: AxisPlacement.Right });
    expect(labels.map((label) => label.text).sort()).toEqual(['+Inf', '0', '1', '16', '4']);
    expect(Math.min(...labels.map((label) => label.x))).toBeGreaterThan(right);
    expect(left).toBe(8);
  });

  it('draws no labels, ticks or grid lines of the Y axis when hidden, and gives its space to the cells', async () => {
    const { left, axisEvents } = await drawAxis({ axisPlacement: AxisPlacement.Hidden, axisLabel: 'Requests' });
    expect(axisEvents.filter((event) => event.type === 'fillText' || event.type === 'stroke')).toEqual([]);
    expect(left).toBe(8);
  });

  it('cuts a label that is longer than the axis width', async () => {
    const { labels } = await drawAxis({ unit: 'kwatt', decimals: 1, axisWidth: 40 });
    const texts = labels.map((label) => label.text);
    expect(texts).not.toContain('16.0 kW');
    expect(texts.filter((text) => text.endsWith('...'))).toHaveLength(4);
    expect(texts).toContain('+Inf');
  });

  it('adds 20 px for the label to a fixed width, and draws the label turned 8 px out of the width, as core', async () => {
    const { left, labels } = await drawAxis({ axisWidth: 80, axisLabel: 'Requests' });
    expect(left).toBe(80 + 20);
    const names = labels.filter((label) => label.text === 'Requests');
    expect(names).toHaveLength(1);
    expect(names[0].turned).toBe(true);
    expect(names[0].x).toBeCloseTo(100 - 80 - 8);
  });

  it('adds 28 px for the label to an Auto width, as core', async () => {
    const auto = await drawAxis({});
    const labelled = await drawAxis({ axisLabel: 'Requests' });
    expect(labelled.left - auto.left).toBeCloseTo(28);
    expect(labelled.labels.filter((label) => label.text === 'Requests' && label.turned)).toHaveLength(1);
  });

  // The unit makes the bucket labels longer than the axis width, so each label is cut and fills the width.
  it.each([
    [AxisPlacement.Left, undefined, 'line'],
    [AxisPlacement.Left, 'Requests', 'bar'],
    [AxisPlacement.Right, undefined, 'scatter'],
    [AxisPlacement.Right, 'Requests', 'effectScatter'],
  ])('separates %s axes with label %s and %s overlay', async (side, axisLabel, seriesType) => {
    const overlay = toDataFrame({
      fields: [
        leRowsFrame.fields[0],
        {
          name: 'cpu',
          type: FieldType.number,
          values: [10, 55, 30],
          config: { unit: 'percent', custom: { seriesType, axisPlacement: side } },
        },
      ],
    });
    const chart = await renderTooltipPanel({
      frames: [leRowsFrame, overlay],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: heatmapCanvasOptions({
        yAxis: { axisPlacement: side, axisWidth: 100, axisLabel, unit: 'suffix: requests per second' },
      }),
    });
    const drawnTexts = (pattern: RegExp) => {
      const boxes = chart
        .getZr()
        .storage.getDisplayList(true)
        .filter((element) => 'text' in element.style && pattern.test(String(element.style.text)))
        .map((element) => {
          const box = element.getBoundingRect().clone();
          box.applyTransform(element.getComputedTransform());
          return box;
        });
      return {
        count: boxes.length,
        left: Math.min(...boxes.map((box) => box.x)),
        right: Math.max(...boxes.map((box) => box.x + box.width)),
      };
    };
    const bucketTexts = drawnTexts(/\.\.\.$|^Requests$/);
    const overlayTexts = drawnTexts(/%$/);
    expect(bucketTexts.count).toBe(axisLabel ? 5 : 4);
    expect(overlayTexts.count).toBeGreaterThan(1);

    const gap =
      side === AxisPlacement.Left ? bucketTexts.left - overlayTexts.right : overlayTexts.left - bucketTexts.right;
    // The ticks of the overlay axis, 5 px long, are in the gap.
    expect(gap).toBeGreaterThan(5);
    expect(overlayTexts.left).toBeGreaterThanOrEqual(0);
    expect(overlayTexts.right).toBeLessThanOrEqual(width - COLOR_SCALE_WIDTH);
  });
});

// The path from the panel options to the tooltip, with a real pointer. The second column of `leRowsFrame`
// has the values 4, 0, 9 and 2. The hovered cell is the bucket from 4 to 16.
describe('heatmap tooltip with the rows of core Heatmap', () => {
  const hoverCell = async (options: Partial<PanelOptions>, frame = leRowsFrame, row = 2) => {
    const chart = await renderTooltipPanel({ frames: [frame], seriesType: 'heatmap', family: 'heatmap', options });
    const times: number[] = frame.fields[0].values;
    const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [(times[1] + times[2]) / 2, row + 0.5]);
    await dispatch(chart, 'mousemove', x, y);
    return { chart, x, y };
  };

  it('shows the value name, the cell unit and decimals, and the bucket', async () => {
    await hoverCell({ rowsFrame: { value: 'Requests' }, cellValues: { unit: 'reqps', decimals: 1 } });
    expect(tooltipText()).toContain('Requests9.0 req/sBucket4-16');
  });

  it('shows one row for each bucket of the column in the All mode, and the rows of the cell when pinned', async () => {
    const { chart, x, y } = await hoverCell({
      tooltip: { mode: TooltipDisplayMode.Multi, sort: SortOrder.None },
    });
    // The bucket with the value 0 has no row.
    expect(tooltipText()).toContain('Bucket 0.0-14Bucket 4-169Bucket 16-+Inf2');

    await clickAt(chart, x, y);
    expect(tooltipText()).toContain('Value9Bucket4-16');
    expect(tooltipText()).not.toContain('Bucket 0.0-1');
  });

  it.each([
    [HeatmapCellLayout.ge, 'Value9Bucket16-+Inf'],
    [HeatmapCellLayout.unknown, 'Value916'],
  ])('shows the bucket for the tick alignment %s', async (layout, text) => {
    await hoverCell({ rowsFrame: { layout } });
    expect(tooltipText()).toContain(text);
  });

  describe('histogram and color scale', () => {
    const both = (mode: TooltipDisplayMode) => ({
      mode,
      sort: SortOrder.None,
      yHistogram: true,
      showColorScale: true,
    });
    const single = both(TooltipDisplayMode.Single);
    const barHeights = () =>
      Array.from(tooltipEl()!.querySelectorAll('[data-testid="tooltip-histogram"] path'), (path) =>
        Array.from(path.getAttribute('d')!.matchAll(/v-(\d+)/g), ([, height]) => Number(height))
      );
    const markerAt = () =>
      tooltipEl()!.querySelector<HTMLElement>('[data-testid="tooltip-color-scale"] [style*="left"]')?.style.left;

    it('shows the column and the marker of the hovered cell, also when pinned', async () => {
      const { chart, x, y } = await hoverCell({ tooltip: single });
      expect(barHeights()).toEqual([[28, 14], [64]]);
      expect(markerAt()).toBe('100%');

      await clickAt(chart, x, y);
      expect(barHeights()).toEqual([[28, 14], [64]]);
      expect(markerAt()).toBe('100%');
    });

    it('keeps the buckets that the cell filter hides in the histogram', async () => {
      await hoverCell({ tooltip: single, filterValues: { le: 4 } });
      expect(barHeights()).toEqual([[28, 14], [64]]);
    });

    it('puts the marker on the fixed color range', async () => {
      await hoverCell({ tooltip: single, color: { min: 5, max: 21 }, cellValues: { unit: 'ms' } });
      expect(markerAt()).toBe('25%');
      expect(tooltipText()).toContain('5 ms21 ms');
    });

    it('draws the color scale of a core scheme with one band for each step', async () => {
      await hoverCell({ tooltip: single, heatmapColorScheme: 'Oranges', color: { steps: 2 } });
      const [low, high] = getCoreHeatmapColors('Oranges', true, 2);
      const bar = screen.getByTestId('tooltip-color-scale').firstElementChild;
      expect(bar).toHaveStyle({ background: `linear-gradient(90deg, ${low} 0% 50%, ${high} 50% 100%)` });
      expect(markerAt()).toBe('100%');
    });

    it('shows both for panel JSON with no tooltip mode, which draws the Single tooltip', async () => {
      const { mode, ...noMode } = single;
      await hoverCell({ tooltip: noMode as PanelOptions['tooltip'] });
      expect(barHeights()).toEqual([[28, 14], [64]]);
      expect(markerAt()).toBe('100%');
    });

    it('shows none of them by default', async () => {
      await hoverCell({});
      expect(screen.queryByTestId('tooltip-histogram')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tooltip-color-scale')).not.toBeInTheDocument();
    });

    it('shows none of them in the All mode, also when pinned, as core', async () => {
      const { chart, x, y } = await hoverCell({ tooltip: both(TooltipDisplayMode.Multi) });
      expect(tooltipText()).toContain('Bucket 4-169');
      expect(screen.queryByTestId('tooltip-histogram')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tooltip-color-scale')).not.toBeInTheDocument();

      await clickAt(chart, x, y);
      expect(tooltipText()).toContain('Value9Bucket4-16');
      expect(screen.queryByTestId('tooltip-histogram')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tooltip-color-scale')).not.toBeInTheDocument();
    });

    it('shows only the color scale for sparse cells, as core', async () => {
      const frame = sparseCellsFrame();
      const chart = await renderTooltipPanel({
        frames: [frame],
        seriesType: 'heatmap',
        family: 'heatmap',
        options: { tooltip: single },
      });
      const times: number[] = frame.fields[0].values;
      const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [(times[0] + times[4]) / 2, 1.5]);
      await dispatch(chart, 'mousemove', x, y);
      expect(screen.getByTestId('tooltip-color-scale')).toBeInTheDocument();
      expect(screen.queryByTestId('tooltip-histogram')).not.toBeInTheDocument();
    });

    it('shows none of them in the Matrix layout', async () => {
      const chart = await renderTooltipPanel({
        frames: [matrixFrame],
        seriesType: 'heatmap',
        family: 'heatmap',
        options: { heatmapLayout: 'matrix', tooltip: single },
      });
      const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [1, 1]);
      await dispatch(chart, 'mousemove', x, y);
      expect(tooltipText()).toContain('Value7');
      expect(screen.queryByTestId('tooltip-histogram')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tooltip-color-scale')).not.toBeInTheDocument();
    });
  });

  it('formats the name of a row with the unit of the Y axis', async () => {
    const numericNames = toDataFrame({
      meta: { type: DataFrameType.HeatmapRows },
      fields: [
        leRowsFrame.fields[0],
        { name: '32', type: FieldType.number, values: [1, 2, 3] },
        { name: '64', type: FieldType.number, values: [4, 5, 6] },
      ],
    });
    await hoverCell({ yAxis: { unit: 'kwatt', decimals: 1 } }, numericNames, 1);
    expect(tooltipText()).toContain('Name64.0 kW');
  });

  // On a linear scale, the `+Inf` bucket draws from 16 to 28, a finite height. The bucket has no upper bound.
  // As in core, the value name on a numeric scale is `count`.
  it.each([
    [TooltipDisplayMode.Single, 'count2Bucket16-+Inf'],
    [TooltipDisplayMode.Multi, 'Bucket 16-+Inf2'],
  ])('shows the open upper bound of the +Inf bucket on a linear Y scale in the %s mode', async (mode, text) => {
    const chart = await renderTooltipPanel({
      frames: [leRowsFrame],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: { rowsFrame: { yBucketScale: { type: 'linear' } }, tooltip: { mode, sort: SortOrder.None } },
    });
    const times: number[] = leRowsFrame.fields[0].values;
    const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [(times[1] + times[2]) / 2, 22]);
    await dispatch(chart, 'mousemove', x, y);
    expect(tooltipText()).toContain(text);
  });

  // The cell with the value 0 has no row in the All mode. The pinned tooltip shows its rows, and the action
  // of the Renderer must find its value in those rows.
  it('keeps the point action for a pinned cell with the value 0 in the All mode', async () => {
    const onMessage = jest.fn();
    const panel = getComponent(
      [leRowsFrame],
      'heatmap',
      { tooltip: { mode: TooltipDisplayMode.Multi, sort: SortOrder.None } },
      undefined,
      undefined,
      'heatmap'
    );
    const { container } = render(
      <TooltipActionContext.Provider value={askInChat([leRowsFrame], onMessage)}>{panel}</TooltipActionContext.Provider>
    );
    const chart = getChart(container).chart!;
    await waitForFinished(chart);
    const times: number[] = leRowsFrame.fields[0].values;
    const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [(times[1] + times[2]) / 2, 1.5]);
    await dispatch(chart, 'mousemove', x, y);
    await clickAt(chart, x, y);
    expect(tooltipText()).toContain('Value0Bucket1-4');

    fireEvent.click(screen.getByRole('button', { name: 'Ask in chat' }));
    expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ point: expect.objectContaining({ y: '0' }) }));
  });
});
