import { type AbsoluteTimeRange, DataFrameType, dateTime, FieldType, type TimeRange, toDataFrame } from '@grafana/data';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type SeriesType } from 'editor/types';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { defaultTimeRange, getComponent } from 'test/panel';
import { type PanelOptions } from 'types';

const HOUR = 3_600_000;
const from = defaultTimeRange.from.valueOf();
const to = defaultTimeRange.to.valueOf();
const before = [from - 5 * HOUR, from - 4 * HOUR, from - 3 * HOUR];
const after = [to + HOUR, to + 2 * HOUR, to + 3 * HOUR];

const frameAt = (times: number[], names = ['a']) =>
  toDataFrame({
    meta: { type: DataFrameType.HeatmapRows },
    fields: [
      { name: 'time', type: FieldType.time, values: times },
      ...names.map((name) => ({ name, type: FieldType.number, values: [1, 2, 3], labels: { le: '1' } })),
    ],
  });

const panel = (
  times: number[],
  seriesType: SeriesType,
  family: ChartFamily,
  props: { timeRange?: TimeRange; onChangeTimeRange?: jest.Mock } = {},
  options: Partial<PanelOptions> = {}
) =>
  getComponent([frameAt(times)], seriesType, { animation: { enabled: false }, ...options }, undefined, props, family);

const button = () => screen.queryByRole('button', { name: 'Zoom to data' });

describe('data outside the time range', () => {
  it.each<[string, SeriesType, ChartFamily, number[], AbsoluteTimeRange]>([
    ['time series', 'line', 'cartesian', before, { from: before[0], to: before[2] }],
    ['bars', 'bar', 'cartesian', after, { from: after[0], to: after[2] }],
    ['boxplot', 'boxplot', 'cartesian', before, { from: before[0], to: before[2] }],
    ['heatmap', 'heatmap', 'heatmap', before, { from: before[0], to: before[2] + HOUR }],
    ['state timeline', 'custom', 'timeline', after, { from: after[0], to: after[2] }],
    ['status history', 'custom', 'status-history', before, { from: before[0], to: before[2] }],
    ['stream', 'themeRiver', 'stream', before, { from: before[0], to: before[2] }],
  ])('%s: shows the message, and the button sets the time range to the data', async (_, type, family, times, range) => {
    const onChangeTimeRange = jest.fn();
    render(panel(times, type, family, { onChangeTimeRange }));

    expect(screen.getByText('Data outside time range')).toBeVisible();
    await userEvent.click(button()!);

    expect(onChangeTimeRange.mock.calls).toEqual([[range]]);
  });

  it('candlestick: the button sets the time range to the candles, not to the values of a second query', async () => {
    const frames = [frameAt(before, ['open', 'high', 'low', 'close']), frameAt([from, from + HOUR, to])];
    const onChangeTimeRange = jest.fn();
    render(getComponent(frames, 'candlestick', { animation: { enabled: false } }, undefined, { onChangeTimeRange }));

    expect(screen.getByText('Data outside time range')).toBeVisible();
    await userEvent.click(button()!);

    expect(onChangeTimeRange.mock.calls).toEqual([[{ from: before[0], to: before[2] }]]);
  });

  it('removes the message when the time range has the data', () => {
    const { rerender } = render(panel(before, 'line', 'cartesian'));
    expect(button()).toBeVisible();

    const timeRange: TimeRange = { from: dateTime(before[0]), to: dateTime(before[2]), raw: { from: '', to: '' } };
    rerender(panel(before, 'line', 'cartesian', { timeRange }));

    expect(screen.queryByText('Data outside time range')).not.toBeInTheDocument();
    expect(button()).not.toBeInTheDocument();
  });

  it('shows no message in a preview', () => {
    const { container } = render(panel(before, 'line', 'cartesian', {}, { isPreview: true }));

    expect(container.querySelector('[_echarts_instance_]')).toBeInTheDocument();
    expect(button()).not.toBeInTheDocument();
  });
});
