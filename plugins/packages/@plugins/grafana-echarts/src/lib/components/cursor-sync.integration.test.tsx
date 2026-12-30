import {
  type BusEvent,
  type DataFrame,
  DataHoverClearEvent,
  DataHoverEvent,
  dateTime,
  dateTimeFormat,
  type EventBus,
  EventBusSrv,
  FieldType,
  type TimeRange,
  toDataFrame,
} from '@grafana/data';
import { AxisPlacement, DashboardCursorSync, SortOrder, TooltipDisplayMode } from '@grafana/schema';
import { type PanelContext, PanelContextProvider } from '@grafana/ui';
import { act, render, screen } from '@testing-library/react';
import { type EChartsType } from 'echarts';
import { type SeriesType } from 'editor/types';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { readGridRect } from 'lib/echarts/touchNav';
import { isSeriesClear } from 'lib/grafana/cursorSync';
import { type Gutter, GutterEvent } from 'lib/grafana/gutterSync';
import React from 'react';
import { getChart } from 'test/canvas';
import { leRowsFrame } from 'test/heatmapCanvas';
import { defaultTimeRange, getComponent, waitForFinished, width as panelWidth } from 'test/panel';
import { statusGridFrame, stringsFrame } from 'test/timelineCanvas';
import { clickAt, dispatch, tooltipEl, tooltipText } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';
import { cursorTransform } from './tooltip/placement';

const from = defaultTimeRange.from.valueOf();
const to = defaultTimeRange.to.valueOf();
const step = (to - from) / 4;
const times = [from + step, from + 2 * step, from + 3 * step];

const cpuAndMem = (cpu: number[], mem: number[]) =>
  toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: times },
      { name: 'cpu', type: FieldType.number, values: cpu },
      { name: 'mem', type: FieldType.number, values: mem },
    ],
  });

const frame = cpuAndMem([10, 20, 30], [40, 50, 60]);

// A refresh of a relative time range moves the range, and so the time axis.
const movedRange: TimeRange = {
  from: dateTime(from + step / 2),
  to: dateTime(to + step / 2),
  raw: defaultTimeRange.raw,
};

interface TestPanel {
  frames: DataFrame[];
  seriesType: SeriesType;
  family: ChartFamily;
}

const heatmapPanel: TestPanel = { frames: [leRowsFrame], seriesType: 'heatmap', family: 'heatmap' };

const SETTLE_MS = 50;

const settle = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

const renderSynced = async (
  sync: DashboardCursorSync,
  panel: TestPanel = {
    frames: [frame],
    seriesType: 'line',
    family: 'cartesian',
  },
  options: Partial<PanelOptions> = {}
) => {
  const root = new EventBusSrv();
  const eventBus = root.newScopedBus('panel', { onlyLocal: false });
  const other = root.newScopedBus('other', { onlyLocal: false });
  const published: Array<{ type: string; time?: number | null }> = [];
  const publishedHeights: Array<number | null> = [];
  root.subscribe(DataHoverEvent, (event) => {
    if (event.origin === eventBus && event.payload.dataId == null) {
      published.push({ type: 'hover', time: event.payload.point.time });
      publishedHeights.push(event.payload.point.panelRelY);
    }
  });
  root.subscribe(DataHoverClearEvent, (event) => {
    // The panel repeats a clear after 60 ms (`CLEAR_REPEAT_MS`), which can come before or after the wait of a test.
    if (event.origin === eventBus && !isSeriesClear(event) && published.at(-1)?.type !== 'clear') {
      published.push({ type: 'clear' });
    }
  });
  const panelContext: Partial<PanelContext> = { eventsScope: 'test', eventBus, sync: () => sync };
  const ui = (frames: DataFrame[], timeRange: TimeRange, size?: { width: number; height: number }) => (
    <PanelContextProvider value={panelContext as PanelContext}>
      {getComponent(
        frames,
        panel.seriesType,
        { animation: { enabled: false }, ...options },
        { timeRange },
        { timeRange, ...size },
        panel.family
      )}
    </PanelContextProvider>
  );
  const { container, rerender, unmount } = render(ui(panel.frames, defaultTimeRange));
  const chart = getChart(container).chart!;
  await waitForFinished(chart);
  // New data or a new size, as a refresh or a resize of the dashboard gives it. `rerender` runs the effects at once,
  // and the wait after it lets the frame of the tooltip and of the publish come. In an async `act`, React renders
  // only after the callback.
  const refresh = async (frames: DataFrame[], timeRange: TimeRange, size?: { width: number; height: number }) => {
    rerender(ui(frames, timeRange, size));
    await act(settle);
  };
  return { chart, other, published, publishedHeights, refresh, unmount };
};

