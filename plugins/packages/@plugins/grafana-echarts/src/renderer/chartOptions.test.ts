// The checked-in `chartOptions.json` against the options builder of each panel. `pnpm run check:renderer` runs
// this file too. To write the file again: UPDATE_CHART_OPTIONS=1 pnpm exec jest src/renderer/chartOptions.test.ts
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import chartTypes from '@grafana/viz-contract/registry/chart-types.json';
// https://ajv.js.org/json-schema.html#draft-2020-12
import Ajv2020 from 'ajv/dist/2020';
import { type SeriesType } from 'editor/types';
import { applyEditorModeDefaults } from 'lib/echarts/options/editorMode';
import { PATHS_HIDDEN_IN_HISTOGRAM } from 'lib/grafana/editor/cartesian/histogram';
import { heatmapAdapter } from 'lib/grafana/panelChange/heatmap';
import { fixtureSpec } from 'test/rendererFixtures';
import {
  type ChartOptionLists,
  chartOptions,
  CORE,
  isAtOrInside,
  LEFT_OUT,
  registeredFieldOptions,
  registeredPanelOptions,
  rowOptions,
} from './chartOptions';
import { ADAPTERS } from './adapters';
import { parseSpec } from './parseSpec';
import { preparePanel } from './toPanelProps';

const FILE = join(__dirname, 'chartOptions.json');

if (process.env.UPDATE_CHART_OPTIONS) {
  writeFileSync(FILE, JSON.stringify(chartOptions()));
  // `pnpm run format` checks the file.
  execFileSync('pnpm', ['exec', 'prettier', '--write', FILE]);
}
const charts: Record<string, ChartOptionLists> = JSON.parse(readFileSync(FILE, 'utf8'));

