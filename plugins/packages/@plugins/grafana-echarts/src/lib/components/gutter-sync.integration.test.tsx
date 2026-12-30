import { DashboardCursorSync, type DataFrame, EventBusSrv, FieldType, toDataFrame } from '@grafana/data';
import { type PanelContext, PanelContextProvider } from '@grafana/ui';
import { render, waitFor } from '@testing-library/react';
import { type SeriesType } from 'editor/types';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { getInstanceByDom } from 'lib/echarts/echarts';
import { getPlotRect } from 'lib/echarts/plotArea';
import React from 'react';
import { getChart } from 'test/canvas';
import { heatmapCanvasOptions, leRowsFrame } from 'test/heatmapCanvas';
import { defaultTimeRange, getComponent, waitForFinished, width as panelWidth } from 'test/panel';
import { logVolumeFrame, streamCanvasOptions } from 'test/streamCanvas';
import { stringsFrame, timelineCanvasOptions } from 'test/timelineCanvas';
import { type PanelOptions } from 'types';

// The plots of the panels of a dashboard column start and end at the same positions:
// - "Axis > Width" gives the y axis a fixed size, as core Time series.
// - With "Shared crosshair", the panels of a column use the widest gutter of all (`useGutterSync`).

const from = defaultTimeRange.from.valueOf();
const to = defaultTimeRange.to.valueOf();

const lineFrame = (max: number, config: object = {}) =>
  toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: [0, 1, 2, 3].map((i) => from + (i * (to - from)) / 3) },
      { name: 'cpu', type: FieldType.number, values: [0, max / 4, max / 2, max], config },
    ],
  });

interface PanelCase {
  frames: DataFrame[];
  seriesType: SeriesType;
  options: Partial<PanelOptions>;
  family: ChartFamily;
  /** The width of the panel. The default is the width of the test panel. */
  width?: number;
}

const animationOff = { animation: { enabled: false } };
const line = (max: number, config?: object, more: Partial<PanelCase> = {}): PanelCase => ({
  frames: [lineFrame(max, config)],
  seriesType: 'line',
  options: animationOff,
  family: 'cartesian',
  ...more,
});
/** A line with y axis labels of the given number of characters or more. */
const longLabels = (chars: number) => line(1, { unit: `suffix:${'m'.repeat(chars)}` });
const heatmap: PanelCase = {
  frames: [leRowsFrame],
  seriesType: 'heatmap',
  options: heatmapCanvasOptions(),
  family: 'heatmap',
};

const charts = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('[_echarts_instance_]')].map((dom) => ({
    chart: getInstanceByDom(dom)!,
    box: dom.parentElement!,
  }));

/** The padding of the chart area of each panel. */
const paddings = (container: HTMLElement) =>
  charts(container).map(({ box }) => ({
    left: parseFloat(box.style.paddingLeft),
    right: parseFloat(box.style.paddingRight),
  }));

/** The left and the right edge of each plot in its panel: the gutter of the plot and the padding of the chart area. */
const plotEdges = (container: HTMLElement) =>
  charts(container).map(({ chart, box }, index) => {
    const plot = getPlotRect(chart, true)!;
    const padding = paddings(container)[index];
    return {
      left: Math.round(plot.x) + padding.left,
      right: Math.round(chart.getWidth() - plot.x - plot.width) + padding.right,
    };
  });

const settle = async (container: HTMLElement) => {
  for (const { box } of charts(container)) {
    await waitForFinished(getChart(box).chart);
  }
};

/** Renders the panels in one dashboard. `rerender` draws the dashboard again, with other panels or other data. */
const renderPanels = async (cases: PanelCase[], sync?: DashboardCursorSync) => {
  const context: PanelContext = {
    eventsScope: 'test',
    eventBus: new EventBusSrv(),
    sync: sync === undefined ? undefined : () => sync,
  };
  const dashboard = (panels: PanelCase[]) => (
    <PanelContextProvider value={context}>
      {panels.map(({ frames, seriesType, options, family, width }, id) => (
        <React.Fragment key={id}>
          {getComponent(frames, seriesType, options, undefined, { id, ...(width ? { width } : {}) }, family)}
        </React.Fragment>
      ))}
    </PanelContextProvider>
  );
  const { container, rerender } = render(dashboard(cases));
  await settle(container);
  return { container, rerender: (panels: PanelCase[]) => rerender(dashboard(panels)) };
};

const shared = DashboardCursorSync.Crosshair;
const NONE = { left: 0, right: 0 };

describe('"Axis > Width"', () => {
  const custom = (axisWidth: number) => ({ custom: { axisWidth } });

  it('starts the plot at the same position with short and long labels', async () => {
    const { container } = await renderPanels([line(1, custom(60)), line(1e9, custom(60))]);
    const [short, long] = plotEdges(container);
    expect(short.left).toBe(long.left);
  });

  it('starts the plot after the longest label when the width is not set', async () => {
    const { container } = await renderPanels([line(1), line(1e9)]);
    const [short, long] = plotEdges(container);
    expect(short.left).toBeLessThan(long.left);
  });

  // Core gives the axis the size of the width. The panel has 8 px of padding to the left of the axis.
  it.each([40, 80])('starts the plot at the width %s, as core', async (axisWidth) => {
    const { container } = await renderPanels([line(1, custom(axisWidth))]);
    expect(plotEdges(container)[0].left).toBe(axisWidth);
  });
});

