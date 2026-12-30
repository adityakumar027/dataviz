import { DataTopic, type Field, type FieldConfigSource, FieldMatcherID, FieldType, toDataFrame } from '@grafana/data';
import { ScaleDistribution, SortOrder, StackingMode, TooltipDisplayMode } from '@grafana/schema';
import { screen } from '@testing-library/react';
import { type EChartsType } from 'echarts';
import { EXEMPLAR_SERIES_ID } from 'lib/echarts/options/exemplarMarkers';
import { SERIES_ZLEVEL } from 'test/canvas';
import {
  clickAt,
  dispatch,
  renderTooltipPanel,
  type TooltipPanelArgs,
  tooltipEl,
  tooltipText,
} from 'test/tooltipPointer';

// Claims about the exemplar markers of the time axis, as core Time series `ExemplarsPlugin`: the drawn diamonds, and
// the tooltip with zrender's real pointer pipeline (see `test/tooltipPointer.tsx`).

const START = 1783137094497;
const MINUTE = 60_000;
const times = [0, 10, 20, 30].map((minutes) => START + minutes * MINUTE);

/** A query result with one series, as Prometheus gives it. */
const seriesFrame = (job: string, values: number[], config: Field['config'] = {}) =>
  toDataFrame({
    fields: [
      { name: 'Time', type: FieldType.time, values: times },
      { name: job, type: FieldType.number, values, labels: { job }, config },
    ],
  });
const api = seriesFrame('api', [10, 20, 30, 40], { color: { mode: 'fixed', fixedColor: '#0000ff' } });
const web = seriesFrame('web', [40, 30, 20, 10], { color: { mode: 'fixed', fixedColor: '#00ff00' } });

type Exemplar = { minutes: number; value: number; job: string; trace: string };
const exemplarFrame = (rows: Exemplar[]) =>
  toDataFrame({
    name: 'exemplar',
    meta: { dataTopic: DataTopic.Annotations, custom: { resultType: 'exemplar' } },
    fields: [
      { name: 'Time', type: FieldType.time, values: rows.map(({ minutes }) => START + minutes * MINUTE) },
      { name: 'Value', type: FieldType.number, values: rows.map(({ value }) => value) },
      { name: 'job', type: FieldType.string, values: rows.map(({ job }) => job) },
      {
        name: 'traceID',
        type: FieldType.string,
        values: rows.map(({ trace }) => trace),
        config: { links: [{ title: 'Open trace', url: 'https://traces.example' }] },
      },
    ],
  });

// The exemplar of `api` is 5 px or less from its line at the second point: the hover of the line is there too.
const onLine: Exemplar = { minutes: 10, value: 20, job: 'api', trace: 'a1' };
const exemplars = exemplarFrame([onLine, { minutes: 25, value: 33, job: 'web', trace: 'b2' }]);

const renderPanel = ({
  mode = TooltipDisplayMode.Single,
  ...args
}: Partial<TooltipPanelArgs> & { mode?: TooltipDisplayMode } = {}) =>
  renderTooltipPanel({
    frames: [api, web],
    seriesType: 'line',
    family: 'cartesian',
    annotations: [exemplars],
    ...args,
    options: {
      zLevel: { series: SERIES_ZLEVEL },
      animation: { enabled: false },
      editorMode: 'advanced',
      tooltip: { mode, sort: SortOrder.None },
      ...args.options,
    },
  });

interface Diamond {
  x: number;
  y: number;
  fill: string;
}

/** The center and the color of each drawn diamond, read off the chart. */
const diamonds = (chart: EChartsType): Diamond[] => {
  // `getOption()` types each component as `unknown`.
  const series = chart.getOption().series as Array<{ id?: string }>;
  const seriesIndex = series.findIndex(({ id }) => id === EXEMPLAR_SERIES_ID);
  if (seriesIndex === -1) {
    return [];
  }
  // ECharts' model internals are not part of the public typings; see `markPoint` in `test/tooltipPointer.tsx`.
  type Polygon = { shape: { points: number[][] }; style: { fill: string } };
  const model = chart as unknown as {
    getModel: () => {
      getSeriesByIndex: (index: number) => {
        getData: () => {
          count: () => number;
          getItemGraphicEl: (i: number) => { childAt: (i: number) => Polygon } | undefined;
        };
      };
    };
  };
  const data = model.getModel().getSeriesByIndex(seriesIndex).getData();
  return Array.from({ length: data.count() }, (_, i) => data.getItemGraphicEl(i)?.childAt(1))
    .filter((polygon) => polygon != null)
    .map(({ shape: { points }, style }) => ({ x: points[0][0], y: points[1][1], fill: style.fill }));
};

const pixel = (chart: EChartsType, minutes: number, value: number) => {
  const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [START + minutes * MINUTE, value]);
  return { x: expect.closeTo(x, 4), y: expect.closeTo(y, 4) };
};