const publish = async (bus: EventBus, event: BusEvent) => {
  await act(async () => {
    bus.publish(event);
    await settle();
  });
};

const touchTap = async (dom: HTMLElement, [x, y]: [number, number]) => {
  await act(async () => {
    const point = { clientX: x, clientY: y, identifier: 0 };
    const fire = (type: string, touches: Array<typeof point>, changed: Array<typeof point>) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: touches });
      Object.defineProperty(event, 'targetTouches', { value: touches });
      Object.defineProperty(event, 'changedTouches', { value: changed });
      dom.dispatchEvent(event);
    };
    fire('touchstart', [point], [point]);
    fire('touchend', [], [point]);
    await settle();
  });
};

const hoverAt = (time: number, panelRelY?: number) =>
  new DataHoverEvent({ point: panelRelY === undefined ? { time } : { time, panelRelY } });
const crosshair = () => screen.getByTestId('cursor-sync-line');
const horizontalLine = () => screen.getByTestId('cursor-sync-line-y');
/** The position of the crosshair in the panel, in pixels. */
const crosshairX = () => {
  const { left, transform } = crosshair().style;
  return parseFloat(left) + parseFloat(transform.replace('translate(', ''));
};
const xOf = (chart: EChartsType, time: number) => chart.convertToPixel({ xAxisIndex: 0 }, time) as number;
const timeOf = (chart: EChartsType, x: number) => chart.convertFromPixel({ xAxisIndex: 0 }, x) as number;
const pointOf = (chart: EChartsType, time: number, value: number) =>
  chart.convertToPixel({ seriesIndex: 0 }, [time, value]) as [number, number];
// `readGridRect` takes the chart type of `lib/echarts/echarts`, the test has the one of `echarts`: the same instance.
const plotOf = (chart: EChartsType) => readGridRect(chart as unknown as Parameters<typeof readGridRect>[0])!;
const horizontalLineAt = (chart: EChartsType, relY: number) => {
  const { x, y, height } = plotOf(chart);
  return `translate(${x}px, ${y + Math.round(relY * height)}px)`;
};
const horizontalLineGutter = (): Gutter => {
  const { left, width, transform } = horizontalLine().style;
  const x = parseFloat(left) + parseFloat(transform.replace('translate(', ''));
  return { left: x, right: panelWidth - x - parseFloat(width) };
};
/** The space on the left and on the right of the plot in the panel. */
const gutterOf = (chart: EChartsType): Gutter => {
  const { x, width } = plotOf(chart);
  return { left: x, right: panelWidth - x - width };
};
// Another panel of the dashboard column needs this space next to its plot, so the panel moves its own plot
// (`useGutterSync`). React renders after the `act` of `publish`, and the wait lets the frame of the publish come.
const alignPlot = async (bus: EventBus, gutter: Gutter) => {
  await publish(bus, new GutterEvent({ id: 'other', x: 0, width: panelWidth, ...gutter }));
  await act(settle);
};

