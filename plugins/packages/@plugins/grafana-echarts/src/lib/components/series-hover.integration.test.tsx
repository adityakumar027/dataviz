import {
  type DataFrame,
  DataHoverClearEvent,
  DataHoverEvent,
  EventBusSrv,
  FieldType,
  toDataFrame,
} from '@grafana/data';
import { DashboardCursorSync } from '@grafana/schema';
import { type PanelContext, PanelContextProvider } from '@grafana/ui';
import { act, fireEvent, render, within } from '@testing-library/react';
import { type EChartsType } from 'echarts';
import { type SeriesType } from 'editor/types';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import React from 'react';
import { getChart } from 'test/canvas';
import { defaultTimeRange, getComponent, waitForFinished } from 'test/panel';
import { overlappingEdgesFrame, overlappingNodesFrame } from 'test/relations';
import { asPipelineWould } from 'test/relationsCanvas';
import { clickAt, dispatch, DISPATCH_SETTLE_MS, tooltipText } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';

const from = defaultTimeRange.from.valueOf();
const to = defaultTimeRange.to.valueOf();

const timeFrame = (fields: Record<string, number[]>) => {
  const [{ length }] = Object.values(fields);
  const times = Array.from({ length }, (_, i) => from + ((i + 1) * (to - from)) / (length + 1));
  return toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: times },
      ...Object.entries(fields).map(([name, values]) => ({ name, type: FieldType.number, values })),
    ],
  });
};
const apiAndDb = timeFrame({ api: [80, 70, 80], db: [20, 30, 20] });
const wave = (count: number, base: number) => Array.from({ length: count }, (_, i) => base + Math.sin(i / 50));
const dense = timeFrame({ api: wave(900, 80), db: wave(900, 20) });
const categories = toDataFrame({
  fields: [
    { name: 'team', type: FieldType.string, values: ['A', 'B'] },
    { name: 'api', type: FieldType.number, values: [80, 70] },
    { name: 'db', type: FieldType.number, values: [20, 30] },
  ],
});

const denseCategories = toDataFrame({
  fields: [
    { name: 'team', type: FieldType.string, values: Array.from({ length: 200 }, (_, i) => `team ${i}`) },
    { name: 'api', type: FieldType.number, values: wave(200, 80) },
    { name: 'db', type: FieldType.number, values: wave(200, 20) },
  ],
});
const rawBoxplot = toDataFrame({
  refId: 'A',
  fields: [{ name: 'api', type: FieldType.number, values: [1, 2, 2, 3, 3, 3, 4, 4, 5, 40] }],
});

interface TestPanel {
  frames: DataFrame[];
  seriesType: SeriesType;
  family?: ChartFamily;
  options?: Partial<PanelOptions>;
}

const linePanel: TestPanel = { frames: [apiAndDb], seriesType: 'line' };
const barPanel: TestPanel = { frames: [apiAndDb], seriesType: 'bar' };
const graphFrames = () => asPipelineWould([overlappingNodesFrame, overlappingEdgesFrame]);
const graphPanel: TestPanel = { frames: graphFrames(), seriesType: 'graph', family: 'relations' };
const rows = (...names: string[]) => [
  toDataFrame({
    fields: [
      { name: 'service', type: FieldType.string, values: names },
      ...['p50', 'p95', 'p99'].map((name) => ({ name, type: FieldType.number, values: names.map((_, i) => i + 1) })),
    ],
  }),
];
const radarPanel: TestPanel = { frames: rows('a', 'b', 'c'), seriesType: 'radar', family: 'multivariate' };

const settle = () => new Promise((resolve) => setTimeout(resolve, DISPATCH_SETTLE_MS));

