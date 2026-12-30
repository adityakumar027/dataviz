import { dateTimeFormat, FieldType, toDataFrame } from '@grafana/data';
import { type EChartsType } from 'echarts';
import { dispatch, renderTooltipPanel, tooltipText } from 'test/tooltipPointer';

const errorFrame = toDataFrame({
  fields: [
    { name: 'time', type: FieldType.time, values: [1783137094497, 1783140694497, 1783144294497] },
    { name: 'error', type: FieldType.number, values: [1, 2, 3] },
  ],
});

const warnFrame = toDataFrame({
  fields: [
    { name: 'time', type: FieldType.time, values: [1783137094497, 1783140694497, 1783144294497] },
    { name: 'warn', type: FieldType.number, values: [10, 20, 30] },
  ],
});

interface StreamShape {
  points: number[];
  stackedOnPoints: number[];
}

/**
 * A point inside the ribbon of `layerIndex` at `pointIndex`, read off the polygon
 * ECharts laid out rather than guessed from the panel size.
 */
function ribbonPoint(chart: EChartsType, layerIndex: number, pointIndex: number): [number, number] {
  const model = chart as unknown as {
    getModel: () => {
      getSeriesByIndex: (index: number) => {
        getData: () => { getItemGraphicEl: (index: number) => { shape: StreamShape } | undefined };
      };
    };
  };
  const shape = model.getModel().getSeriesByIndex(0).getData().getItemGraphicEl(layerIndex)?.shape;
  if (shape == null) {
    throw new Error(`No ribbon at layer ${layerIndex}`);
  }
  const x = shape.points[pointIndex * 2];
  const y0 = shape.points[pointIndex * 2 + 1];
  const y1 = shape.stackedOnPoints[pointIndex * 2 + 1];
  return [x, (y0 + y1) / 2];
}

describe('theme river tooltip', () => {
  it('shows the hovered layer and its nearest point', async () => {
    const chart = await renderTooltipPanel({
      frames: [errorFrame, warnFrame],
      seriesType: 'themeRiver',
      family: 'stream',
    });
    const [x, y] = ribbonPoint(chart, 1, 2);

    await dispatch(chart, 'mousemove', x, y);

    const text = tooltipText();
    expect(text).toContain('warn');
    expect(text).not.toContain('error');
    expect(text).toContain('30');
    expect(text).toContain(dateTimeFormat(1783144294497, { timeZone: 'utc' }));
  });
});

/** The texts that the chart draws now, without the axis labels of the time axis. */
function layerLabels(chart: EChartsType): string[] {
  const { storage } = chart.getZr();
  return storage
    .getDisplayList(true)
    .map((element) => ('text' in element.style ? String(element.style.text) : ''))
    .filter((text) => ['error', 'warn'].includes(text));
}

// Regression #1273: ECharts shows the label of a hovered ribbon by default.
describe('theme river layer labels on hover', () => {
  it.each([
    { streamShowLabels: false, labels: [] },
    { streamShowLabels: true, labels: ['error', 'warn'] },
  ])('draws $labels with streamShowLabels: $streamShowLabels', async ({ streamShowLabels, labels }) => {
    const chart = await renderTooltipPanel({
      frames: [errorFrame, warnFrame],
      seriesType: 'themeRiver',
      family: 'stream',
      options: { streamShowLabels },
    });
    expect(layerLabels(chart)).toEqual(labels);

    await dispatch(chart, 'mousemove', ...ribbonPoint(chart, 1, 2));

    // The tooltip shows that the pointer is on the ribbon.
    expect(tooltipText()).toContain('warn');
    expect(layerLabels(chart)).toEqual(labels);
  });
});
