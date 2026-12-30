import { DataTopic, FieldType, toDataFrame } from '@grafana/data';
import { AxisPlacement, HeatmapCellLayout } from '@grafana/schema';
import { normalizeCanvasEvents } from 'test/canvas';
import {
  denseCellsFrame,
  geRowsFrame,
  leExemplarFrame,
  leRowsFrame,
  namedRowsFrame,
  oneFieldFrames,
  oneFieldLeFrames,
  renderHeatmap,
  sparseCellsFrame,
  wideSparseCellsFrame,
} from 'test/heatmapCanvas';
import { height, width } from 'test/panel';
import { type PanelOptions } from 'types';

// Heatmap core-parity baselines: the cell layer (or the axis layer for labels)
// for each core option the binned layout reads. The claims these pictures
// support are stated as code in `heatmap.integration.test.tsx`.

// Commit the cell layer; grid and axes are viewer-only context.
const renderCells = async (frames: Parameters<typeof renderHeatmap>[0], options: Partial<PanelOptions>) => {
  const { seriesEvents, defaultEvents, axisEvents } = await renderHeatmap(frames, options);
  return { cells: normalizeCanvasEvents(seriesEvents), context: [...defaultEvents, ...axisEvents] };
};

describe('heatmap core parity canvas', () => {
  describe('le rows Y bucket scale', () => {
    it('auto (ordinal rows)', async () => {
      const { cells, context } = await renderCells([leRowsFrame], {});
      expect(cells).toMatchCanvasSnapshot(context, { width, height });
    });

    it('linear', async () => {
      const { cells, context } = await renderCells([leRowsFrame], { rowsFrame: { yBucketScale: { type: 'linear' } } });
      expect(cells).toMatchCanvasSnapshot(context, { width, height });
    });

    it('log2', async () => {
      const { cells, context } = await renderCells([leRowsFrame], {
        rowsFrame: { yBucketScale: { type: 'log', log: 2 } },
      });
      expect(cells).toMatchCanvasSnapshot(context, { width, height });
    });
  });

  it('one row for each one-field frame', async () => {
    const { cells, context } = await renderCells(oneFieldFrames, {});
    expect(cells).toMatchCanvasSnapshot(context, { width, height });
  });

  it('one row for each one-field le frame on the linear scale', async () => {
    const { cells, context } = await renderCells(oneFieldLeFrames, {
      rowsFrame: { yBucketScale: { type: 'linear' } },
    });
    expect(cells).toMatchCanvasSnapshot(context, { width, height });
  });

  describe('dense cells (calculate from data output)', () => {
    it('linear Y axis', async () => {
      const { cells, context } = await renderCells([denseCellsFrame()], {});
      expect(cells).toMatchCanvasSnapshot(context, { width, height });
    });

    it('log2 Y axis', async () => {
      const { cells, context } = await renderCells([denseCellsFrame(2)], {});
      expect(cells).toMatchCanvasSnapshot(context, { width, height });
    });
  });

  describe('sparse cells (Prometheus native histogram)', () => {
    it('log2 Y axis by default', async () => {
      const { cells, context } = await renderCells([sparseCellsFrame()], {});
      expect(cells).toMatchCanvasSnapshot(context, { width, height });
    });

    it('log2 Y axis with a zero bucket', async () => {
      const { cells, context } = await renderCells([sparseCellsFrame(true)], {});
      expect(cells).toMatchCanvasSnapshot(context, { width, height });
    });

    it('linear Y bucket scale', async () => {
      const { cells, context } = await renderCells([sparseCellsFrame()], {
        rowsFrame: { yBucketScale: { type: 'linear' } },
      });
      expect(cells).toMatchCanvasSnapshot(context, { width, height });
    });
  });

  // The bounds are dropped only where the rows sit at row numbers. On the Auto scale every row is drawn with Y min 15
  // and Y max 100, as core does; on the Linear scale the rows sit at their bounds and the bounds apply.
  it('le rows on the Auto scale ignore Y min and Y max', async () => {
    const { cells, context } = await renderCells([leRowsFrame], { yAxis: { min: '15', max: '100' } });
    expect(cells).toMatchCanvasSnapshot(context, { width, height });
  });

  it('cells in the space of a hidden Y axis', async () => {
    const { cells, context } = await renderCells([leRowsFrame], { yAxis: { axisPlacement: AxisPlacement.Hidden } });
    expect(cells).toMatchCanvasSnapshot(context, { width, height });
  });

  it('cell gap with hidden empty cells', async () => {
    const { cells, context } = await renderCells([leRowsFrame], { cellGap: 3, filterValues: { le: 1e-9 } });
    expect(cells).toMatchCanvasSnapshot(context, { width, height });
  });

  it('opacity mode, exponential scale, fixed color range', async () => {
    const { cells, context } = await renderCells([leRowsFrame], {
      color: { mode: 'opacity', fill: 'blue', scale: 'exponential', exponent: 0.5, min: 0, max: 12 },
    });
    expect(cells).toMatchCanvasSnapshot(context, { width, height });
  });

  // 3 steps: each cell has one of 3 colors, and the cells with the lowest and the highest value have a color.
  it('core scheme with few steps, reversed', async () => {
    const { cells, context } = await renderCells([leRowsFrame], {
      heatmapColorScheme: 'Oranges',
      color: { steps: 3, reverse: true },
    });
    expect(cells).toMatchCanvasSnapshot(context, { width, height });
  });

  it.each(['right', 'bottom'] as const)('color scale of a core scheme with few steps: %s', async (placement) => {
    const { seriesEvents, defaultEvents, axisEvents } = await renderHeatmap([leRowsFrame], {
      heatmapColorScheme: 'Oranges',
      color: { steps: 3, reverse: true },
      heatmapColorScale: { placement },
    });
    expect(normalizeCanvasEvents(defaultEvents)).toMatchCanvasSnapshot([...seriesEvents, ...axisEvents], {
      width,
      height,
    });
  });

  // The axis layer: the Y labels, ticks and split lines. The cell baselines above do not cover it.
  describe('log Y axis ticks', () => {
    const renderAxis = async (frames: Parameters<typeof renderHeatmap>[0], options: Partial<PanelOptions>) => {
      const { seriesEvents, defaultEvents, axisEvents } = await renderHeatmap(frames, options);
      return { axis: normalizeCanvasEvents(axisEvents), context: [...defaultEvents, ...seriesEvents] };
    };

    it('sparse cells, log2 by default, 17 magnitudes', async () => {
      const { axis, context } = await renderAxis([wideSparseCellsFrame()], { yAxis: { unit: 's' } });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('sparse cells, log10 Y bucket scale', async () => {
      const { axis, context } = await renderAxis([wideSparseCellsFrame()], {
        yAxis: { unit: 's' },
        rowsFrame: { yBucketScale: { type: 'log', log: 10 } },
      });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('dense cells, log2', async () => {
      const { axis, context } = await renderAxis([denseCellsFrame(2)], {});
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('le rows, log2 Y bucket scale', async () => {
      const { axis, context } = await renderAxis([leRowsFrame], {
        rowsFrame: { yBucketScale: { type: 'log', log: 2 } },
      });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });
  });

  it('long unit labels on the Y axis', async () => {
    const { seriesEvents, defaultEvents, axisEvents } = await renderHeatmap([leRowsFrame], {
      yAxis: { unit: 'kwatt', decimals: 1 },
    });
    // Commit the axis layer; the cells and grid are viewer-only context.
    expect(normalizeCanvasEvents(axisEvents)).toMatchCanvasSnapshot([...defaultEvents, ...seriesEvents], {
      width,
      height,
    });
  });

  // Two annotation queries with multi-row markers and the lines on: a line for the point and for each
  // edge of the region, no band (core Heatmap), a row of markers for each query, and the time labels
  // under the rows. With no `zLevel`, the chart is on one layer as in a dashboard, so the lines are over the cells.
  it('annotations: a point and a region in two rows, with lines and no band', async () => {
    const annotationFrame = (fields: Array<{ name: string; type: FieldType; values: unknown[] }>) =>
      toDataFrame({ meta: { dataTopic: DataTopic.Annotations }, fields });
    const { defaultEvents } = await renderHeatmap(
      [leRowsFrame],
      { zLevel: undefined, annotations: { multiLane: true, lines: { width: 2 }, regions: { opacity: 0.1 } } },
      [
        annotationFrame([
          { name: 'time', type: FieldType.time, values: [1783139000000] },
          { name: 'color', type: FieldType.string, values: ['red'] },
        ]),
        annotationFrame([
          { name: 'time', type: FieldType.time, values: [1783143000000] },
          { name: 'timeEnd', type: FieldType.time, values: [1783145500000] },
          { name: 'isRegion', type: FieldType.boolean, values: [true] },
          { name: 'color', type: FieldType.string, values: ['blue'] },
        ]),
      ]
    );
    expect(normalizeCanvasEvents(defaultEvents)).toMatchCanvasSnapshot([], { width, height });
  });

  // The first two points are 5 min (about 10 px) from each other: one bar joins them, with a line at each edge
  // and no band. The third point keeps its triangle.
  it('annotations: clustering joins the two points that are near each other', async () => {
    const { defaultEvents } = await renderHeatmap(
      [leRowsFrame],
      { zLevel: undefined, annotations: { clustering: 24, lines: { width: 2 }, regions: { opacity: 0.1 } } },
      [
        toDataFrame({
          meta: { dataTopic: DataTopic.Annotations },
          fields: [
            { name: 'time', type: FieldType.time, values: [1783139000000, 1783139300000, 1783145500000] },
            { name: 'color', type: FieldType.string, values: ['red', 'blue', 'green'] },
          ],
        }),
      ]
    );
    expect(normalizeCanvasEvents(defaultEvents)).toMatchCanvasSnapshot([], { width, height });
  });

  // A square of 6 px at the center of the bucket of each `le` label, over the cells, in the color of
  // `exemplars.color`. The label 5 has no bucket, so it has no marker.
  it('exemplars: markers at the bucket centers, in the exemplar color', async () => {
    const { seriesEvents, defaultEvents, axisEvents } = await renderHeatmap(
      [leRowsFrame],
      { exemplars: { color: 'blue' } },
      [leExemplarFrame]
    );
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot([...defaultEvents, ...axisEvents], {
      width,
      height,
    });
  });

  // The bucket (Y) axis: the labels and ticks. The cells and grid are viewer-only context.
  describe('bucket axis', () => {
    const renderAxis = async (frames: Parameters<typeof renderHeatmap>[0], options: Partial<PanelOptions>) => {
      const { seriesEvents, defaultEvents, axisEvents } = await renderHeatmap(frames, options);
      return { axis: normalizeCanvasEvents(axisEvents), context: [...defaultEvents, ...seriesEvents] };
    };

    it('labels at the bucket bounds (le rows)', async () => {
      const { axis, context } = await renderAxis([leRowsFrame], {});
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('labels at the bucket bounds, reversed', async () => {
      const { axis, context } = await renderAxis([leRowsFrame], { yAxis: { reverse: true } });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('labels at the bucket centers (named rows)', async () => {
      const { axis, context } = await renderAxis([namedRowsFrame], {});
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('labels at the lower bounds, with no label at the top edge (le rows, Bottom)', async () => {
      const { axis, context } = await renderAxis([leRowsFrame], { rowsFrame: { layout: HeatmapCellLayout.ge } });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('labels at the upper bounds, with no label at the bottom edge (ge rows, Top)', async () => {
      const { axis, context } = await renderAxis([geRowsFrame], { rowsFrame: { layout: HeatmapCellLayout.le } });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('tick labels on the right, with an axis label', async () => {
      const { axis, context } = await renderAxis([leRowsFrame], {
        yAxis: { axisPlacement: AxisPlacement.Right, axisLabel: 'Requests' },
      });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('an axis label at the outer edge of a fixed width', async () => {
      const { axis, context } = await renderAxis([leRowsFrame], { yAxis: { axisWidth: 60, axisLabel: 'Requests' } });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });

    it('tick labels cut at a fixed width', async () => {
      const { axis, context } = await renderAxis([leRowsFrame], {
        yAxis: { unit: 'kwatt', decimals: 1, axisWidth: 40 },
      });
      expect(axis).toMatchCanvasSnapshot(context, { width, height });
    });
  });
});