const renderDashboard = async (sync: DashboardCursorSync, panels: TestPanel[]) => {
  const dashboard = new EventBusSrv();
  const published: string[] = [];
  dashboard.subscribe(
    DataHoverEvent,
    ({ payload }) => payload.dataId != null && published.push(`hover ${payload.dataId}`)
  );
  dashboard.subscribe(DataHoverClearEvent, ({ payload }: { payload?: { dataId?: string } }) => {
    if (payload?.dataId != null) {
      published.push(`clear ${payload.dataId}`);
    }
  });
  const rendered = [];
  for (const [i, { frames, seriesType, family = 'cartesian', options }] of panels.entries()) {
    const eventBus = dashboard.newScopedBus(`panel-${i}`, { onlyLocal: false });
    const context: Partial<PanelContext> = { eventsScope: 'test', eventBus, sync: () => sync };
    const ui = (data: DataFrame[]) => (
      <PanelContextProvider value={context as PanelContext}>
        {getComponent(data, seriesType, { animation: { enabled: false }, ...options }, undefined, { eventBus }, family)}
      </PanelContextProvider>
    );
    const { container, rerender, unmount } = render(ui(frames));
    const chart = getChart(container).chart!;
    await waitForFinished(chart);
    const refresh = async (data: DataFrame[]) => {
      rerender(ui(data));
      await act(settle);
    };
    rendered.push({ chart, container, refresh, unmount });
  }
  return { panels: rendered, published };
};

interface StateEl {
  type?: string;
  hoverState?: number;
  style?: { lineWidth?: number };
  traverse?: (visit: (el: StateEl) => void) => void;
}
interface SeriesData {
  eachItemGraphicEl: (visit: (el: StateEl) => void) => void;
  getLayout: (key: string) => ArrayLike<number>;
  getItemLayout: (index: number) => { x: number; y: number; width: number; height: number };
}
interface SeriesModel {
  name: string;
  getData: () => SeriesData;
}
const modelOf = (chart: EChartsType) =>
  (
    chart as unknown as {
      getModel: () => {
        eachSeries: (visit: (series: SeriesModel) => void) => void;
        getSeriesByName: (name: string) => SeriesModel[];
      };
    }
  ).getModel();

const DIMMED = 1;
const EMPHASIS = 2;

const hoverStateOf = (mark: StateEl) => {
  let state = mark.hoverState ?? 0;
  mark.traverse?.(({ hoverState = 0 }) => {
    state = Math.max(state, hoverState);
  });
  return state;
};

const markStatesOf = (series: SeriesModel) => {
  const states: number[] = [];
  series.getData().eachItemGraphicEl((mark) => states.push(hoverStateOf(mark)));
  return states;
};
const markStates = (chart: EChartsType, name: string) => markStatesOf(modelOf(chart).getSeriesByName(name)[0]);

const allMarkStates = (chart: EChartsType) => {
  const states: number[] = [];
  modelOf(chart).eachSeries((series) => states.push(...markStatesOf(series)));
  return states;
};

const emphasisedSeries = (chart: EChartsType) => {
  const names: string[] = [];
  modelOf(chart).eachSeries((series) => {
    if (markStatesOf(series).includes(EMPHASIS)) {
      names.push(series.name);
    }
  });
  return names;
};

const lineWidths = (chart: EChartsType) => {
  chart.getZr().flush();
  const widths: Array<number | undefined> = [];
  chart.getZr().storage.traverse((el) => {
    const { type, style } = el as unknown as StateEl;
    if (type === 'ec-polyline') {
      widths.push(style?.lineWidth);
    }
  });
  return widths;
};

const pointOf = (chart: EChartsType, name: string, index: number): [number, number] => {
  const points = modelOf(chart).getSeriesByName(name)[0].getData().getLayout('points');
  return [points[index * 2], points[index * 2 + 1]];
};
const topOfBar = (chart: EChartsType, name: string, index: number): [number, number] => {
  const { x, y, width, height } = modelOf(chart).getSeriesByName(name)[0].getData().getItemLayout(index);
  return [x + width / 2, Math.min(y, y + height) + 2];
};
const outlierOf = (chart: EChartsType): [number, number] => {
  const [x, y] = modelOf(chart).getSeriesByName('Outlier')[0].getData().getItemLayout(0) as unknown as [number, number];
  return [x, y];
};
const tap = async (chart: EChartsType, [clientX, clientY]: [number, number]) => {
  const point = { clientX, clientY, identifier: 0 };
  const touch = (type: string, touches: object[]) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches, changedTouches: [point] });
  await act(async () => {
    chart.getDom().dispatchEvent(touch('touchstart', [point]));
    chart.getDom().dispatchEvent(touch('touchend', []));
    await settle();
  });
};
const onLegendRow = (type: 'mouseOver' | 'mouseOut') => async (container: HTMLElement, label: string) => {
  await act(async () => {
    fireEvent[type](within(container).getByText(label, { selector: 'button' }));
    await settle();
  });
};
const hoverLegendRow = onLegendRow('mouseOver');
const leaveLegendRow = onLegendRow('mouseOut');
const below = ([x, y]: [number, number], distance: number): [number, number] => [x, y + distance];
const crosshair = (container: HTMLElement) => within(container).getByTestId('cursor-sync-line');

