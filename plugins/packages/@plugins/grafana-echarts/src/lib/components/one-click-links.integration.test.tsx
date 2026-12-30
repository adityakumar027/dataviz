import { type DataFrame, FieldType, LoadingState, toDataFrame } from '@grafana/data';
import { SortOrder, TooltipDisplayMode } from '@grafana/schema';
import { render, screen, waitFor } from '@testing-library/react';
import { type EChartsType } from 'echarts';
import { type SeriesType } from 'editor/types';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { getChart } from 'test/canvas';
import { applyTestFieldConfig } from 'test/fieldConfig';
import { heatmapCanvasOptions, leRowsFrame, matrixFrame } from 'test/heatmapCanvas';
import { defaultTimeRange, getComponent, waitForFinished } from 'test/panel';
import { stringsFrame, statusGridFrame } from 'test/timelineCanvas';
import { clickAt, dispatch, tooltipText } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';

const { Single, Multi } = TooltipDisplayMode;
const MINUTE = 60_000;

const addLinks = (frame: DataFrame, ordinaryLinks: string[]) => {
  for (const field of frame.fields.filter(({ type }) => type === FieldType.string || type === FieldType.number)) {
    const oneClick = !ordinaryLinks.includes(field.name);
    field.config = { ...field.config, links: [{ title: field.name, url: field.name, oneClick }] };
    field.getLinks = ({ valueRowIndex = 0 }) => {
      const value = String(field.values[valueRowIndex]);
      const href = `/${encodeURIComponent(field.name)}/${value}`;
      return [{ title: `${field.name} ${value}`, href, target: '_blank', origin: field, oneClick }];
    };
  }
};

interface PanelArgs {
  family: ChartFamily;
  mode: TooltipDisplayMode;
  seriesType: SeriesType;
  frames: DataFrame[];
  options?: Partial<PanelOptions>;
  ordinaryLinks?: string[];
}

const getPanel = ({ family, mode, seriesType, frames, options, ordinaryLinks = [] }: PanelArgs) => {
  const series = applyTestFieldConfig(frames).map((frame) => ({
    ...frame,
    fields: frame.fields.map((field) => ({ ...field, values: [...field.values] })),
  }));
  series.forEach((frame) => addLinks(frame, ordinaryLinks));
  const panelOptions = heatmapCanvasOptions({ tooltip: { mode, sort: SortOrder.None }, ...options });
  const data = { state: LoadingState.Done, series, timeRange: defaultTimeRange };
  return { series, panel: getComponent([], seriesType, panelOptions, {}, { data }, family) };
};

const renderPanel = async (args: PanelArgs) => {
  const { series, panel } = getPanel(args);
  const { container, rerender } = render(panel);
  const chart = getChart(container).chart!;
  await waitForFinished(chart);
  return { chart, series, rerender };
};

const [, , thirdRow] = stringsFrame().fields[0].values;
const pointAt = (chart: EChartsType, x: number, y: number) => {
  const [left, top] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [x, y]);
  return [left, top] as const;
};
const laneAt = (chart: EChartsType, lane: number, lanes: number) =>
  pointAt(chart, thirdRow + 5 * MINUTE, (lane + 0.5) / lanes);
const bucketAt = (chart: EChartsType) => pointAt(chart, leRowsFrame.fields[0].values[1] + 30 * MINUTE, 2.5);

const start = defaultTimeRange.from.valueOf();
const linesFrame = toDataFrame({
  fields: [
    { ...leRowsFrame.fields[0], values: [start, ...leRowsFrame.fields[0].values.slice(1)] },
    { name: 'high', type: FieldType.number, values: [7, 8, 9] },
    { name: 'low', type: FieldType.number, values: [1, 2, 3] },
  ],
});
const rateLine = toDataFrame({
  fields: [
    leRowsFrame.fields[0],
    { name: 'rate', type: FieldType.number, values: [1, 2, 3], config: { custom: { seriesType: 'line' } } },
  ],
});