describe('cartesian exemplar markers', () => {
  it('draws the exemplars of each query at their time and value, in the color of the series with their labels', async () => {
    const second = exemplarFrame([{ minutes: 5, value: 15, job: 'other', trace: 'c3' }]);
    const chart = await renderPanel({ annotations: [exemplars, second] });
    expect(diamonds(chart)).toEqual([
      { ...pixel(chart, 10, 20), fill: '#0000ff' },
      { ...pixel(chart, 25, 33), fill: '#00ff00' },
      // No series has the label, so the marker has the color of the first series.
      { ...pixel(chart, 5, 15), fill: '#0000ff' },
    ]);
  });

  it('puts a value out of the Y range at the edge of the plot, keeps the Y axis, and drops a time out of the range', async () => {
    const plain = await renderPanel({ annotations: [] });
    const yOf40 = plain.convertToPixel({ yAxisIndex: 0 }, 40);
    const chart = await renderPanel({
      annotations: [
        exemplarFrame([
          { ...onLine, value: 1e6 },
          { ...onLine, value: -1e6 },
          { ...onLine, minutes: -1e6 },
        ]),
      ],
    });
    expect(chart.convertToPixel({ yAxisIndex: 0 }, 40)).toBe(yOf40);
    const [top, bottom, ...rest] = diamonds(chart);
    expect(rest).toEqual([]);
    // 1 px in the plot from each edge, and not 1 px out of it.
    const inPlot = (y: number) => chart.containPixel({ gridIndex: 0 }, [top.x, y]);
    expect([inPlot(top.y + 1), inPlot(top.y - 1)]).toEqual([true, false]);
    expect([inPlot(bottom.y - 1), inPlot(bottom.y + 1)]).toEqual([true, false]);
  });

  it.each([ScaleDistribution.Log, ScaleDistribution.Symlog])('follows a %s Y axis', async (type) => {
    const frame = seriesFrame('api', [1, 10, 100, 1000], { custom: { scaleDistribution: { type, log: 10 } } });
    const chart = await renderPanel({
      frames: [frame],
      annotations: [
        exemplarFrame([
          { ...onLine, value: 10 },
          { ...onLine, value: -5 },
        ]),
      ],
    });
    const [onPoint, negative] = diamonds(chart);
    // The value of the second point of the line, so the marker is on that point.
    const series = chart.getOption().series as Array<{ data: number[][] }>;
    const [x, y] = chart.convertToPixel({ seriesIndex: 0 }, series[0].data[1]);
    expect(onPoint).toMatchObject({ x: expect.closeTo(x, 4), y: expect.closeTo(y, 4) });
    expect(negative.y).toBeGreaterThan(onPoint.y);
    expect(chart.containPixel({ gridIndex: 0 }, [negative.x, negative.y - 1])).toBe(true);
  });

  /** The field config of a legend click that hides the series with this display name. */
  const hide = (name: string): FieldConfigSource => ({
    defaults: {},
    overrides: [
      {
        matcher: { id: FieldMatcherID.byName, options: name },
        properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
      },
    ],
  });

  it.each([StackingMode.None, StackingMode.Normal])(
    'shows only the exemplars of the drawn series when the legend hides one, with stacking %s',
    async (stacking) => {
      const chart = await renderPanel({ options: { stacking }, fieldConfig: hide('api api') });
      expect(diamonds(chart)).toEqual([expect.objectContaining({ fill: '#00ff00' })]);
    }
  );

  describe('two queries with the same labels', () => {
    const color = (fixedColor: string) => ({ color: { mode: 'fixed', fixedColor } });
    const labels = { job: 'api' };
    const time = { name: 'Time', type: FieldType.time, values: times };
    const p50 = { name: 'p50', type: FieldType.number, values: [10, 20, 30, 40], labels, config: color('#0000ff') };
    const p95 = { name: 'p95', type: FieldType.number, values: [40, 30, 20, 10], labels, config: color('#00ff00') };
    const queries = {
      frames: [toDataFrame({ refId: 'A', fields: [time, p50] }), toDataFrame({ refId: 'B', fields: [time, p95] })],
      annotations: [
        { ...exemplarFrame([onLine]), refId: 'A' },
        { ...exemplarFrame([{ ...onLine, minutes: 25, value: 33 }]), refId: 'B' },
      ],
    };

    it('gives each exemplar the color of the series of its query', async () => {
      const chart = await renderPanel(queries);
      expect(diamonds(chart)).toEqual([
        { ...pixel(chart, 10, 20), fill: '#0000ff' },
        { ...pixel(chart, 25, 33), fill: '#00ff00' },
      ]);
    });

    it.each([StackingMode.None, StackingMode.Normal])(
      'hides the exemplars of a query when the legend hides its series, with stacking %s',
      async (stacking) => {
        const chart = await renderPanel({ ...queries, options: { stacking }, fieldConfig: hide('p50 api') });
        expect(diamonds(chart)).toEqual([{ ...pixel(chart, 25, 33), fill: '#00ff00' }]);
      }
    );

    // A transformation, for example Merge, gives its frame a new refId, so no series has the refId of an exemplar.
    it('compares only the labels when no series has the refId of the query', async () => {
      const frames = [toDataFrame({ refId: 'merge-A-B', fields: [time, p50, p95] })];
      const chart = await renderPanel({ ...queries, frames, fieldConfig: hide('p50 api') });
      expect(diamonds(chart).map(({ fill }) => fill)).toEqual(['#00ff00', '#00ff00']);
    });
  });

  it('draws an exemplar of a candlestick at the nearest candle, and none before the first candle', async () => {
    const ohlc = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: times },
        ...Object.entries({ open: 0, high: 5, low: -3, close: 2 }).map(([name, offset]) => ({
          name,
          type: FieldType.number,
          values: [10, 40, 5, 20].map((value) => value + offset),
          config: { color: { mode: 'fixed', fixedColor: name === 'open' ? '#0000ff' : '#00ff00' } },
        })),
      ],
    });
    const chart = await renderPanel({
      frames: [ohlc],
      seriesType: 'candlestick',
      annotations: [
        exemplarFrame([
          { ...onLine, minutes: 12 },
          { ...onLine, minutes: -5 },
        ]),
      ],
    });
    const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [1, 20]);
    expect(diamonds(chart)).toEqual([{ x: expect.closeTo(x, 4), y: expect.closeTo(y, 4), fill: '#0000ff' }]);
    await dispatch(chart, 'mousemove', x, y);
    expect(tooltipText()).toContain('traceIDa1');
  });

  it('draws none on the number x axis of a scatter', async () => {
    const xy = toDataFrame({
      fields: [
        { name: 'x', type: FieldType.number, values: [1, 2] },
        { name: 'y', type: FieldType.number, values: [3, 4] },
      ],
    });
    expect(diamonds(await renderPanel({ frames: [xy], seriesType: 'scatter' }))).toEqual([]);
  });
});