describe('series hover between panels', () => {
  it.each([DashboardCursorSync.Crosshair, DashboardCursorSync.Tooltip])(
    'emphasises the series of the hovered line in the other panel until the pointer leaves the line (setting %s)',
    async (sync) => {
      const { panels, published } = await renderDashboard(sync, [linePanel, barPanel]);
      const [line, bars] = panels;
      const point = pointOf(line.chart, 'api', 1);
      await dispatch(line.chart, 'mousemove', ...point);
      expect(emphasisedSeries(bars.chart)).toEqual(['api']);

      await dispatch(line.chart, 'mousemove', ...below(point, 60));
      expect(emphasisedSeries(bars.chart)).toEqual([]);
      expect(published).toEqual(['hover api', 'clear api']);
    }
  );

  it('shares nothing with the Default setting', async () => {
    const { panels, published } = await renderDashboard(DashboardCursorSync.Off, [linePanel, barPanel]);
    const [line, bars] = panels;
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'api', 1));
    expect(emphasisedSeries(bars.chart)).toEqual([]);
    await dispatch(line.chart, 'mouseout', 1, 1);
    expect(published).toEqual([]);

    expect(emphasisedSeries(line.chart)).toEqual([]);
    await hoverLegendRow(line.container, 'api');
    expect(published).toEqual(['hover api']);
    expect(emphasisedSeries(line.chart)).toEqual(['api']);
    expect(emphasisedSeries(bars.chart)).toEqual([]);
  });

  it.each<[string, TestPanel]>([
    ['line', linePanel],
    ['scatter', { frames: [apiAndDb], seriesType: 'scatter' }],
    ['category bar', { frames: [categories], seriesType: 'bar' }],
    ['histogram', { frames: [apiAndDb], seriesType: 'bar', options: { seriesType: 'histogram' } }],
  ])('emphasises the series of a hovered bar in a %s panel', async (_, receiver) => {
    const { panels } = await renderDashboard(DashboardCursorSync.Crosshair, [barPanel, receiver]);
    const [bars, other] = panels;
    await dispatch(bars.chart, 'mousemove', ...topOfBar(bars.chart, 'api', 1));
    expect(emphasisedSeries(other.chart)).toEqual(['api']);

    await dispatch(bars.chart, 'mouseout', 1, 1);
    expect(emphasisedSeries(other.chart)).toEqual([]);
  });

  it.each([
    ['time', dense],
    ['category', denseCategories],
  ])('draws the line of the hovered series wider when the line has no symbols (%s axis)', async (_, frame) => {
    const { panels } = await renderDashboard(DashboardCursorSync.Crosshair, [
      linePanel,
      { frames: [frame], seriesType: 'line' },
    ]);
    const [line, other] = panels;
    expect(emphasisedSeries(other.chart)).toEqual([]);
    const [api, db] = lineWidths(other.chart);
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'api', 1));
    expect(lineWidths(other.chart)).toEqual([api! + 1, db]);

    await dispatch(line.chart, 'mouseout', 1, 1);
    expect(lineWidths(other.chart)).toEqual([api, db]);
  });

  it('keeps the crosshair of the other panel when the pointer leaves the line and stays on the plot', async () => {
    const { panels } = await renderDashboard(DashboardCursorSync.Crosshair, [linePanel, barPanel]);
    const [line, bars] = panels;
    const point = pointOf(line.chart, 'api', 1);
    await dispatch(line.chart, 'mousemove', ...point);
    await dispatch(line.chart, 'mousemove', ...below(point, 60));
    expect(emphasisedSeries(bars.chart)).toEqual([]);
    expect(crosshair(bars.container).style.display).toBe('block');

    await dispatch(line.chart, 'mouseout', 1, 1);
    expect(crosshair(bars.container).style.display).toBe('none');
  });

  it('emphasises the node of that name in a relations panel, and the series of a hovered node row', async () => {
    const nodeSeries = timeFrame({ a: [80, 70, 80], b: [20, 30, 20] });
    const { panels } = await renderDashboard(DashboardCursorSync.Crosshair, [
      { frames: [nodeSeries], seriesType: 'line' },
      graphPanel,
    ]);
    const [line, graph] = panels;
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'a', 1));
    expect(emphasisedSeries(graph.chart)).toHaveLength(1);
    await dispatch(line.chart, 'mouseout', 1, 1);
    expect(emphasisedSeries(graph.chart)).toEqual([]);

    await hoverLegendRow(graph.container, 'b');
    expect(emphasisedSeries(line.chart)).toEqual(['b']);
  });

  it('does nothing for a name that the other panel does not have', async () => {
    const { panels, published } = await renderDashboard(DashboardCursorSync.Crosshair, [
      linePanel,
      { frames: [timeFrame({ cache: [1, 2, 3] })], seriesType: 'line' },
    ]);
    const [line, other] = panels;
    const dispatchAction = jest.spyOn(other.chart, 'dispatchAction');
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'api', 1));
    await dispatch(line.chart, 'mouseout', 1, 1);

    expect(published).toEqual(['hover api', 'clear api']);
    expect(dispatchAction).not.toHaveBeenCalled();
  });

  it('does not emphasise its whole series on a hover of its own line', async () => {
    const { panels } = await renderDashboard(DashboardCursorSync.Crosshair, [linePanel]);
    const [{ chart }] = panels;
    await dispatch(chart, 'mousemove', ...pointOf(chart, 'api', 1));

    expect(markStates(chart, 'api').filter((state) => state === EMPHASIS)).toHaveLength(1);
  });

  it('emphasises the series again after new data', async () => {
    const { panels } = await renderDashboard(DashboardCursorSync.Crosshair, [linePanel, barPanel]);
    const [line, bars] = panels;
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'api', 1));
    await bars.refresh([timeFrame({ db: [20, 30, 20, 30], api: [80, 70, 80, 70] })]);
    expect(emphasisedSeries(bars.chart)).toEqual(['api']);
    expect(markStates(bars.chart, 'api')).toEqual([EMPHASIS, EMPHASIS, EMPHASIS, EMPHASIS]);

    await dispatch(line.chart, 'mouseout', 1, 1);
    expect(emphasisedSeries(bars.chart)).toEqual([]);
  });

  it.each<[string, TestPanel, DataFrame[], number[]]>([
    ['graph', graphPanel, graphFrames(), [DIMMED, EMPHASIS]],
    ['radar', radarPanel, rows('a', 'b', 'c'), [DIMMED, EMPHASIS]],
    ['radar that loses the hovered row', radarPanel, rows('b', 'c'), []],
  ])('leaves no dimmed mark after a hover with new data in a %s', async (_, receiver, newData, states) => {
    const { panels } = await renderDashboard(DashboardCursorSync.Crosshair, [
      { frames: [timeFrame({ a: [80, 70, 80], b: [20, 30, 20] })], seriesType: 'line' },
      receiver,
    ]);
    const [line, other] = panels;
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'a', 1));
    expect(allMarkStates(other.chart)).toEqual(expect.arrayContaining([DIMMED, EMPHASIS]));
    await other.refresh(newData);
    expect(allMarkStates(other.chart)).toEqual(expect.arrayContaining(states));

    await dispatch(line.chart, 'mouseout', 1, 1);
    expect(allMarkStates(other.chart).filter(Boolean)).toEqual([]);
  });

  it('ends the emphasis of its own line when the pointer leaves after new data', async () => {
    const { panels } = await renderDashboard(DashboardCursorSync.Off, [linePanel]);
    const [{ chart, refresh }] = panels;
    const idle = lineWidths(chart);
    await dispatch(chart, 'mousemove', ...below(pointOf(chart, 'api', 1), 12));
    await refresh([timeFrame({ api: [80, 70, 80], db: [20, 30, 20] })]);
    expect(lineWidths(chart)).not.toEqual(idle);
    await dispatch(chart, 'mouseout', 1, 1);

    expect(lineWidths(chart)).toEqual(idle);
  });

  it('keeps its own line wide while the tooltip shows a point of it, also when the pointer leaves the line', async () => {
    const { panels } = await renderDashboard(DashboardCursorSync.Off, [{ frames: [dense], seriesType: 'line' }]);
    const [{ chart }] = panels;
    const [api, db] = lineWidths(chart);
    const point = pointOf(chart, 'api', 400);
    for (const distance of [12, 0, 12]) {
      await dispatch(chart, 'mousemove', ...below(point, distance));
      expect(tooltipText()).toContain('api');
      expect(lineWidths(chart)).toEqual([api! + 1, db]);
    }
  });

  it('keeps the series of a pinned tooltip until the tooltip is dismissed', async () => {
    const { panels, published } = await renderDashboard(DashboardCursorSync.Crosshair, [linePanel, barPanel]);
    const [line, bars] = panels;
    const point = pointOf(line.chart, 'api', 1);
    await dispatch(line.chart, 'mousemove', ...point);
    await clickAt(line.chart, ...point);
    expect(tooltipText()).toContain('api');
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'db', 1));
    await dispatch(line.chart, 'mouseout', 1, 1);
    expect(emphasisedSeries(bars.chart)).toEqual(['api']);

    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
      await settle();
    });
    expect(emphasisedSeries(bars.chart)).toEqual([]);
    expect(published).toEqual(['hover api', 'clear api']);
  });

  it.each([
    ['the series is hovered in another panel', 'other'],
    ['the legend row of the panel is hovered', 'legend'],
  ])('keeps the marker of a pinned point after %s', async (_, source) => {
    const { panels } = await renderDashboard(DashboardCursorSync.Crosshair, [linePanel, barPanel]);
    const [line, bars] = panels;
    const point = pointOf(line.chart, 'api', 1);
    await dispatch(line.chart, 'mousemove', ...point);
    await clickAt(line.chart, ...point);
    await dispatch(line.chart, 'mouseout', 1, 1);
    const pinned = { marks: markStates(line.chart, 'api'), widths: lineWidths(line.chart) };
    expect(pinned.marks.filter((state) => state === EMPHASIS)).toHaveLength(1);

    if (source === 'other') {
      await dispatch(bars.chart, 'mousemove', ...topOfBar(bars.chart, 'api', 1));
    } else {
      await hoverLegendRow(line.container, 'api');
    }
    expect(markStates(line.chart, 'api')).toEqual([EMPHASIS, EMPHASIS, EMPHASIS]);
    if (source === 'other') {
      await dispatch(bars.chart, 'mouseout', 1, 1);
    } else {
      await leaveLegendRow(line.container, 'api');
    }

    expect(tooltipText()).toContain('api');
    expect({ marks: markStates(line.chart, 'api'), widths: lineWidths(line.chart) }).toEqual(pinned);
  });

  it('publishes no series for a tap, because a touch has no leave', async () => {
    const { panels, published } = await renderDashboard(DashboardCursorSync.Crosshair, [linePanel, barPanel]);
    const [line, bars] = panels;
    await tap(line.chart, pointOf(line.chart, 'api', 1));

    expect(tooltipText()).toContain('api');
    expect(published).toEqual([]);
    expect(emphasisedSeries(bars.chart)).toEqual([]);

    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
      await settle();
    });
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'db', 1));
    expect(published).toEqual(['hover db']);
  });

  it('publishes a clear when the hovered panel goes away', async () => {
    const { panels, published } = await renderDashboard(DashboardCursorSync.Crosshair, [linePanel, barPanel]);
    const [line, bars] = panels;
    await dispatch(line.chart, 'mousemove', ...pointOf(line.chart, 'api', 1));
    act(() => line.unmount());

    expect(published).toEqual(['hover api', 'clear api']);
    expect(emphasisedSeries(bars.chart)).toEqual([]);
  });

  it('publishes nothing for a mark with no legend item', async () => {
    const { panels, published } = await renderDashboard(DashboardCursorSync.Crosshair, [
      { frames: [rawBoxplot], seriesType: 'boxplot' },
    ]);
    const [{ chart }] = panels;
    const [x, y] = outlierOf(chart);
    await dispatch(chart, 'mousemove', x, y);

    expect(tooltipText()).toContain('Outlier');
    expect(published).toEqual([]);
  });
});