describe('one-click links', () => {
  let opened: string[];
  const recordLink = (event: MouseEvent) => {
    if (event.target instanceof HTMLAnchorElement) {
      opened.push(`${decodeURIComponent(event.target.pathname)} ${event.target.target}`);
      event.preventDefault();
    }
  };
  beforeEach(() => {
    opened = [];
    document.addEventListener('click', recordLink);
  });
  afterEach(() => document.removeEventListener('click', recordLink));

  type Point = (chart: EChartsType) => readonly [number, number];
  type Panel = Omit<PanelArgs, 'mode'>;
  const timeline: Panel = { family: 'timeline', seriesType: 'custom', frames: [stringsFrame()] };
  const history: Panel = { family: 'status-history', seriesType: 'custom', frames: [statusGridFrame()] };
  const heatmap: Panel = { family: 'heatmap', seriesType: 'heatmap', frames: [leRowsFrame] };
  const lines: Panel = { family: 'cartesian', seriesType: 'line', frames: [linesFrame] };
  const lane: Point = (chart) => laneAt(chart, 0, 2);
  const historyLane: Point = (chart) => laneAt(chart, 0, 3);
  const highPoint: Point = (chart) => pointAt(chart, linesFrame.fields[0].values[1], 8);
  const overYAxis: Point = (chart) => pointAt(chart, start - MINUTE, 7);

  const items: Array<[string, PanelArgs, Point, string, string]> = [
    ['State timeline, Single', { ...timeline, mode: Single }, lane, 'server A', 'WARN'],
    ['State timeline, All', { ...timeline, mode: Multi }, lane, 'server A', 'WARN'],
    ['Status history, Single', { ...history, mode: Single }, historyLane, 'api', '65'],
    ['Status history, All', { ...history, mode: Multi }, historyLane, 'api', '65'],
    ['Heatmap, Single', { ...heatmap, mode: Single }, bucketAt, 'b3', '9'],
    ['Heatmap, All', { ...heatmap, mode: Multi }, bucketAt, 'b3', '9'],
    ['Heatmap with a line, All', { ...heatmap, mode: Multi, frames: [leRowsFrame, rateLine] }, bucketAt, 'b3', '9'],
    ['Time series, All', { ...lines, mode: Multi }, highPoint, 'high', '8'],
    ['Time series, a point over the y axis', { ...lines, mode: Single }, overYAxis, 'high', '7'],
    [
      'Heatmap, Matrix layout',
      { ...heatmap, mode: Single, frames: [matrixFrame], options: { heatmapLayout: 'matrix' } },
      (chart) => pointAt(chart, 1, 1),
      'c2',
      '7',
    ],
  ];

  it.each(items)(
    'shows the link of the hovered item, and a click opens it with no pin: %s',
    async (_, args, at, name, value) => {
      const { chart } = await renderPanel(args);
      const [x, y] = at(chart);
      await dispatch(chart, 'mousemove', x, y);
      expect(tooltipText()).toContain(`Click to open ${name} ${value}`);

      await clickAt(chart, x, y);
      expect(opened).toEqual([`/${name}/${value} _blank`]);
      expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    }
  );

  it.each([Single, Multi])(
    'opens the link of the %s tooltip after Grafana empties the frame of the last data',
    async (mode) => {
      const { chart, series } = await renderPanel({ ...timeline, mode });
      const [x, y] = lane(chart);
      await dispatch(chart, 'mousemove', x, y);
      for (const { fields } of series) {
        fields.forEach((field) => (field.values.length = 0));
      }

      await clickAt(chart, x, y);
      expect(tooltipText()).toContain('Click to open server A WARN');
      expect(opened).toEqual(['/server A/WARN _blank']);
    }
  );

  it('opens the link of the new state when a refresh changes the All tooltip under a resting pointer', async () => {
    const { chart, rerender } = await renderPanel({ ...timeline, mode: Multi });
    const [x, y] = lane(chart);
    await dispatch(chart, 'mousemove', x, y);
    expect(tooltipText()).toContain('Click to open server A WARN');

    const next = stringsFrame();
    next.fields[1].values.fill('OK');
    rerender(getPanel({ ...timeline, mode: Multi, frames: [next] }).panel);
    await waitFor(() => expect(tooltipText()).toContain('Click to open server A OK'));

    await clickAt(chart, x, y);
    expect(opened).toEqual(['/server A/OK _blank']);
  });

  it.each([Single, Multi])('pins an item with an ordinary link in the %s tooltip, with that link', async (mode) => {
    const { chart } = await renderPanel({ ...timeline, mode, ordinaryLinks: ['server B'] });
    const [x, y] = pointAt(chart, thirdRow + 25 * MINUTE, 0.75);
    await dispatch(chart, 'mousemove', x, y);
    expect(tooltipText()).toContain('server B');
    expect(tooltipText()).not.toContain('Click to open');

    await clickAt(chart, x, y);
    expect(opened).toEqual([]);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'server B OK' })).toHaveAttribute('href', '/server%20B/OK');
  });

  const bars: Panel = { ...lines, seriesType: 'bar', ordinaryLinks: ['low'] };
  const lowBar: Point = (chart) => pointAt(chart, linesFrame.fields[0].values[2], 0.5);
  const highBar: Point = (chart) => pointAt(chart, linesFrame.fields[0].values[1], 5);
  const laneB: Point = (chart) => pointAt(chart, thirdRow + 25 * MINUTE, 0.75);
  const litShapes = ({ storage }: ReturnType<EChartsType['getZr']>) =>
    storage.getDisplayList().filter(({ currentStates }) => currentStates?.includes('emphasis')).length;

  it.each<[string, PanelArgs, Point, Point, string, string]>([
    ['timeline, Single', { ...timeline, mode: Single, ordinaryLinks: ['server B'] }, laneB, lane, 'server A', 'WARN'],
    ['timeline, All', { ...timeline, mode: Multi, ordinaryLinks: ['server B'] }, laneB, lane, 'server A', 'WARN'],
    ['bars, Single', { ...bars, mode: Single }, lowBar, highBar, 'high', '8'],
    ['bars, All', { ...bars, mode: Multi }, lowBar, highBar, 'high', '8'],
  ])(
    'closes a pin with the first click on a one-click item, and opens the link with the next: %s',
    async (_, args, ordinary, at, name, value) => {
      const { chart } = await renderPanel(args);
      const pinned = ordinary(chart);
      await dispatch(chart, 'mousemove', ...pinned);
      await clickAt(chart, ...pinned);
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

      const [x, y] = at(chart);
      await dispatch(chart, 'mousemove', x, y);
      await clickAt(chart, x, y);
      expect(opened).toEqual([]);
      expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
      expect(tooltipText()).toContain(`Click to open ${name} ${value}`);
      expect(litShapes(chart.getZr())).toBe(1);

      await clickAt(chart, x, y);
      expect(opened).toEqual([`/${name}/${value} _blank`]);

      await dispatch(chart, 'mousemove', ...pinned);
      expect(litShapes(chart.getZr())).toBe(1);
    }
  );

  it('opens no link with the ctrl or cmd click that adds an annotation', async () => {
    const { chart } = await renderPanel({ ...timeline, mode: Single });
    const [x, y] = lane(chart);
    await dispatch(chart, 'mousemove', x, y);
    await clickAt(chart, x, y, { ctrlKey: true });
    await clickAt(chart, x, y, { metaKey: true });
    expect(tooltipText()).toContain('Click to open server A WARN');
    expect(opened).toEqual([]);
  });
});
