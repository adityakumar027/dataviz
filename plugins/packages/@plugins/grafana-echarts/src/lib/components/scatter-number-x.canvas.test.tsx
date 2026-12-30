import { FieldType, toDataFrame } from '@grafana/data';
import { render } from '@testing-library/react';
import { normalizeCanvasEvents, SERIES_ZLEVEL } from 'test/canvas';
import { getCanvasEvents, getComponent, height, width } from 'test/panel';

// Canvas baseline of a scatter panel with no time field (issue #1065). The first number field is X, on a
// number x axis: the points are at the distances of the X values, not at equal steps.

describe('scatter on a number x axis', () => {
  it('draws the second number field against the first, with number spacing on x', async () => {
    const frame = toDataFrame({
      fields: [
        { name: 'duration', type: FieldType.number, values: [1, 2, 10, 20], config: { unit: 'ms' } },
        { name: 'size', type: FieldType.number, values: [5, 8, 30, 20] },
      ],
    });
    const { container } = render(
      getComponent([frame], 'scatter', {
        zLevel: { series: SERIES_ZLEVEL },
        animation: { enabled: false },
        editorMode: 'advanced',
      })
    );
    const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  // Core XY chart field settings (#1066). The X values are not in order: a line connects the points in row order.
  it.each([
    ['square points with a wide stroke', { pointShape: 'square', pointStrokeWidth: 4, fillOpacity: 20 }],
    ['a dashed line with no points', { show: 'lines', lineWidth: 5, lineStyle: { fill: 'dash', dash: [10, 10] } }],
    ['a line and its points', { show: 'points+lines' }],
  ])('draws %s', async (_name, custom) => {
    const frame = toDataFrame({
      fields: [
        { name: 'duration', type: FieldType.number, values: [10, 1, 20, 2] },
        { name: 'size', type: FieldType.number, values: [30, 5, 20, 8], config: { custom } },
      ],
    });
    const { container } = render(
      getComponent([frame], 'scatter', { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false } })
    );
    const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  // Core XY chart "Series mapping" (#525). Auto draws the same frame on a time axis.
  it('draws the X and Y fields of each series of the Manual mapping, not the time field', async () => {
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1783140694497, 1783140754497, 1783140814497] },
        { name: 'size', type: FieldType.number, values: [5, 30, 20] },
        { name: 'duration', type: FieldType.number, values: [1, 10, 20] },
        { name: 'count', type: FieldType.number, values: [12, 9, 22] },
      ],
    });
    const series = ['size', 'count'].map((y) => ({
      frame: { matcher: { id: 'byIndex', options: 0 } },
      x: { matcher: { id: 'byName', options: 'duration' } },
      y: { matcher: { id: 'byName', options: y } },
    }));
    const { container } = render(
      getComponent([frame], 'scatter', {
        zLevel: { series: SERIES_ZLEVEL },
        animation: { enabled: false },
        mapping: 'manual',
        series,
      })
    );
    const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });
});

// Bars on a number x axis (issue #1175): the bar is a field override on a scatter panel, which is the only way a
// bar reaches a number x axis. The bands of the axis come from the X values of every series, in sorted order, and
// a bar label is sized from them, so these baselines record the labels the axis leaves room for.
describe('bars on a number x axis', () => {
  const barFrame = (xs: Array<number | null>, values: number[], extra?: Record<string, unknown>) =>
    toDataFrame({
      fields: [
        { name: 'x', type: FieldType.number, values: xs },
        {
          name: 'v',
          type: FieldType.number,
          values,
          config: { custom: { seriesType: 'bar', ...extra } },
        },
      ],
    });

  const chart = (frames: Array<ReturnType<typeof barFrame>>, panelWidth?: number) =>
    getComponent(
      frames,
      'scatter',
      { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false }, editorMode: 'advanced', showValues: 'auto' },
      undefined,
      panelWidth == null ? undefined : { width: panelWidth }
    );

  it('draws bars on sorted rows', async () => {
    const { container } = render(chart([barFrame([1, 2, 3, 4], [10, 20, 30, 40])]));
    const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('draws bars on rows in mixed order', async () => {
    const { container } = render(chart([barFrame([1, 11, 2, 12, 3], [10, 20, 30, 40, 50])]));
    const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('draws bars next to a series with a wider X range', async () => {
    const wider = toDataFrame({
      fields: [
        { name: 'x', type: FieldType.number, values: [0, 500, 1000] },
        { name: 'w', type: FieldType.number, values: [5, 8, 3] },
      ],
    });
    const { container } = render(chart([barFrame([1, 2, 3], [10, 20, 30]), wider]));
    const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('draws two bars in a narrow panel', async () => {
    const { container } = render(chart([barFrame([3, 4], [1234567890123, 1234567890124])], 160));
    const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('draws bars with one empty X cell', async () => {
    const { container } = render(chart([barFrame([1000, null, 1002], [10, 20, 30])]));
    const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });
});