describe('chartOptions.json', () => {
  // contract-rule: delivery.16. The lists are the registered options, in the builder order.
  // contract-rule: delivery.18. Each option has the schema of its editor, or a schema of `SCHEMAS`.
  // contract-rule: delivery.22. A field option is one entry, with its id as the path.
  // contract-rule: delivery.25. An entry has the `core` of the reviewed `CORE` list, and no other entry has one.
  it('is the output of the options builder', () => {
    // As JSON: a default of `-Infinity`, for example the first step of `thresholds`, is `null` in the file.
    expect(charts).toEqual(JSON.parse(JSON.stringify(chartOptions())));
  });

  // contract-rule: delivery.39. A chart has the presets of its panel that do not set a different chart, with
  // only the values of its lists.
  it('gives each chart the presets of its panel', () => {
    const names = (chart: string) => charts[chart].presets?.map((preset) => preset.name);
    // No `time-network`: it needs `relationsTimeSlider`, which the builder hides with no data.
    expect(names('nodeGraph')).toEqual(['service-topology', 'circular-network']);
    expect(names('sankey')).toEqual(['weighted-flow']);
    expect(names('chord')).toEqual(['mutual-relations']);
    // No `list`: it needs `wideLayout`, which the builder hides for the default text mode.
    expect(names('stat')).toHaveLength(7);
    expect(names('stat')).not.toContain('list');
    expect(names('timeseries')).toEqual([
      'single-fill',
      'smooth-scheme',
      'dashed-threshold',
      'step-fill',
      'line-fill',
      'line-hue',
      'line-scheme',
      'threshold-scheme',
      'lines-with-points',
      'stacked-lines',
      'stacked-100',
    ]);
    expect(names('barchart')).toEqual(['stacked-bars', 'palette-classic', 'palette-classic-stacked']);
    expect(names('histogram')).toBeUndefined();
    expect(charts.parallel.presets).toEqual([
      {
        name: 'parallel',
        description: 'One smooth line for each row',
        options: { parallelSmooth: true, parallelLayout: 'horizontal', parallelLineOpacity: 100 },
      },
    ]);
    expect(charts.stat.presets?.[4].fieldConfig).toEqual({ color: { mode: 'fixed', fixedColor: 'blue' } });
  });

  // contract-rule: delivery.18. Grafana draws an unknown color mode with the thresholds colors, and ignores a
  // mapping of an unknown type, with no error. The schemas accept only the values that have an effect.
  it('accepts only the color modes and the mapping types of Grafana', () => {
    const ajv = new Ajv2020({ strict: false });
    const accepts = (path: string, value: unknown) =>
      ajv.validate(charts.timeseries.fieldConfig.find((option) => option.path === path)?.schema ?? false, value);
    expect(accepts('color', { mode: 'palette-classic' })).toBe(true);
    expect(accepts('color', { mode: 'palete-classic' })).toBe(false);
    expect(accepts('mappings', [{ type: 'value', options: {} }])).toBe(true);
    expect(accepts('mappings', [{ type: 'valu', options: {} }])).toBe(false);
  });

  describe.each(chartTypes.charts)('$name', (row) => {
    const { options, fieldConfig } = charts[row.name];
    const registered = registeredPanelOptions(row);
    const rowPaths = Object.keys(rowOptions(row));

    // contract-rule: delivery.19. A registered option that the builder shows is in the file or has a reason.
    // contract-rule: renderer.68. The file has the options of each tier.
    it('has each registered panel option that the builder shows', () => {
      const missing = registered
        .filter(({ tier }) => tier !== undefined)
        .map(({ item }) => item.path)
        .filter(
          (path) =>
            !options.some((option) => isAtOrInside(option.path, path)) &&
            !(path in LEFT_OUT) &&
            !rowPaths.some((rowPath) => isAtOrInside(path, rowPath))
        );
      expect(missing).toEqual([]);
    });

    // contract-rule: delivery.19. A path of the `options` list is a registered panel option, or is inside one.
    it('has only registered panel options', () => {
      const unknown = options
        .map((option) => option.path)
        .filter((path) => !registered.some(({ item }) => isAtOrInside(path, item.path)));
      expect(unknown).toEqual([]);
    });

    // contract-rule: delivery.19. A path of the `fieldConfig` list is the id of a registered field option.
    // contract-rule: delivery.17. Only the histogram leaves out the field options that its editor hides.
    it('has each registered field option that the chart reads, by its id', () => {
      const unread = row.name === 'histogram' ? PATHS_HIDDEN_IN_HISTOGRAM.map((path) => `custom.${path}`) : [];
      const registeredIds = registeredFieldOptions(row).map((item) => item.id);
      expect(registeredIds).toEqual(expect.arrayContaining(unread));
      const ids = registeredIds.filter((id) => !(id in LEFT_OUT) && !unread.includes(id));
      expect(fieldConfig.map((option) => option.path)).toEqual(ids);
    });

    // contract-rule: renderer.68. In the Default editor mode the panel draws each `advanced` option with its
    // default. The Renderer draws in the Advanced mode, also when the viz spec sets the Default mode.
    it('gives the panel options that the editor mode does not reset', () => {
      const spec = fixtureSpec(`smoke-${row.name}`) as { panel: { options?: object } };
      spec.panel.options = { ...spec.panel.options, editorMode: 'default' };
      const parsed = parseSpec(spec);
      if (!parsed.ok) {
        throw new Error(parsed.error.message);
      }
      const drawn = preparePanel(parsed.spec, ADAPTERS[row.panel]).props.options;
      expect(drawn.editorMode).toBe('advanced');
      const { seriesType } = rowOptions(row);
      if (seriesType !== undefined) {
        // The same object: `applyEditorModeDefaults` resets nothing.
        expect(applyEditorModeDefaults(seriesType as SeriesType, drawn)).toBe(drawn);
      }
    });

    // contract-rule: delivery.17. The `type` argument sets the paths of the row, and a left-out option has a reason.
    it('leaves out the options of the row and of LEFT_OUT', () => {
      const leftOut = [...options, ...fieldConfig]
        .map((option) => option.path)
        .filter((path) => path in LEFT_OUT || rowPaths.some((rowPath) => isAtOrInside(path, rowPath)));
      expect(leftOut).toEqual([]);
    });
  });
});

// `CORE.heatmap` says that it has the options of the adapter of core Heatmap. A panel change in Grafana uses
// the adapter, so an item that the adapter does not copy gives a different chart in Grafana and in the Renderer.
describe('CORE.heatmap', () => {
  it.each(CORE.heatmap.options)('%s is an option that the adapter of core Heatmap copies', (item) => {
    const [chartPath, corePath = chartPath] = item.split(' > ');
    const options = corePath.split('.').reduceRight<unknown>((value, key) => ({ [key]: value }), 'value');
    const translated = heatmapAdapter.translate({ type: 'heatmap', options: options as Record<string, unknown> });
    const copied = chartPath.split('.').reduce<unknown>((value, key) => Object(value)[key], translated.options);
    expect(copied).toBe('value');
  });
});
