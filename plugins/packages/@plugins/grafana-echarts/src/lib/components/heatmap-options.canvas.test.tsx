import { normalizeCanvasEvents } from 'test/canvas';
import { renderHeatmap } from 'test/heatmapCanvas';
import { HEATMAP_OPTION_BASELINES, type Layout } from 'test/heatmapOptionBaselines';
import { height, width } from 'test/panel';

// One baseline for each option that changes the chart and has none in `heatmap.canvas.test.tsx`, in each layout.
// `test/heatmapOptionBaselines.ts` lists the options. `test/heatmapOptionCoverage.test.ts` fails for an option without an entry.
const baselines = Object.entries(HEATMAP_OPTION_BASELINES).flatMap(([option, layouts]) =>
  (Object.entries(layouts) as Array<[Layout, (typeof layouts)[Layout]]>).flatMap(([layout, entry]) =>
    'baseline' in entry ? [[`${option} (${layout})`, layout, entry.baseline] as const] : []
  )
);

describe('heatmap option baselines', () => {
  it.each(baselines)('%s', async (_name, layout, { frame, options, layer }) => {
    const { seriesEvents, defaultEvents, axisEvents } = await renderHeatmap([frame], {
      heatmapLayout: layout,
      ...options,
    });
    // Commit the layers that the option changes; the other layers are viewer-only context.
    const [committed, context] =
      layer === 'both'
        ? [[...defaultEvents, ...seriesEvents], []]
        : layer === 'default'
          ? [defaultEvents, seriesEvents]
          : [seriesEvents, defaultEvents];
    expect(normalizeCanvasEvents(committed)).toMatchCanvasSnapshot([...context, ...axisEvents], { width, height });
  });
});