describe('shared crosshair and shared tooltip between panels', () => {
  it('publishes the time under the pointer, and a clear when the pointer leaves the chart', async () => {
    const { chart, published } = await renderSynced(DashboardCursorSync.Crosshair);
    const [x, y] = pointOf(chart, times[1], 20);
    await dispatch(chart, 'mousemove', x, y);
    await dispatch(chart, 'mouseout', x, y);

    expect(published).toEqual([{ type: 'hover', time: timeOf(chart, x) }, { type: 'clear' }]);
  });

  it('draws the crosshair at the time of another panel, with no tooltip, in Shared crosshair mode', async () => {
    const { chart, other } = await renderSynced(DashboardCursorSync.Crosshair);
    await publish(other, hoverAt(times[1]));

    expect(crosshair().style.display).toBe('block');
    expect(crosshair().style.transform).toContain(`translate(${Math.round(xOf(chart, times[1]))}px`);
    expect(tooltipText()).toBe('');
  });

  it.each([
    ['Cartesian', undefined],
    ['Heatmap', heatmapPanel],
  ])('draws a horizontal line across the %s plot at the height of the pointer on another panel', async (_, panel) => {
    const { chart, other } = await renderSynced(DashboardCursorSync.Crosshair, panel);
    for (const relY of [0, 0.3, 0.7, 1]) {
      await publish(other, hoverAt(times[1], relY));

      expect(horizontalLine().style.display).toBe('block');
      expect(horizontalLine().style.width).toBe(`${plotOf(chart).width}px`);
      expect(horizontalLine().style.transform).toBe(horizontalLineAt(chart, relY));
    }
  });

  it('draws the horizontal line at half height when the other panel sends no height, as a Logs panel', async () => {
    const { chart, other } = await renderSynced(DashboardCursorSync.Crosshair);
    await publish(other, hoverAt(times[1]));

    expect(horizontalLine().style.display).toBe('block');
    expect(horizontalLine().style.transform).toBe(horizontalLineAt(chart, 0.5));
  });

  it('publishes the height of the pointer on its plot, also for a vertical move', async () => {
    const { chart, publishedHeights } = await renderSynced(DashboardCursorSync.Crosshair);
    const { x, y, width, height } = plotOf(chart);
    for (const relY of [0.25, 0.75]) {
      await dispatch(chart, 'mousemove', x + width / 2, y + relY * height);
    }

    expect(publishedHeights).toEqual([0.25, 0.75]);
  });

  it.each<[string, (panel: Awaited<ReturnType<typeof renderSynced>>) => Promise<void>]>([
    ['the other panel publishes a clear', ({ other }) => publish(other, new DataHoverClearEvent())],
    ['the next time is out of the time axis', ({ other }) => publish(other, hoverAt(to + step, 0.3))],
    ['the pointer goes to the panel', ({ chart }) => dispatch(chart, 'mousemove', ...pointOf(chart, times[1], 20))],
  ])('hides the horizontal line together with the vertical line when %s', async (_, end) => {
    const panel = await renderSynced(DashboardCursorSync.Crosshair);
    await publish(panel.other, hoverAt(times[1], 0.3));
    expect(horizontalLine().style.display).toBe('block');
    await end(panel);

    expect(crosshair().style.display).toBe('none');
    expect(horizontalLine().style.display).toBe('none');
  });

  it('shows the synced tooltip at the crossing of the two lines, as core', async () => {
    const { chart, other } = await renderSynced(DashboardCursorSync.Tooltip);
    const { y, height } = plotOf(chart);
    for (const relY of [0.3, 0.7]) {
      await publish(other, hoverAt(times[1], relY));
      const crossing = { x: Math.round(xOf(chart, times[1])), y: y + Math.round(relY * height) };

      expect(tooltipEl()?.style.transform).toBe(cursorTransform(crossing, { width: 0, height: 0 }));
    }
  });

  it('shows each series at the time of another panel in Shared tooltip mode, also in a Single tooltip panel', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip);
    await publish(other, hoverAt(times[1] + 1000));

    expect(crosshair().style.display).toBe('block');
    expect(tooltipText()).toContain('cpu20');
    expect(tooltipText()).toContain('mem50');
  });

  it('shows each series at its own nearest point in the shared tooltip when the time steps differ', async () => {
    const lineFrame = (name: string, x: number[], values: Array<number | null>) =>
      toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: x },
          { name, type: FieldType.number, values },
        ],
      });
    const frames = [
      lineFrame('dense', times, [10, 20, 30]),
      lineFrame('sparse', [times[0], to], [40, 50]),
      lineFrame('gap', times, [60, null, 70]),
    ];
    const { other } = await renderSynced(DashboardCursorSync.Tooltip, {
      frames,
      seriesType: 'line',
      family: 'cartesian',
    });
    await publish(other, hoverAt(times[1]));

    expect(tooltipText()).toContain('dense20');
    expect(tooltipText()).toContain('sparse40');
    // The values next to the null are more than 15 px away.
    expect(tooltipText()).not.toContain('gap');
  });

  it('hides the crosshair and the tooltip when the other panel publishes a clear', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip);
    await publish(other, hoverAt(times[1]));
    await publish(other, new DataHoverClearEvent());

    expect(crosshair().style.display).toBe('none');
    expect(tooltipText()).toBe('');
  });

  it('draws the crosshair at the first and at the last time of the axis, on the edges of the plot', async () => {
    // The labels of these units put the edges of the plot between two pixels: 42.52 and 351.48.
    const configs = [{ unit: 'suffix:a' }, { unit: 'suffix:ax', custom: { axisPlacement: AxisPlacement.Right } }];
    const fields = configs.map((config, i) => ({ name: `s${i}`, type: FieldType.number, values: [10, 30], config }));
    const edges = toDataFrame({ fields: [{ name: 'time', type: FieldType.time, values: [from, to] }, ...fields] });
    const { chart, other } = await renderSynced(DashboardCursorSync.Crosshair, {
      frames: [edges],
      seriesType: 'line',
      family: 'cartesian',
    });
    for (const time of [from, to]) {
      await publish(other, hoverAt(time));
      expect(crosshair().style.display).toBe('block');
      expect(crosshairX()).toBe(Math.round(xOf(chart, time)));
    }
  });

  it('shows no time out of the time axis', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip);
    await publish(other, hoverAt(to + step));

    expect(crosshair().style.display).toBe('none');
    expect(tooltipText()).toBe('');
  });

  it('neither publishes nor shows a time when the dashboard does not share the crosshair', async () => {
    const { chart, other, published } = await renderSynced(DashboardCursorSync.Off);
    const [x, y] = pointOf(chart, times[1], 20);
    await dispatch(chart, 'mousemove', x, y);
    await dispatch(chart, 'mouseout', x, y);
    await publish(other, hoverAt(times[2]));

    expect(published).toEqual([]);
    expect(crosshair().style.display).toBe('none');
    expect(tooltipText()).toBe('');
  });

  it('keeps its own hover while the pointer is on the chart', async () => {
    const { chart, other } = await renderSynced(DashboardCursorSync.Tooltip);
    const [x, y] = pointOf(chart, times[1], 20);
    await dispatch(chart, 'mousemove', x, y);
    await publish(other, hoverAt(times[2]));

    expect(crosshair().style.display).toBe('none');
    expect(tooltipText()).toContain('cpu20');
    expect(tooltipText()).not.toContain('mem60');
  });

  it('keeps a pinned tooltip and publishes no move while it is pinned, then publishes a clear when it is dismissed', async () => {
    const { chart, other, published } = await renderSynced(DashboardCursorSync.Tooltip);
    const [x, y] = pointOf(chart, times[1], 20);
    await dispatch(chart, 'mousemove', x, y);
    await clickAt(chart, x, y);
    const pinned = tooltipText();
    const [x2, y2] = pointOf(chart, times[2], 30);
    await dispatch(chart, 'mousemove', x2, y2);
    await dispatch(chart, 'mouseout', x2, y2);
    await publish(other, hoverAt(times[0]));

    expect(tooltipText()).toBe(pinned);
    expect(crosshair().style.display).toBe('none');
    expect(published.map(({ type }) => type)).toEqual(['hover']);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await settle();
    });
    expect(published.map(({ type }) => type)).toEqual(['hover', 'clear']);
  });

  it('draws the time of another panel after a touch pin is dismissed', async () => {
    const { chart, other } = await renderSynced(DashboardCursorSync.Tooltip);
    const [x, y] = pointOf(chart, times[1], 20);
    await touchTap(chart.getDom(), [x, y]);

    expect(tooltipText()).toContain('cpu20');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await settle();
    });
    expect(tooltipText()).toBe('');
    await publish(other, hoverAt(times[2]));

    expect(crosshair().style.display).toBe('block');
  });

  it('shows the buckets of the heatmap column at the time of another panel', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip, heatmapPanel);
    const columnStart = leRowsFrame.fields[0].values[1];
    await publish(other, hoverAt(columnStart + 60_000));

    expect(crosshair().style.display).toBe('block');
    expect(tooltipText()).toMatch(/Bucket 0\.0-1\s*4\s*Bucket 4-16\s*9\s*Bucket 16-\+Inf\s*2$/);
  });

  it('draws the time of another panel again after new data, on the new time axis, with the new values', async () => {
    const { chart, other, refresh } = await renderSynced(DashboardCursorSync.Tooltip);
    await publish(other, hoverAt(times[1]));
    const before = Math.round(xOf(chart, times[1]));
    await refresh([cpuAndMem([11, 21, 31], [41, 51, 61])], movedRange);
    const after = Math.round(xOf(chart, times[1]));

    expect(after).not.toBe(before);
    expect(crosshair().style.display).toBe('block');
    expect(crosshair().style.transform).toContain(`translate(${after}px`);
    expect(tooltipText()).toContain('cpu21');
    expect(tooltipText()).toContain('mem51');
  });

  it('draws the time of another panel again at a new panel size, on the new plot', async () => {
    const { chart, other, refresh } = await renderSynced(DashboardCursorSync.Crosshair);
    await publish(other, hoverAt(times[1], 0.3));
    const before = plotOf(chart).height;
    await refresh([frame], defaultTimeRange, { width: 300, height: 200 });
    const plot = plotOf(chart);

    expect(plot.height).not.toBe(before);
    expect(crosshair().style.height).toBe(`${plot.height}px`);
    expect(crosshair().style.transform).toBe(`translate(${Math.round(xOf(chart, times[1]))}px, ${plot.y}px)`);
    expect(horizontalLine().style.width).toBe(`${plot.width}px`);
    expect(horizontalLine().style.transform).toBe(horizontalLineAt(chart, 0.3));
  });

  // The other panels of a column can move the plot, with no new data and no new panel size.
  it.each([
    ['left', { left: 40, right: 0 }],
    ['right', { left: 0, right: 40 }],
  ])('moves the crosshair with the plot when its column needs more space on the %s', async (_, more) => {
    const { chart, other } = await renderSynced(DashboardCursorSync.Crosshair);
    const { left, right } = gutterOf(chart);
    const aligned = { left: left + more.left, right: right + more.right };
    // The middle of the time range is in the middle of the plot.
    const middle = (gutter: Gutter) => (gutter.left + panelWidth - gutter.right) / 2;
    await publish(other, hoverAt(times[1]));
    expect(Math.abs(crosshairX() - middle({ left, right }))).toBeLessThanOrEqual(1);

    await alignPlot(other, aligned);
    expect(Math.abs(crosshairX() - middle(aligned))).toBeLessThanOrEqual(1);
    expect(Math.abs(horizontalLineGutter().left - aligned.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(horizontalLineGutter().right - aligned.right)).toBeLessThanOrEqual(1);
  });

  it('publishes the time under a pointer at rest again when its plot aligns with its column', async () => {
    const { chart, other, published } = await renderSynced(DashboardCursorSync.Crosshair);
    const { left, right } = gutterOf(chart);
    const [x, y] = pointOf(chart, times[1], 20);
    await dispatch(chart, 'mousemove', x, y);

    // The chart moves 40 px to the right in the panel, and the pointer is at the same place.
    await alignPlot(other, { left: left + 40, right });
    expect(published.at(-1)).toEqual({ type: 'hover', time: timeOf(chart, x - 40) });

    // The chart moves back, and keeps its width.
    await alignPlot(other, { left, right: right + 40 });
    expect(published.at(-1)).toEqual({ type: 'hover', time: timeOf(chart, x) });
  });

  it('publishes the time under the pointer again after new data, as core does', async () => {
    const { chart, published, refresh } = await renderSynced(DashboardCursorSync.Crosshair);
    const [x, y] = pointOf(chart, times[1], 20);
    await dispatch(chart, 'mousemove', x, y);
    const before = timeOf(chart, x);
    await refresh([frame], movedRange);
    const after = timeOf(chart, x);

    expect(after).not.toBe(before);
    expect(published).toEqual([
      { type: 'hover', time: before },
      { type: 'hover', time: after },
    ]);
  });

  // As core: the synced tooltip shows only when all of the plot is in the window, with 16 px for the scrollbars.
  it.each([
    ['above the window', (plot: { x: number; y: number; width: number }) => ({ left: 0, top: -plot.y - 1 })],
    [
      'under the scrollbar on the right',
      (plot: { x: number; y: number; width: number }) => ({
        left: window.innerWidth - 8 - plot.x - plot.width,
        top: 0,
      }),
    ],
  ])('draws the line but shows no tooltip when a part of the plot is %s', async (_, place) => {
    const { chart, other } = await renderSynced(DashboardCursorSync.Tooltip);
    const { left, top } = place(plotOf(chart));
    jest
      .spyOn(chart.getDom(), 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(left, top, chart.getWidth(), chart.getHeight()));
    await publish(other, hoverAt(times[1]));

    expect(crosshair().style.display).toBe('block');
    expect(tooltipText()).toBe('');
  });

  it('hides the synced tooltip but not the line when a scroll moves the panel, and not for a scroll of another element', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip);
    await publish(other, hoverAt(times[1]));
    const list = document.body.appendChild(document.createElement('div'));
    await act(async () => {
      list.dispatchEvent(new Event('scroll'));
      await settle();
    });
    list.remove();
    expect(tooltipText()).toContain('cpu20');

    await act(async () => {
      document.dispatchEvent(new Event('scroll'));
      await settle();
    });
    expect(tooltipText()).toBe('');
    expect(crosshair().style.display).toBe('block');
  });

  it('shows the synced tooltip as an All tooltip, which scrolls at the max height, also in a Single tooltip panel', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip, undefined, {
      tooltip: { mode: TooltipDisplayMode.Single, sort: SortOrder.None, maxHeight: 40 },
    });
    await publish(other, hoverAt(times[1]));
    const content = [...(tooltipEl()?.querySelectorAll<HTMLElement>('div') ?? [])].find(
      (div) => div.style.overflowY === 'auto'
    );

    expect(content?.style.maxHeight).toBe('40px');
  });
});

