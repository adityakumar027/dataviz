import { type DataFrame, FieldType, type PanelProps, toDataFrame } from '@grafana/data';
import { render, waitFor } from '@testing-library/react';
import { type SeriesType } from 'editor/types';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { AXIS_ZLEVEL, getChart, SERIES_ZLEVEL } from 'test/canvas';
import { leRowsFrame } from 'test/heatmapCanvas';
import { defaultTimeRange, getAxisCanvasEvents, getComponent } from 'test/panel';
import { logVolumeFrame } from 'test/streamCanvas';
import { stringsFrame } from 'test/timelineCanvas';
import { type PanelOptions } from 'types';

// Regression #1148: after a panel resize with no new data, the axis labels are the labels of a panel that opens at the new size.

const SMALL = { width: 300, height: 120 };
const LARGE = { width: 1200, height: 600 };

const from = defaultTimeRange.from.valueOf();
const lineFrame = toDataFrame({
  fields: [
    { name: 'time', type: FieldType.time, values: [0, 1, 2, 3].map((hour) => from + hour * 3_600_000) },
    { name: 'cpu', type: FieldType.number, values: [3, 41, 78, 97] },
  ],
});
const samplesFrame = toDataFrame({
  fields: [{ name: 'latency', type: FieldType.number, values: Array.from({ length: 60 }, (_, i) => i) }],
});

type Case = [
  name: string,
  frame: DataFrame,
  seriesType: SeriesType,
  family: ChartFamily,
  extra?: Partial<PanelOptions>,
];
const cases: Case[] = [
  ['line', lineFrame, 'line', 'cartesian'],
  ['log heatmap', leRowsFrame, 'heatmap', 'heatmap', { rowsFrame: { yBucketScale: { type: 'log', log: 2 } } }],
  ['histogram', samplesFrame, 'bar', 'cartesian', { seriesType: 'histogram', bucketSize: 1 }],
  ['stream', logVolumeFrame, 'themeRiver', 'stream'],
  ['stream bubble', logVolumeFrame, 'themeRiver', 'stream', { streamChartType: 'bubble' }],
  ['state timeline', stringsFrame(), 'custom', 'timeline'],
  ['status history', stringsFrame(), 'custom', 'status-history'],
];

/** The text and the position of each axis label. */
const readLabels = async (container: HTMLElement) => {
  const { axisEvents, defaultEvents } = await getAxisCanvasEvents(container);
  return [...axisEvents, ...defaultEvents]
    .filter(({ type }) => type === 'fillText')
    .map(({ props, transform }) => ({ text: props.text, x: transform[4], y: transform[5] }));
};

describe.each(cases)('%s', (_name, frame, seriesType, family, extra) => {
  const options: Partial<PanelOptions> = {
    zLevel: { series: SERIES_ZLEVEL, axis: AXIS_ZLEVEL },
    animation: { enabled: false },
    editorMode: 'advanced',
    ...extra,
  };
  const panel = (size: Partial<PanelProps<PanelOptions>>) =>
    getComponent([frame], seriesType, options, undefined, size, family);

  it.each([
    ['larger', SMALL, LARGE],
    ['smaller', LARGE, SMALL],
  ])('draws the axis labels of the new size after a resize to a %s panel', async (_direction, start, end) => {
    const opened = await readLabels(render(panel(end)).container);

    const first = panel(start);
    const { container, rerender } = render(first);
    const { chart } = getChart(container);
    const before = await readLabels(container);
    // The same props with a new size: the panel gets no new data.
    rerender(panel({ ...first.props.children.props, ...end }));
    await waitFor(() => expect(chart!.getWidth()).toBe(end.width));

    expect(before).not.toHaveLength(opened.length);
    expect(await readLabels(container)).toEqual(opened);
  });
});
