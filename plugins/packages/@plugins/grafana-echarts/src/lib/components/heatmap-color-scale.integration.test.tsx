import { render } from '@testing-library/react';
import { type EChartsType } from 'echarts';
import { getChart } from 'test/canvas';
import { cellRects, dragLowHandle, heatmapCanvasOptions, leRowsFrame, matrixFrame } from 'test/heatmapCanvas';
import { getAxisCanvasEvents, getComponent, width } from 'test/panel';
import { renderTooltipPanel } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';

type CanvasEvent = { type: string; props?: Record<string, unknown>; transform?: number[] };

const lastPaint = (events: CanvasEvent[]) =>
  events.slice(Math.max(0, events.map((e) => e.type).lastIndexOf('clearRect')));

const barBounds = (chart: EChartsType) => {
  const shapes = chart.getZr().storage.getDisplayList(true);
  const bar = shapes.find((el) => el.draggable && el.type === 'polygon')!;
  const { x, width: thickness } = bar.getBoundingRect();
  const sides = [x, x + thickness].map((side) => bar.transformCoordToGlobal(side, 0)[0]);
  return { left: Math.min(...sides), right: Math.max(...sides) };
};

const fills = (events: CanvasEvent[]) => {
  let fillStyle: unknown;
  return lastPaint(events)
    .flatMap(({ type, props }) => {
      if (type === 'fillStyle') {
        fillStyle = props?.value;
      }
      return type === 'fill' ? [JSON.stringify({ path: props?.path, fillStyle })] : [];
    })
    .sort();
};

const labels = (events: CanvasEvent[]) => {
  let font = '';
  return lastPaint(events).flatMap((event) => {
    if (event.type === 'font') {
      font = String(event.props?.value);
    }
    return event.type === 'fillText' && font.startsWith('11px')
      ? [{ text: String(event.props?.text), x: event.transform?.[4], y: event.transform?.[5] }]
      : [];
  });
};

const oranges: Partial<PanelOptions> = { heatmapColorScheme: 'Oranges' };

describe('heatmap color scale width', () => {
  it.each([
    ['binned', leRowsFrame, {}],
    ['matrix', matrixFrame, { heatmapLayout: 'matrix' }],
  ] as const)('makes the column on the right as wide as the width option (%s)', async (_layout, frame, layout) => {
    const chart = await renderTooltipPanel({
      frames: [frame],
      seriesType: 'heatmap',
      family: 'heatmap',
      options: heatmapCanvasOptions({ ...oranges, ...layout, heatmapColorScale: { placement: 'right', width: 120 } }),
    });
    const { left, right } = barBounds(chart);
    expect(left).toBeCloseTo(width - 120 + 8, 6);
    expect(right).toBeCloseTo(width - 120 + 17, 6);
  });
});

describe('heatmap color scale after a panel resize', () => {
  it.each([
    ['right', [leRowsFrame], { ...oranges }, { width: 400, height: 200 }],
    [
      'right, 35% wide',
      [leRowsFrame],
      { ...oranges, heatmapColorScale: { placement: 'right', width: '35%' } },
      { width: 600, height: 300 },
    ],
    ['bottom', [leRowsFrame], { ...oranges, heatmapColorScale: { placement: 'bottom' } }, { width: 260, height: 300 }],
    [
      'opacity',
      [leRowsFrame],
      { color: { mode: 'opacity', fill: 'blue', scale: 'linear' } },
      { width: 400, height: 200 },
    ],
    ['matrix', [matrixFrame], { heatmapLayout: 'matrix', ...oranges }, { width: 400, height: 160 }],
  ] as const)(
    'draws the color scale and the cells for the new size, as a first render at that size (%s)',
    async (_name, frames, options, size) => {
      const component = (panelSize?: { width: number; height: number }) =>
        getComponent([...frames], 'heatmap', heatmapCanvasOptions(options), undefined, panelSize, 'heatmap');
      const drawn = async (container: HTMLElement) => {
        const { defaultEvents, seriesEvents } = await getAxisCanvasEvents(container);
        return { colorScale: fills(defaultEvents), labels: labels(defaultEvents), cells: cellRects(seriesEvents) };
      };
      const first = render(component(size));
      const expected = await drawn(first.container);
      first.unmount();

      const start = component();
      const { container, rerender } = render(start);
      const before = await drawn(container);
      rerender(component({ ...start.props.children.props, ...size }));
      const after = await drawn(container);

      expect(before.colorScale).not.toEqual(expected.colorScale);
      expect(after).toEqual(expected);
    }
  );

  it.each([
    ['a core scheme', oranges],
    ['a gradient', {}],
  ] as const)('keeps the range of a dragged handle (%s)', async (_name, options) => {
    const component = (panelProps?: { height: number }) =>
      getComponent([leRowsFrame], 'heatmap', heatmapCanvasOptions(options), undefined, panelProps, 'heatmap');
    const start = component();
    const { container, rerender } = render(start);
    const colors = async () =>
      cellRects((await getAxisCanvasEvents(container)).seriesEvents).map((cell) => cell.fillStyle);
    const before = await colors();
    await dragLowHandle(getChart(container).chart!, 0.5);
    const dragged = await colors();
    rerender(component({ ...start.props.children.props, height: 200 }));

    expect(dragged).not.toEqual(before);
    expect(await colors()).toEqual(dragged);
    expect(getChart(container).chart!.getHeight()).toBeLessThanOrEqual(200);
  });
});