describe('shared crosshair and shared tooltip of State timeline, Status history and Stream', () => {
  const minutes = (count: number) => count * 60_000;
  const gridX = (chart: EChartsType, time: number) => xOf(chart, time);
  const singleAxisX = (chart: EChartsType, time: number) => chart.convertToPixel('singleAxis', [time])[0];

  const stateTimeline: TestPanel = { frames: [stringsFrame()], seriesType: 'custom', family: 'timeline' };
  const statusHistory: TestPanel = { frames: [statusGridFrame()], seriesType: 'custom', family: 'status-history' };
  const stream: TestPanel = { frames: [frame], seriesType: 'themeRiver', family: 'stream' };
  const bubbles: Partial<PanelOptions> = { streamChartType: 'bubble' };

  const panels = [
    { name: 'State timeline', panel: stateTimeline, options: {}, toX: gridX },
    { name: 'Status history', panel: statusHistory, options: {}, toX: gridX },
    { name: 'river', panel: stream, options: {}, toX: singleAxisX },
    { name: 'bubble', panel: stream, options: bubbles, toX: singleAxisX },
  ];

  it.each(panels)(
    'publishes the time under the pointer of a $name panel, and a clear when the pointer leaves',
    async ({ panel, options, toX }) => {
      const { chart, published } = await renderSynced(DashboardCursorSync.Crosshair, panel, options);
      const x = toX(chart, times[1]);
      await dispatch(chart, 'mousemove', x, 100);
      await dispatch(chart, 'mouseout', x, 100);

      expect(published[0].type).toBe('hover');
      expect(published[0].time).toBeCloseTo(times[1], 0);
      expect(published[1]).toEqual({ type: 'clear' });
    }
  );

  it.each(panels)(
    'draws the crosshair of a $name panel at the time of another panel, until a clear',
    async ({ panel, options, toX }) => {
      const { chart, other } = await renderSynced(DashboardCursorSync.Crosshair, panel, options);
      await publish(other, hoverAt(times[2]));

      expect(crosshair().style.display).toBe('block');
      expect(crosshairX()).toBe(Math.round(toX(chart, times[2])));
      expect(parseFloat(crosshair().style.height)).toBeGreaterThan(chart.getHeight() / 2);
      expect(screen.queryByTestId('cursor-sync-line-y')).not.toBeInTheDocument();
      expect(tooltipText()).toBe('');

      await publish(other, new DataHoverClearEvent());
      expect(crosshair().style.display).toBe('none');
    }
  );

  it.each(panels)(
    'draws the crosshair of a $name panel again after new data, on the new time axis',
    async ({ panel, options, toX }) => {
      const { chart, other, refresh } = await renderSynced(DashboardCursorSync.Crosshair, panel, options);
      await publish(other, hoverAt(times[2]));
      const before = crosshairX();
      await refresh(panel.frames, movedRange);

      expect(crosshairX()).not.toBe(before);
      expect(crosshairX()).toBe(Math.round(toX(chart, times[2])));
    }
  );

  it('publishes the time between two rows of a bubble panel', async () => {
    const { chart, published } = await renderSynced(DashboardCursorSync.Crosshair, stream, bubbles);
    const betweenRows = chart.getHeight() * 0.45;
    expect(chart.containPixel({ singleAxisIndex: 'all' } as object, [200, betweenRows])).toBe(false);
    await dispatch(chart, 'mousemove', singleAxisX(chart, times[1]), betweenRows);

    expect(published[0].time).toBeCloseTo(times[1], 0);
  });

  it('publishes nothing for a touch that ECharts handles, and still draws the time of another panel', async () => {
    const { chart, other, published } = await renderSynced(DashboardCursorSync.Crosshair, stream);
    await dispatch(chart, 'mousemove', singleAxisX(chart, times[1]), 100, { zrByTouch: true });
    expect(published).toEqual([]);

    await publish(other, hoverAt(times[2]));
    expect(crosshair().style.display).toBe('block');
  });

  it('lists the state of each lane at the time of another panel, also in a Single State timeline', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip, stateTimeline);
    await publish(other, hoverAt(from + minutes(19)));
    expect(tooltipText()).toContain(dateTimeFormat(from + minutes(19), { timeZone: 'utc' }));
    expect(tooltipText()).toMatch(/server A\s*OK\s*server B\s*ERROR$/);

    await publish(other, hoverAt(from + minutes(50)));
    expect(tooltipText()).toMatch(/server A\s*WARN$/);
  });

  it('lists the last states of a State timeline at the end of the time range', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip, stateTimeline);
    await publish(other, hoverAt(to));

    expect(crosshair().style.display).toBe('block');
    expect(tooltipText()).toMatch(/server A\s*WARN\s*server B\s*OK$/);
  });

  it('lists the nearest sample of a Status history for a time between two cells', async () => {
    const { other } = await renderSynced(DashboardCursorSync.Tooltip, statusHistory);
    await publish(other, hoverAt(from + minutes(10.5)));

    expect(tooltipText()).toContain(dateTimeFormat(from + minutes(20), { timeZone: 'utc' }));
    expect(tooltipText()).toMatch(/api\s*20\s*db\s*55\s*cache\s*5$/);
  });

  it('draws only the crosshair of a Hidden tooltip State timeline and of a Stream panel in Shared tooltip mode', async () => {
    const hidden: Partial<PanelOptions> = { tooltip: { mode: TooltipDisplayMode.None, sort: SortOrder.None } };
    for (const [panel, options] of [
      [stateTimeline, hidden],
      [stream, {}],
      [stream, bubbles],
    ] as const) {
      const { other, unmount } = await renderSynced(DashboardCursorSync.Tooltip, panel, options);
      await publish(other, hoverAt(times[1]));

      expect(crosshair().style.display).toBe('block');
      expect(tooltipText()).toBe('');
      unmount();
    }
  });
});