describe('plot alignment between panels', () => {
  const cases: PanelCase[] = [
    line(1),
    line(1e9),
    heatmap,
    { frames: [stringsFrame()], seriesType: 'custom', options: timelineCanvasOptions(), family: 'timeline' },
    { frames: [logVolumeFrame], seriesType: 'themeRiver', options: streamCanvasOptions(), family: 'stream' },
  ];

  it.each([DashboardCursorSync.Crosshair, DashboardCursorSync.Tooltip])(
    'gives each plot the same left and right edge with cursor sync %s',
    async (sync) => {
      const { container } = await renderPanels(cases, sync);
      const natural = plotEdges((await renderPanels(cases)).container);
      // Each plot is at the widest gutter of the panels with no alignment.
      const widest = {
        left: Math.max(...natural.map(({ left }) => left)),
        right: Math.max(...natural.map(({ right }) => right)),
      };
      await waitFor(() => expect(plotEdges(container)).toEqual(cases.map(() => widest)));
    }
  );

  it.each([undefined, DashboardCursorSync.Off])('keeps the plot of each panel with cursor sync %s', async (sync) => {
    const { container } = await renderPanels(cases, sync);
    expect(paddings(container)).toEqual(cases.map(() => NONE));
  });

  it('gives the space back when the panel with the widest gutter leaves', async () => {
    const { container, rerender } = await renderPanels([line(1), line(1e9)], shared);
    await waitFor(() => expect(paddings(container)[0].left).toBeGreaterThan(0));

    rerender([line(1)]);
    await waitFor(() => expect(paddings(container)).toEqual([NONE]));
  });

  it('gives the space back when the labels of the panel with the widest gutter get shorter', async () => {
    const { container, rerender } = await renderPanels([line(1), line(1e9)], shared);
    await waitFor(() => expect(paddings(container)[0].left).toBeGreaterThan(0));

    rerender([line(1), line(1)]);
    await waitFor(() => expect(paddings(container)).toEqual([NONE, NONE]));
  });

  it('does not align a panel with a panel of an other width', async () => {
    const { container } = await renderPanels([line(1), line(1e9, undefined, { width: panelWidth - 100 })], shared);
    expect(paddings(container)).toEqual([NONE, NONE]);
  });

  // `VizLayout` puts the legend on the right only on a wide page, and jsdom gives the legend a width of 240 px
  // (`jest-setup.js`).
  it('ends each plot at the legend on the right of one panel', async () => {
    document.body.style.width = '1400px';
    const width = 800;
    const rightLegend = { legend: { showLegend: true, displayMode: 'list', placement: 'right', calcs: [] } };
    const { container } = await renderPanels(
      [
        line(1, undefined, { width, options: { ...animationOff, ...rightLegend } as Partial<PanelOptions> }),
        line(1, undefined, { width }),
      ],
      shared
    );
    const legendWidth = width - charts(container)[0].box.clientWidth;
    expect(legendWidth).toBeGreaterThan(0);
    await waitFor(() => expect(paddings(container)).toEqual([NONE, { left: 0, right: legendWidth }]));
  });
  afterEach(() => {
    document.body.style.width = '';
  });

  describe('a plot that would be smaller than half of the panel', () => {
    it('does not give its gutter to the other panels', async () => {
      const { container } = await renderPanels([line(1), longLabels(18)], shared);
      // The y axis of the second panel takes more than half of the panel.
      expect(plotEdges(container)[1].left).toBeGreaterThan(panelWidth / 2);
      expect(paddings(container)).toEqual([NONE, NONE]);
    });

    it('keeps its own position', async () => {
      // A wide gutter on the left of one panel and on the right of an other: each plot fits, the aligned plot does not.
      const wideColorScale = heatmapCanvasOptions({ heatmapColorScale: { placement: 'right', width: 100 } });
      const panels = [longLabels(10), { ...heatmap, options: wideColorScale }];
      const natural = plotEdges((await renderPanels(panels)).container);
      expect(natural.every(({ left, right }) => left + right <= panelWidth / 2)).toBe(true);
      expect(natural[0].left + natural[1].right).toBeGreaterThan(panelWidth / 2);

      const { container } = await renderPanels(panels, shared);
      expect(paddings(container)).toEqual([NONE, NONE]);
    });
  });

  it('adds the width of a scrollbar of the chart area to the right gutter', async () => {
    const { container } = await renderPanels([line(1), line(1)], shared);
    const [{ chart, box }] = charts(container);
    Object.defineProperty(box, 'offsetWidth', { value: box.clientWidth + 15 });
    chart.resize();
    await waitFor(() => expect(paddings(container)).toEqual([NONE, { left: 0, right: 15 }]));
  });

  it.each([
    ['gets no padding', [line(1, undefined, { options: { ...animationOff, isPreview: true } }), line(1e9)]],
    ['gives no gutter', [line(1), line(1e9, undefined, { options: { ...animationOff, isPreview: true } })]],
  ])('a preview %s', async (_, panels) => {
    const { container } = await renderPanels(panels, shared);
    expect(paddings(container)).toEqual([NONE, NONE]);
  });
});
