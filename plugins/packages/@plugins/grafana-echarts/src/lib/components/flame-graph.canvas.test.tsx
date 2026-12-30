import {
  createTheme,
  type DataFrame,
  FieldColorModeId,
  type FieldConfigSource,
  FieldType,
  type GrafanaTheme2,
  toDataFrame,
} from '@grafana/data';
import { SeriesVisibilityChangeMode, ThemeContext } from '@grafana/ui';
import { render } from '@testing-library/react';
import { type EChartsType } from 'echarts';
import { toggleSeriesVisibilityConfig } from 'lib/grafana/fields/seriesConfig';
import React from 'react';
import { normalizeCanvasEvents, SERIES_ZLEVEL } from 'test/canvas';
import { getComponent, getSeriesCanvasEvents, height, theme as darkTheme, width } from 'test/panel';
import { clickAt } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';

// One color, so that these baselines show the layout only. hierarchy-color-schemes.canvas.test.tsx has the colors.
const color = { mode: FieldColorModeId.Fixed, fixedColor: 'green' };

const profile = (rows: Array<[level: number, value: number, label: string]>, config = { color }): DataFrame =>
  toDataFrame({
    meta: { preferredVisualisationType: 'flamegraph' },
    fields: [
      { name: 'level', type: FieldType.number, values: rows.map(([level]) => level) },
      { name: 'value', type: FieldType.number, values: rows.map(([, value]) => value), config },
      { name: 'label', type: FieldType.string, values: rows.map(([, , label]) => label) },
    ],
  });

const smallProfile = profile([
  [0, 100, 'total'],
  [1, 60, 'render'],
  [2, 40, 'draw'],
  [1, 30, 'io'],
]);
const levels = 14;
const deepProfile = profile(
  Array.from({ length: levels }, (_, level) => [level, 1e6 * 0.3 ** level, `pkg/stack.(*Frame).call${level}`])
);

interface FlameGraphState {
  theme?: GrafanaTheme2;
  fieldConfig?: FieldConfigSource;
  beforeCapture?: (chart: EChartsType) => Promise<void>;
  options?: Partial<PanelOptions>;
}

const renderFlameGraph = (
  frame: DataFrame,
  { theme = darkTheme, fieldConfig, beforeCapture, options }: FlameGraphState = {}
) => {
  const panelOptions = { zLevel: { series: SERIES_ZLEVEL }, animation: { enabled: false }, ...options };
  const panel = getComponent([frame], 'flamegraph', panelOptions, undefined, undefined, 'hierarchy', fieldConfig);
  const { container } = render(<ThemeContext.Provider value={theme}>{panel}</ThemeContext.Provider>);
  return getSeriesCanvasEvents(container, beforeCapture);
};

const nestedProfile = profile([
  [0, 100, 'total'],
  [1, 20, 'gc'],
  [1, 80, 'server'],
  [2, 10, 'parse'],
  [2, 50, 'render'],
  [3, 30, 'draw'],
  [3, 1, 'flush'],
  [2, 20, 'write'],
]);
const rootAtBottom: FlameGraphState = { options: { flameGraphDirection: 'rootAtBottom' } };
const zoomIntoRender = (chart: EChartsType) => clickAt(chart, width / 2, 2.5 * 22);

describe('flame graph canvas renders', () => {
  it('a small profile', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(smallProfile);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('a profile that is deeper than the panel', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(deepProfile);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height: levels * 22 });
  });

  it('a small profile with the root at the bottom', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(smallProfile, rootAtBottom);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('a profile that is deeper than the panel with the root at the bottom', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(deepProfile, rootAtBottom);
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height: levels * 22 });
  });

  it('a zoom into a frame, with the frames above it dimmed', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(nestedProfile, { beforeCapture: zoomIntoRender });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('muted frames up to 10 px with no gap, and no frame under 0.5 px', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(
      profile([
        [0, 400, 'total'],
        [1, 370, '370 px'],
        [1, 10, '10 px'],
        [1, 0.5, '0.5 px'],
        [1, 0.4, '0.4 px'],
        [1, 8.1, '8.1 px'],
        [1, 11, '11 px'],
      ])
    );
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('a label cut at the edge of its frame, and no label under 20 px', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(
      profile([
        [0, 400, 'total'],
        [1, 120, 'encoding/json.(*Decoder).Decode'],
        [1, 239, 'main.main'],
        [1, 21, 'io'],
        [1, 20, 'gc'],
      ])
    );
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('two roots side by side', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(
      profile([
        [0, 60, 'api'],
        [1, 45, 'render'],
        [0, 40, 'worker'],
        [1, 30, 'io'],
      ])
    );
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('a root that the legend hides, while the other roots keep their color', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(
      profile(
        [
          [0, 50, 'api'],
          [1, 40, 'render'],
          [0, 10, 'worker'],
          [1, 8, 'io'],
          [0, 40, 'cron'],
        ],
        { color: { ...color, mode: FieldColorModeId.Shades } }
      ),
      {
        fieldConfig: toggleSeriesVisibilityConfig(
          { defaults: {}, overrides: [] },
          'api',
          SeriesVisibilityChangeMode.AppendToSelection,
          ['api', 'worker', 'cron']
        ),
      }
    );
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it('a dimmed frame in the light theme', async () => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(nestedProfile, {
      theme: createTheme({ colors: { mode: 'light' } }),
      beforeCapture: zoomIntoRender,
    });
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });

  it.each([
    ['Full', 'Left', { flameGraphSymbolLabel: 'full', flameGraphTextAlign: 'left' }],
    ['Full', 'Right', { flameGraphSymbolLabel: 'full', flameGraphTextAlign: 'right' }],
    ['Name', 'Left', { flameGraphSymbolLabel: 'name', flameGraphTextAlign: 'left' }],
    ['Name', 'Right', { flameGraphSymbolLabel: 'name', flameGraphTextAlign: 'right' }],
  ] as const)('long Go and Java symbols: Symbol label %s, Text align %s', async (_label, _align, options) => {
    const { defaultEvents, seriesEvents } = await renderFlameGraph(
      profile([
        [0, 100, 'total'],
        [1, 52, 'github.com/grafana/mimir/pkg/storegateway.(*BucketStore).Series'],
        [2, 35, 'encoding/json.(*structEncoder).(encoding/json.encode)-fm'],
        [2, 17, 'github.com/cespare/xxhash/v2.Sum64'],
        [1, 48, 'java/util/concurrent/ThreadPoolExecutor$Worker.run'],
        [2, 38, 'org/springframework/web/servlet/DispatcherServlet.doDispatch'],
        [3, 12, 'java/util/concurrent/locks/LockSupport.park'],
      ]),
      { options }
    );
    expect(normalizeCanvasEvents(seriesEvents)).toMatchCanvasSnapshot(defaultEvents, { width, height });
  });
});
