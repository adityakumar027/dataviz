import { type DataFrame, FieldType, outerJoinDataFrames, toDataFrame } from '@grafana/data';
import { SortOrder, StackingMode, TooltipDisplayMode } from '@grafana/schema';
import { type EChartsType } from 'echarts';
import { type SeriesType } from 'editor/types';
import { defaultTimeRange } from 'test/panel';
import { clickAt, dispatch, renderTooltipPanel, tooltipEl, tooltipText } from 'test/tooltipPointer';

// The All tooltip of the cartesian panel at the pointer. The rows are those of core Time series
// (https://github.com/grafana/dataviz/issues/1050). See `synced.test.ts` for the choice of the points.

const MINUTE = 60_000;
const from = defaultTimeRange.from.valueOf();

const frame = (name: string, minutes: number[], values: Array<number | null>): DataFrame =>
  toDataFrame({
    fields: [
      { name: 'time', type: FieldType.time, values: minutes.map((minute) => from + minute * MINUTE) },
      { name, type: FieldType.number, values },
    ],
  });

const dense = frame('dense', [0, 10, 20, 30, 40, 50, 60], [20, 21, 23, 27, 31, 36, 42]);
const sparse = frame('sparse', [0, 60], [50, 60]);

const renderPanel = (
  frames: DataFrame[],
  seriesType: SeriesType = 'line',
  mode = TooltipDisplayMode.Multi,
  stacking = StackingMode.None
) =>
  renderTooltipPanel({
    frames,
    seriesType,
    family: 'cartesian',
    options: { animation: { enabled: false }, stacking, tooltip: { mode, sort: SortOrder.None } },
  });

const pointAt = (chart: EChartsType, minute: number, value: number): [number, number] => {
  const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [from + minute * MINUTE, value]);
  return [x, y];
};

const hover = async (chart: EChartsType, minute: number, value = 30) => {
  await dispatch(chart, 'mousemove', ...pointAt(chart, minute, value));
  return tooltipText();
};

describe('All tooltip', () => {
  it.each<SeriesType>(['line', 'bar', 'scatter'])(
    'lists each %s series at its own nearest point when the time steps differ',
    async (seriesType) => {
      const chart = await renderPanel([dense, sparse], seriesType);

      for (const [minute, denseValue, sparseValue] of [
        [10, 21, 50],
        [32, 27, 50],
        [40, 31, 60],
      ]) {
        const text = await hover(chart, minute);
        expect(text).toContain(`dense${denseValue}`);
        expect(text).toContain(`sparse${sparseValue}`);
      }
    }
  );

  it('finds the points of a frame with the newest row first', async () => {
    const chart = await renderPanel([frame('newest first', [60, 30, 0], [90, 55, 20]), dense]);

    for (const [minute, value] of [
      [2, 20],
      [30, 55],
      [58, 90],
    ]) {
      expect(await hover(chart, minute)).toContain(`newest first${value}`);
    }
  });

  // A join gives `undefined` at a time that a series does not have. Only a `null` is a gap, as in core.
  it('lists each series of one frame from "Join by field" at its own nearest point', async () => {
    const chart = await renderPanel([outerJoinDataFrames({ frames: [dense, sparse] })!]);

    expect(await hover(chart, 10)).toContain('sparse50');
    expect(await hover(chart, 40)).toContain('sparse60');
  });

  it.each<SeriesType>(['line', 'bar'])(
    'leaves a %s series out at a time where only the other series of its stack has a value, as core',
    async (seriesType) => {
      const chart = await renderPanel([dense, sparse], seriesType, TooltipDisplayMode.Multi, StackingMode.Normal);

      // The nearest time is 10. The value of `sparse` at 0 is less than 15 px away.
      expect(await hover(chart, 6)).toContain('dense21');
      expect(tooltipText()).not.toContain('sparse');
      expect(await hover(chart, 60)).toContain('dense42');
      expect(tooltipText()).toContain('sparse60');
    }
  );

  it('lists only the nearest series in Single mode', async () => {
    const chart = await renderPanel([dense, sparse], 'line', TooltipDisplayMode.Single);

    expect(await hover(chart, 10, 21)).toContain('dense21');
    expect(tooltipText()).not.toContain('sparse');
  });

  it('follows the pointer from one side of a null to the other', async () => {
    const chart = await renderPanel([frame('gap', [0, 5, 10], [10, null, 20])]);

    expect(await hover(chart, 4, 15)).toContain('gap10');
    expect(await hover(chart, 6, 15)).toContain('gap20');
  });

  it('shows no tooltip at a null with no value in 15 px', async () => {
    const chart = await renderPanel([frame('gap', [0, 50, 100], [10, null, 20])]);

    expect(await hover(chart, 50, 15)).toBe('');
  });

  it('emphasizes the row of the series next to the pointer', async () => {
    const chart = await renderPanel([dense, sparse]);
    const boldRows = () =>
      Array.from(tooltipEl()?.querySelectorAll<HTMLElement>('*') ?? [])
        .filter((element) => element.children.length === 0 && Number(getComputedStyle(element).fontWeight) >= 500)
        .map((element) => element.textContent);

    await hover(chart, 10, 21);
    expect(boldRows()).toContain('dense');
    expect(boldRows()).not.toContain('sparse');
  });

  it('pins the rows at the pointer on a click on the plot', async () => {
    const chart = await renderPanel([dense, sparse]);
    await hover(chart, 10);
    await clickAt(chart, ...pointAt(chart, 10, 30));

    expect(await hover(chart, 40)).toContain('dense21');
    expect(tooltipText()).toContain('sparse50');
  });
});