describe('cartesian exemplar tooltip', () => {
  const hoverFirst = async (chart: EChartsType, dx = 0, dy = 0) => {
    const [{ x, y }] = diamonds(chart);
    await dispatch(chart, 'mousemove', x + dx, y + dy);
    return [x, y];
  };

  // Core renders the markers over the plot in each tooltip mode.
  it.each([TooltipDisplayMode.Single, TooltipDisplayMode.Multi, TooltipDisplayMode.None])(
    'shows the fields and the links of the hovered exemplar in the %s mode',
    async (mode) => {
      const chart = await renderPanel({ mode });
      await hoverFirst(chart);
      expect(tooltipText()).toContain('Exemplar2026-07-04 04:01:34Value20jobapitraceIDa1');
      expect(screen.getByText('Open trace')).toBeInTheDocument();
      // A second move on the same marker keeps it.
      await hoverFirst(chart, 1);
      expect(tooltipText()).toContain('traceIDa1');
    }
  );

  // 28 px under the marker, the nearest point of the line is the same, so that point must show again. A smaller step
  // hits the marker: jsdom is a touch screen for ZRender, which then takes the nearest mark in 22 px.
  it.each([TooltipDisplayMode.Single, TooltipDisplayMode.Multi])(
    'gives the tooltip of the line back when the pointer leaves the marker in the %s mode',
    async (mode) => {
      const chart = await renderPanel({ mode });
      await hoverFirst(chart, 0, 28);
      expect(tooltipText()).toContain('api');
      expect(tooltipText()).not.toContain('Exemplar');
      await hoverFirst(chart);
      expect(tooltipText()).toContain('Exemplar');
      await hoverFirst(chart, 0, 28);
      expect(tooltipText()).toContain('api');
      expect(tooltipText()).not.toContain('Exemplar');
    }
  );

  it.each([TooltipDisplayMode.Single, TooltipDisplayMode.Multi])(
    'pins the exemplar and not the point of the line, and pins the next exemplar on a click, in the %s mode',
    async (mode) => {
      const chart = await renderPanel({ mode });
      const [x, y] = await hoverFirst(chart);
      await clickAt(chart, x, y);
      await dispatch(chart, 'mousemove', x + 60, y + 60);
      expect(tooltipEl()?.querySelector('[aria-label="Close"]')).not.toBeNull();
      expect(tooltipText()).toContain('traceIDa1');

      const next = diamonds(chart)[1];
      await dispatch(chart, 'mousemove', next.x, next.y);
      await clickAt(chart, next.x, next.y);
      expect(tooltipEl()?.querySelector('[aria-label="Close"]')).not.toBeNull();
      expect(tooltipText()).toContain('traceIDb2');
    }
  );
});
