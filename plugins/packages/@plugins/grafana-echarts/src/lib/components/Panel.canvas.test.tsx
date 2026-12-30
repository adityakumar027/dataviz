import { DataFrameType, FieldColorModeId, FieldType, ThresholdsMode, toDataFrame } from '@grafana/data';
import { type EChartsType } from 'echarts';
import { GraphThresholdsStyleMode } from '@grafana/schema';
import { render } from '@testing-library/react';
import { cartesianTimeSeriesTypes } from 'editor/cartesian';
import { type CartesianSingleValueSeriesType } from 'editor/types';
import { getInstanceByDom } from 'lib/echarts/echarts';
import { clickAt } from 'test/tooltipPointer';
import { tileBox } from 'test/treemap';
import { AXIS_ZLEVEL, normalizeCanvasEvents, SERIES_ZLEVEL } from 'test/canvas';
import { getCanvasEvents, getComponent, getSeriesCanvasEvents, height, waitForFinished, width } from 'test/panel';

// Integration test: render the real <Panel /> (React glue + ECharts init +
// buildPanelChartOption) into a jest-canvas-mock canvas and snapshot the emitted
// draw calls. This exercises the full component path.
//
// Only the series-layer draw calls are committed; the noisier grid/axis layer is
// passed as viewer-only context (local jest-canvas-mock-compare payload, kept out
// of the repo) so the committed snapshot stays small. The layered capture merges
// the series onto their own zlevel and settles with animation off, so the result
// is deterministic. Shared render helpers live in `test/panel`; the grid/axis
// snapshots live in `axis.canvas.test.tsx`. See `test/canvas.ts`.

describe('Panel canvas renders', () => {
  // `editorMode: 'advanced'` lets the suites pass their advanced options as-is.
  // In Default mode `applyEditorModeDefaults` resets those options to their defaults;
  // `ANIMATION_ENABLED_DEFAULT` is `false`, so the animation stays off. One baseline in
  // "advanced options" draws that reset.
  describe('cartesian', () => {
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1783137094497, 1783140694497, 1783144294497, 1783147894497] },
        { name: 'cpu', type: FieldType.number, values: [10, 20, 30, 10], config: { displayName: 'cpu' } },
      ],
    });

    describe('renders default', () => {
      it.each(cartesianTimeSeriesTypes)('%s series', async (seriesType) => {
        const { container } = render(
          getComponent([frame], seriesType, {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );
        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    describe('bar', () => {
      const frame = toDataFrame({
        fields: [
          { name: 'category', type: FieldType.string, values: ['Sales', 'Admin', 'IT'] },
          { name: 'Budget', type: FieldType.number, values: [43, 10, 30], config: { displayName: 'Budget' } },
          { name: 'Actual', type: FieldType.number, values: [50, 14, 28], config: { displayName: 'Actual' } },
        ],
      });
      it('stacking', async () => {
        const { container } = render(
          getComponent([frame], 'bar', {
            stackSeries: true,
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    // Threshold overlays: markLine + markArea drawn on the series layer from the
    // field's threshold steps and `thresholdsStyle` display mode.
    describe('thresholds', () => {
      const frame = toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: [1783137094497, 1783140694497, 1783144294497, 1783147894497] },
          {
            name: 'cpu',
            type: FieldType.number,
            values: [10, 50, 90, 30],
            config: {
              displayName: 'cpu',
              custom: { thresholdsStyle: { mode: GraphThresholdsStyleMode.LineAndArea } },
              thresholds: {
                mode: ThresholdsMode.Absolute,
                steps: [
                  { value: -Infinity, color: 'green' },
                  { value: 40, color: 'orange' },
                  { value: 70, color: 'red' },
                ],
              },
            },
          },
        ],
      });

      // The marks are on the default layer, not on the series layer. The axes go on their own layer, so the
      // committed snapshot holds the grid lines and the marks. It does not record the order of the marks and the
      // series, because they are on different layers.
      it('draws dashed lines and bands on each of two y axes', async () => {
        const steps = (value: number) => ({
          custom: { thresholdsStyle: { mode: GraphThresholdsStyleMode.DashedAndArea } },
          thresholds: {
            mode: ThresholdsMode.Absolute,
            steps: [
              { value: -Infinity, color: 'green' },
              { value, color: 'red' },
            ],
          },
        });
        const twoAxes = toDataFrame({
          fields: [
            frame.fields[0],
            { name: 'cpu', type: FieldType.number, values: [10, 50, 90, 30], config: steps(40) },
            {
              name: 'bytes',
              type: FieldType.number,
              values: [4000, 6000, 5500, 4500],
              config: { unit: 'bytes', ...steps(5000) },
            },
          ],
        });
        const { container } = render(
          getComponent([twoAxes], 'line', {
            zLevel: { series: SERIES_ZLEVEL, axis: AXIS_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(defaultEvents)).toMatchCanvasSnapshot(seriesEvents, {
          width,
          height,
        });
      });

      it('renders lines and filled regions', async () => {
        const { container } = render(
          getComponent([frame], 'line', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      // No series layer, as in a panel, so the snapshot records the order of the bars and the marks.
      it('draws lines and filled regions below opaque bars', async () => {
        const opaque = { ...frame.fields[1].config, custom: { ...frame.fields[1].config.custom, fillOpacity: 100 } };
        const bars = toDataFrame({ fields: [frame.fields[0], { ...frame.fields[1], config: opaque }] });
        const { container } = render(
          getComponent([bars], 'bar', {
            zLevel: { axis: AXIS_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getSeriesCanvasEvents(container);

        expect(normalizeCanvasEvents(defaultEvents)).toMatchCanvasSnapshot(seriesEvents, {
          width,
          height,
        });
      });
    });

    describe('candlestick', () => {
      // OHLC frame: fields resolved by name convention into [open, close, low, high].
      const frame = toDataFrame({
        name: 'BTC',
        fields: [
          { name: 'time', type: FieldType.time, values: [1783137094497, 1783140694497, 1783144294497, 1783147894497] },
          { name: 'open', type: FieldType.number, values: [10, 18, 22, 15] },
          { name: 'high', type: FieldType.number, values: [20, 25, 28, 24] },
          { name: 'low', type: FieldType.number, values: [5, 12, 18, 11] },
          { name: 'close', type: FieldType.number, values: [18, 22, 15, 21] },
        ],
      });

      it('renders', async () => {
        const { container } = render(
          getComponent([frame], 'candlestick', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('draws the fields of the field pickers', async () => {
        // The field order and the names give no candle value, so only the options find the fields.
        const [time, open, high, low, close] = frame.fields;
        const renamed = toDataFrame({
          name: 'BTC',
          fields: [
            time,
            { ...low, name: 'bottom' },
            { ...close, name: 'ask' },
            { ...open, name: 'bid' },
            { ...high, name: 'top' },
          ],
        });
        const { container } = render(
          getComponent([renamed], 'candlestick', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
            fields: { open: 'bid', high: 'top', low: 'bottom', close: 'ask' },
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    describe('candlestick from two frames', () => {
      // The frames are joined on time (#481). Frame B has no row for the third time, so that candle has no
      // low and no close.
      const times = [1783137094497, 1783140694497, 1783144294497, 1783147894497];
      const frames = [
        toDataFrame({
          name: 'BTC',
          fields: [
            { name: 'time', type: FieldType.time, values: times },
            { name: 'open', type: FieldType.number, values: [10, 18, 22, 15] },
            { name: 'high', type: FieldType.number, values: [20, 25, 28, 24] },
          ],
        }),
        toDataFrame({
          fields: [
            { name: 'time', type: FieldType.time, values: [times[0], times[1], times[3]] },
            { name: 'low', type: FieldType.number, values: [5, 12, 11] },
            { name: 'close', type: FieldType.number, values: [18, 22, 21] },
          ],
        }),
      ];

      it('renders', async () => {
        const { container } = render(
          getComponent(frames, 'candlestick', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    describe('boxplot', () => {
      // Five aligned numeric fields over a category axis: [min, Q1, median, Q3, max].
      const frame = toDataFrame({
        name: 'latency',
        fields: [
          { name: 'category', type: FieldType.string, values: ['Sales', 'Admin', 'IT'] },
          { name: 'min', type: FieldType.number, values: [1, 2, 3] },
          { name: 'q1', type: FieldType.number, values: [3, 4, 5] },
          { name: 'median', type: FieldType.number, values: [5, 6, 7] },
          { name: 'q3', type: FieldType.number, values: [7, 8, 9] },
          { name: 'max', type: FieldType.number, values: [9, 10, 11] },
        ],
      });

      it('renders', async () => {
        const { container } = render(
          getComponent([frame], 'boxplot', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('renders two series side by side, with a gap for a missing category', async () => {
        // The second query has no `Admin` row.
        const second = toDataFrame({
          name: 'errors',
          fields: [
            { name: 'category', type: FieldType.string, values: ['Sales', 'IT'] },
            { name: 'min', type: FieldType.number, values: [2, 1] },
            { name: 'q1', type: FieldType.number, values: [4, 2] },
            { name: 'median', type: FieldType.number, values: [6, 4] },
            { name: 'q3', type: FieldType.number, values: [8, 6] },
            { name: 'max', type: FieldType.number, values: [10, 8] },
          ],
        });
        const { container } = render(
          getComponent([frame, second], 'boxplot', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('renders one calculated box for each raw number field', async () => {
        const raw = toDataFrame({
          fields: [
            { name: 'api', type: FieldType.number, values: [1, 2, 3, 4, 10] },
            { name: 'db', type: FieldType.number, values: [5, 6, 9, null, null] },
          ],
        });
        const { container } = render(
          getComponent([raw], 'boxplot', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('draws the outliers as points and the mean of each box as a marker (Show mean)', async () => {
        const raw = toDataFrame({
          fields: [
            { name: 'api', type: FieldType.number, values: [40, 42, 44, 41, 43, 45, 42, 95, 2, 44] },
            { name: 'db', type: FieldType.number, values: [20, 22, 21, 23, 24, 22, 21, 60, 23, 22] },
          ],
        });
        const { container } = render(
          getComponent([raw], 'boxplot', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
            boxplotShowMean: true,
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    // Advanced (Bar-chart-parity / ECharts) options. Each case sets one option in
    // Advanced editor mode and snapshots the series layer, proving the option
    // reaches the render and changes it (the default renders above cover the
    // omit-at-default baseline).
    describe('advanced options', () => {
      const barFrame = toDataFrame({
        fields: [
          { name: 'category', type: FieldType.string, values: ['Sales', 'Admin', 'IT'] },
          { name: 'Budget', type: FieldType.number, values: [43, 10, 30], config: { displayName: 'Budget' } },
        ],
      });
      const lineFrame = toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: [1783137094497, 1783140694497, 1783144294497, 1783147894497] },
          { name: 'cpu', type: FieldType.number, values: [10, 40, 20, 50], config: { displayName: 'cpu' } },
        ],
      });

      const renderCartesian = async (
        frames: Parameters<typeof getComponent>[0],
        seriesType: CartesianSingleValueSeriesType,
        extra: Record<string, unknown>
      ) => {
        const { container } = render(
          getComponent(frames, seriesType, {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
            ...extra,
          })
        );
        return getCanvasEvents(container);
      };

      it('shows value labels (Always)', async () => {
        const { defaultEvents, seriesEvents } = await renderCartesian([barFrame], 'bar', { showValues: 'always' });
        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      // `editorMode`: Default mode draws the default of an Advanced option, not its stored value.
      it('draws the value labels at the top in Default mode, with a stored position of inside', async () => {
        const { defaultEvents, seriesEvents } = await renderCartesian([barFrame], 'bar', {
          editorMode: 'default',
          showValues: 'always',
          valueLabelPosition: 'inside',
        });
        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('narrows the bars (bar width)', async () => {
        const { defaultEvents, seriesEvents } = await renderCartesian([barFrame], 'bar', { barWidth: 30 });
        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('rounds the bar corners (bar radius)', async () => {
        const { defaultEvents, seriesEvents } = await renderCartesian([barFrame], 'bar', { barRadius: 10 });
        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('thickens the line (line width)', async () => {
        const { defaultEvents, seriesEvents } = await renderCartesian([lineFrame], 'line', { lineWidth: 6 });
        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('fills the area under the line (fill opacity)', async () => {
        const { defaultEvents, seriesEvents } = await renderCartesian([lineFrame], 'line', { fillOpacity: 40 });
        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('enlarges the points (point size)', async () => {
        const { defaultEvents, seriesEvents } = await renderCartesian([lineFrame], 'line', { pointSize: 12 });
        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });
  });

  // Binned heatmap: dataplane heatmap frames drawn as interval cells via the
  // custom series (see lib/echarts/converters/binnedHeatmap). One case per major
  // dataplane frame shape.
  describe('heatmap', () => {
    const times = [1783137094497, 1783140694497, 1783144294497, 1783147894497];

    // Matrix layout: a category x category grid via the native ECharts heatmap
    // series, fed by the wide/pivot shape (string rows + numeric columns).
    describe('matrix', () => {
      const frame = toDataFrame({
        fields: [
          { name: 'row', type: FieldType.string, values: ['a', 'b', 'c'] },
          { name: 'c1', type: FieldType.number, values: [1, 5, 9] },
          { name: 'c2', type: FieldType.number, values: [3, 7, 2] },
          { name: 'c3', type: FieldType.number, values: [8, 4, 6] },
        ],
      });

      it('renders', async () => {
        const { container } = render(
          getComponent([frame], 'heatmap', {
            heatmapLayout: 'matrix',
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      // The second frame adds the row `d` and the column `c4`, so the tiles that
      // no frame supplies are empty. The first frame wins the tile (`c3`, `a`).
      it('renders two frames joined by row label and column name', async () => {
        const second = toDataFrame({
          fields: [
            { name: 'row', type: FieldType.string, values: ['d', 'a'] },
            { name: 'c3', type: FieldType.number, values: [2, 9] },
            { name: 'c4', type: FieldType.number, values: [7, 5] },
          ],
        });
        const { container } = render(
          getComponent([frame, second], 'heatmap', {
            heatmapLayout: 'matrix',
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    // heatmap-rows without `le` labels: each numeric field is an ordinal bucket
    // row labelled by field name (yLabelPlacement 'center').
    describe('heatmapRows', () => {
      const frame = toDataFrame({
        meta: { type: DataFrameType.HeatmapRows },
        fields: [
          { name: 'time', type: FieldType.time, values: times },
          { name: 'low', type: FieldType.number, values: [5, 6, 7, 8] },
          { name: 'mid', type: FieldType.number, values: [7, 8, 9, 10] },
          { name: 'high', type: FieldType.number, values: [9, 10, 11, 12] },
        ],
      });

      it('renders', async () => {
        const { container } = render(
          getComponent([frame], 'heatmap', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    // Prometheus native histogram: heatmap-rows keyed by `le` upper bounds,
    // including the open-ended `+Inf` top bucket (yLabelPlacement 'bound').
    describe('prometheus native histogram', () => {
      const frame = toDataFrame({
        meta: { type: DataFrameType.HeatmapRows },
        fields: [
          { name: 'time', type: FieldType.time, values: times },
          { name: 'b1', type: FieldType.number, values: [5, 6, 7, 8], labels: { le: '10' } },
          { name: 'b2', type: FieldType.number, values: [7, 8, 9, 10], labels: { le: '20' } },
          { name: 'b3', type: FieldType.number, values: [9, 10, 11, 12], labels: { le: '+Inf' } },
        ],
      });

      it('renders', async () => {
        const { container } = render(
          getComponent([frame], 'heatmap', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    // heatmap-cells (dense): one row per cell with center x/y coordinates and a
    // value; cell bounds are inferred from the smallest gap between centers.
    describe('heatmapCells', () => {
      const frame = toDataFrame({
        meta: { type: DataFrameType.HeatmapCells },
        fields: [
          { name: 'x', type: FieldType.time, values: [times[0], times[0], times[1], times[1]] },
          { name: 'y', type: FieldType.number, values: [5, 15, 5, 15] },
          { name: 'Count', type: FieldType.number, values: [3, 7, 5, 9] },
        ],
      });

      it('renders', async () => {
        const { container } = render(
          getComponent([frame], 'heatmap', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    // Cartesian overlays: a heatmap cell layer plus line/bar series drawn on top.
    // Overlays render against a secondary y-axis (index 1); without it ECharts
    // errors during series init (e.g. "yAxis '0' not found" for a bar overlay).
    describe('overlay', () => {
      const heatmapFrame = toDataFrame({
        meta: { type: DataFrameType.HeatmapRows },
        fields: [
          { name: 'time', type: FieldType.time, values: times },
          { name: 'b1', type: FieldType.number, values: [5, 6, 7, 8], labels: { le: '10' } },
          { name: 'b2', type: FieldType.number, values: [7, 8, 9, 10], labels: { le: '20' } },
        ],
      });

      // Overlay frame: a numeric field overridden to a cartesian series type. Its
      // magnitude (100s) is far outside the bucket range, so it must ride the
      // secondary y-axis rather than being squashed onto the bucket scale.
      const overlayFrame = (overlaySeriesType: CartesianSingleValueSeriesType) =>
        toDataFrame({
          fields: [
            { name: 'time', type: FieldType.time, values: times },
            {
              name: 'metric',
              type: FieldType.number,
              values: [120, 340, 180, 260],
              config: { displayName: 'overlay-metric', custom: { seriesType: overlaySeriesType } },
            },
          ],
        });

      it.each(['line', 'bar', 'scatter'])('renders a %s overlay', async (overlaySeriesType) => {
        const { container } = render(
          getComponent([heatmapFrame, overlayFrame(overlaySeriesType as CartesianSingleValueSeriesType)], 'heatmap', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });

    // Sparse heatmap-cells: explicit xMin/xMax/yMin/yMax bounds per cell.
    describe('sparseHeatmaps', () => {
      const frame = toDataFrame({
        meta: { type: DataFrameType.HeatmapCells },
        fields: [
          { name: 'xMin', type: FieldType.time, values: [times[0], times[0], times[2], times[2]] },
          { name: 'xMax', type: FieldType.time, values: [times[1], times[1], times[3], times[3]] },
          { name: 'yMin', type: FieldType.number, values: [0, 10, 0, 10] },
          { name: 'yMax', type: FieldType.number, values: [10, 20, 10, 20] },
          { name: 'Count', type: FieldType.number, values: [3, 7, 5, 9] },
        ],
      });

      it('renders', async () => {
        const { container } = render(
          getComponent([frame], 'heatmap', {
            zLevel: { series: SERIES_ZLEVEL },
            animation: { enabled: false },
            editorMode: 'advanced',
          })
        );

        const { defaultEvents, seriesEvents } = await getCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });
  });

  // Hierarchy family: a value-weighted tree rendered as a treemap (nested
  // rectangles) or sunburst (radial rings). The tree is reconstructed from a
  // flame-graph nested-set frame or a flat categorical frame (see
  // lib/echarts/converters/hierarchy). Rendered with family 'hierarchy' so the
  // panel resolves the hierarchy chart module.
  describe('hierarchy', () => {
    // Flame-graph nested-set frame: rows are a depth-first traversal, so the
    // converter rebuilds total > render > draw with an io sibling under total.
    const nestedSetFrame = toDataFrame({
      fields: [
        { name: 'level', type: FieldType.number, values: [0, 1, 2, 1] },
        { name: 'value', type: FieldType.number, values: [100, 60, 40, 30] },
        { name: 'self', type: FieldType.number, values: [10, 20, 40, 30] },
        { name: 'label', type: FieldType.string, values: ['total', 'render', 'draw', 'io'] },
      ],
    });

    // Flat categorical frame: each category becomes a single top-level node.
    const categoricalFrame = toDataFrame({
      fields: [
        { name: 'category', type: FieldType.string, values: ['Sales', 'Admin', 'IT'] },
        { name: 'value', type: FieldType.number, values: [43, 10, 30], config: { displayName: 'value' } },
      ],
    });

    describe('treemap', () => {
      it('renders a treemap from a nested-set frame', async () => {
        const { container } = render(
          getComponent(
            [nestedSetFrame],
            'treemap',
            { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false } },
            undefined,
            undefined,
            'hierarchy'
          )
        );

        const { defaultEvents, seriesEvents } = await getSeriesCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      // #813: a click on a parent header drills down. The drill down is view-only.
      it('renders a treemap drilled down to a parent node', async () => {
        const { container } = render(
          getComponent(
            [nestedSetFrame],
            'treemap',
            { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false } },
            undefined,
            undefined,
            'hierarchy'
          )
        );

        // A real click on the header strip of `render` (see treemap-drill-down.integration.test).
        const chart = getInstanceByDom(
          container.querySelector<HTMLElement>('[_echarts_instance_]')!
        )! as unknown as EChartsType;
        await waitForFinished(chart);
        const header = tileBox(chart, 'render')!;
        await clickAt(chart, header.x + header.width / 2, header.y + 5);
        const { defaultEvents, seriesEvents } = await getSeriesCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('renders a treemap from a flat categorical frame', async () => {
        const { container } = render(
          getComponent(
            [categoricalFrame],
            'treemap',
            { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false } },
            undefined,
            undefined,
            'hierarchy'
          )
        );

        const { defaultEvents, seriesEvents } = await getSeriesCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      // Each row of each frame is one top-level node. The second frame has no
      // string field, so its node has the name of its series.
      it('renders a treemap from two flat frames', async () => {
        const series = toDataFrame({
          fields: [{ name: 'Value', type: FieldType.number, values: [25], labels: { service: 'Ops' } }],
        });
        const { container } = render(
          getComponent(
            [categoricalFrame, series],
            'treemap',
            { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false } },
            undefined,
            undefined,
            'hierarchy'
          )
        );

        const { defaultEvents, seriesEvents } = await getSeriesCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });
    describe('sunburst', () => {
      it('nested-set frame', async () => {
        const { container } = render(
          getComponent(
            [nestedSetFrame],
            'sunburst',
            { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false } },
            undefined,
            undefined,
            'hierarchy'
          )
        );

        const { defaultEvents, seriesEvents } = await getSeriesCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
      // The value field's Color scheme drives node colors. A by-value scheme
      // (continuous here) colors every node from its value, so this render differs
      // from the classic-palette sunburst above — this snapshot guards that the
      // scheme is actually applied (previously it was ignored). The color mode is
      // set on the field (not via panel fieldConfig), which is what Grafana applies
      // to frames before the panel renders; the canvas harness doesn't run that.
      it('color-scheme', async () => {
        const infernoFrame = toDataFrame({
          fields: [
            { name: 'level', type: FieldType.number, values: [0, 1, 2, 1] },
            {
              name: 'value',
              type: FieldType.number,
              values: [100, 60, 40, 30],
              config: { color: { mode: FieldColorModeId.ContinuousInferno } },
            },
            { name: 'self', type: FieldType.number, values: [10, 20, 40, 30] },
            { name: 'label', type: FieldType.string, values: ['total', 'render', 'draw', 'io'] },
          ],
        });

        const { container } = render(
          getComponent(
            [infernoFrame],
            'sunburst',
            { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false } },
            undefined,
            undefined,
            'hierarchy'
          )
        );

        const { defaultEvents, seriesEvents } = await getSeriesCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });

      it('flat categorical frame', async () => {
        const { container } = render(
          getComponent(
            [categoricalFrame],
            'sunburst',
            { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false } },
            undefined,
            undefined,
            'hierarchy'
          )
        );

        const { defaultEvents, seriesEvents } = await getSeriesCanvasEvents(container);

        expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, {
          width,
          height,
        });
      });
    });
  });
});
