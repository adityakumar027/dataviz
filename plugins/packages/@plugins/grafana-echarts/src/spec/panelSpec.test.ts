// The checked-in specs against the options builder of each panel. To write the files again:
// UPDATE_PANEL_SPECS=1 pnpm exec jest src/spec/panelSpec.test.ts
import { execFileSync } from 'child_process';
import { globSync, readFileSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { PanelPlugin } from '@grafana/data';
// https://ajv.js.org/json-schema.html#draft-2020-12
import Ajv2020 from 'ajv/dist/2020';
import { CARTESIAN_PRESETS } from 'modules/cartesian/presets';
import { MULTIVARIATE_PRESETS } from 'modules/multivariate/presets';
import { RELATIONS_PRESETS } from 'modules/relations/presets';
import { STAT_PRESETS } from 'modules/stat/presets';
import { ADAPTERS } from 'renderer/adapters';
import { COMMON_FILE, COMMON_SPEC } from './commonSpec';
import { panelSpec } from './panelSpec';

interface ProvisionedPanel {
  type: string;
  panels?: ProvisionedPanel[];
}

const STAT = 'grafana-echartsstat-panel';
const readJson = (file: string) => JSON.parse(readFileSync(join(__dirname, file), 'utf8'));

/** Each panel of `src/modules/`. */
const PANELS = globSync('*/plugin.json', { cwd: join(__dirname, '../modules') })
  .sort()
  .map((file) => {
    const manifest: Parameters<typeof panelSpec>[0]['manifest'] = readJson(`../modules/${file}`);
    return { plugin: ADAPTERS[manifest.id].plugin, manifest };
  });

const SPECS = [
  { file: COMMON_FILE, spec: COMMON_SPEC },
  ...PANELS.map((panel) => ({ file: `${panel.manifest.id}.json`, spec: panelSpec(panel) })),
];

if (process.env.UPDATE_PANEL_SPECS) {
  SPECS.forEach(({ file, spec }) => writeFileSync(join(__dirname, file), JSON.stringify(spec)));
  // `pnpm run format` checks the files.
  execFileSync('pnpm', ['exec', 'prettier', '--write', ...SPECS.map(({ file }) => join(__dirname, file))]);
}

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
ajv.addKeyword('x-panel');
// https://ajv.js.org/guide/combining-schemas.html
ajv.addSchema(readJson(COMMON_FILE));
const validators = new Map(
  PANELS.map(({ manifest: { id } }) => [id, ajv.compile<object>(readJson(`${id}.json`))] as const)
);

/** The errors of a panel object against the checked-in spec of the panel `id`, as `<path> <keyword>`. */
function specErrors(id: string, panel: object) {
  const validate = validators.get(id);
  if (!validate) {
    throw new Error(`${id} has no spec`);
  }
  // As JSON: a dashboard has no `undefined` and no `-Infinity`.
  validate(JSON.parse(JSON.stringify(panel)));
  return (
    (validate.errors ?? [])
      // An `if` error says only that a `then` failed. The error of the `then` has the cause.
      .filter((error) => error.keyword !== 'if')
      .map((error) => `${error.instancePath} ${error.keyword}`)
  );
}

describe('panelSpec', () => {
  it.each(SPECS)('gives the checked-in $file', ({ file, spec }) => {
    // As JSON: the default of the first step of `thresholds` is `-Infinity`, which is `null` in the file.
    expect(readJson(file)).toEqual(JSON.parse(JSON.stringify(spec)));
  });

  it('names a registered option that has no schema', () => {
    const plugin = new PanelPlugin(null).setPanelOptions((builder) =>
      builder.addCustomEditor({ id: 'new', path: 'new.option', name: 'New', editor: () => null })
    );
    const manifest = { id: 'test-panel', name: 'Test', dependencies: { grafanaDependency: '>=13.1.0' } };
    expect(() => panelSpec({ plugin, manifest })).toThrow(/test-panel: .* for new\.option$/);
  });
});

/** The panels of the provisioned dashboards, also the panels in a row. `local` and `gdev` are not in the repo. */
const PROVISIONED = globSync('{provisioning,lgtm/provisioning}/**/*.json', { cwd: join(__dirname, '../..') })
  .filter((file) => !/dashboards\/(local|gdev)\//.test(file))
  .flatMap((file) => {
    const panels: ProvisionedPanel[] = readJson(`../../${file}`).panels ?? [];
    return panels
      .flatMap((panel) => [panel, ...(panel.panels ?? [])])
      .map((panel) => ({ ...panel, file: basename(file) }));
  });

/** The wrong values that a dashboard has on purpose. */
const WRONG_ON_PURPOSE = [
  // The histogram reads a negative bucket count or size as no value, as core Histogram.
  'cartesian-histogram-parity.json /options/bucketCount minimum',
  'cartesian-histogram-parity.json /options/bucketSize minimum',
];

describe.each(PANELS)('the spec of $manifest.id', ({ plugin, manifest: { id } }) => {
  it('accepts a new panel, with the default of each option', () => {
    expect(Object.keys(plugin.defaults)).not.toEqual([]);
    expect(specErrors(id, { type: id, options: plugin.defaults, fieldConfig: plugin.fieldConfigDefaults })).toEqual([]);
  });

  // An option that the panel does not have is not an error here: a dashboard can have the options of a core panel.
  it('accepts the values of the provisioned panels', () => {
    const panels = PROVISIONED.filter((panel) => panel.type === id);
    expect(panels.length).toBeGreaterThan(0);
    const errors = panels.flatMap(({ file, ...panel }) => specErrors(id, panel).map((error) => `${file} ${error}`));
    expect(
      errors.filter((error) => !error.endsWith(' additionalProperties') && !WRONG_ON_PURPOSE.includes(error))
    ).toEqual([]);
  });
});

it.each([
  ...CARTESIAN_PRESETS.map((preset) => ({ id: 'grafana-echartscartesian-panel', preset })),
  ...STAT_PRESETS.map((preset) => ({ id: STAT, preset })),
  ...RELATIONS_PRESETS.map((preset) => ({ id: 'grafana-relations-panel', preset })),
  ...MULTIVARIATE_PRESETS.map((preset) => ({ id: 'grafana-echartsmultivariate-panel', preset })),
])('the spec of $id accepts the preset $preset.name', ({ id, preset: { options, fieldConfig } }) => {
  expect(specErrors(id, { type: id, options, fieldConfig })).toEqual([]);
});

// The options that a panel reads or saves, and that its options builder does not register or limits to fewer values.
describe('saved options', () => {
  it.each([
    ['cartesian', 'hidden annotation lines', { annotations: { lines: { width: 0 }, regions: { opacity: 0 } } }],
    ['cartesian', 'annotation clustering', { annotations: { clustering: -1, multiLane: true } }],
    ['cartesian', 'stacking from before the Stacking option', { stackSeries: true }],
    ['cartesian', 'a legend width in percent', { legend: { width: '35%' } }],
    ['cartesian', 'the editor mode for JSON only', { editorMode: 'api' }],
    ['cartesian', 'a label spacing that the picker does not have', { xTickLabelSpacing: 10 }],
    ['cartesian', 'an empty bucket count', { bucketCount: 0 }],
    ['gauge', 'the orientation of the previous panel', { orientation: 'horizontal' }],
    ['geo', 'a layer with no type', { layers: [{ config: { showLegend: true } }] }],
    ['heatmap', 'a text as an axis bound', { yAxis: { min: '20', max: 50 } }],
    [
      'heatmap',
      'the calculation of core',
      {
        calculation: {
          xBuckets: { mode: 'count', value: '10', scale: { type: 'symlog', log: 2, linearThreshold: 1 } },
          yBuckets: { mode: 'size', scale: { type: 'symlog', log: 2, linearThreshold: 1 } },
        },
      },
    ],
    ['heatmap', 'the rows of core', { rowsFrame: { layout: 'le', yBucketScale: { type: 'symlog', log: 2 } } }],
    ['heatmap', 'the selection mode of core', { selectionMode: 'xy' }],
    ['heatmap', 'hidden annotation lines', { annotations: { lines: { width: 0 }, regions: { opacity: 0 } } }],
    ['multivariate', 'the legend options of core', { legend: { calcs: ['max'], sortBy: 'Max', sortDesc: true } }],
    ['parttowhole', 'a label position of a horizontal funnel', { funnelLabelPosition: 'top' }],
    ['parttowhole', 'a label position of a vertical funnel', { funnelLabelPosition: 'left' }],
    ['stat', 'the line graph mode of core', { graphMode: 'line' }],
  ])('the %s spec accepts %s', (panel, _, options) => {
    const id = `grafana-echarts${panel}-panel`;
    expect(specErrors(id, { type: id, options })).toEqual([]);
  });

  it.each([
    ['grafana-echartsgauge-panel', 'gauge'],
    ['grafana-echartsgeo-panel', 'map'],
    ['grafana-echartsheatmap-panel', 'heatmap'],
    ['grafana-echartsstat-panel', 'stat'],
    ['grafana-echartsstatetimeline-panel', 'custom'],
    ['grafana-echartsstatushistory-panel', 'custom'],
    ['grafana-echartsstream-panel', 'themeRiver'],
  ])('the spec of %s accepts only the series type %s of its suggestions', (id, seriesType) => {
    expect(specErrors(id, { type: id, options: { seriesType } })).toEqual([]);
    expect(specErrors(id, { type: id, options: { seriesType: 'line' } })).toEqual(['/options/seriesType const']);
  });

  it.each([
    'grafana-echartshierarchy-panel',
    'grafana-echartsmultivariate-panel',
    'grafana-echartsstream-panel',
    'grafana-relations-panel',
  ])('the spec of %s accepts the All tooltip of an old dashboard', (id) => {
    expect(specErrors(id, { type: id, options: { tooltip: { mode: 'multi' } } })).toEqual([]);
  });

  it('the relations spec accepts the view that the panel saves', () => {
    const id = 'grafana-relations-panel';
    const errors = (options: object) => specErrors(id, { type: id, options });
    expect(errors({ relationsViewZoom: 1.5, relationsViewCenter: [10, -20.5] })).toEqual([]);
    expect(errors({ relationsViewCenter: [10] })).toEqual(['/options/relationsViewCenter minItems']);
  });

  it.each(['break', 'breakAll'])(
    'the relations spec accepts the label overflow %s, which the panel migrates',
    (value) => {
      const id = 'grafana-relations-panel';
      expect(specErrors(id, { type: id, options: { relationsLabelOverflow: value } })).toEqual([]);
    }
  );

  it.each([
    ['accepts a symlog scale', { scaleDistribution: { type: 'symlog', log: 10, linearThreshold: 1 } }, []],
    ['accepts the accessible line style of core', { lineStyle: { fill: 'accessible' } }, []],
    ['accepts the thresholds style of core for the series', { thresholdsStyle: { mode: 'series' } }, []],
    ['rejects a wrong name', { lineWidht: 2 }, ['/fieldConfig/defaults/custom additionalProperties']],
  ])('the custom field options of the cartesian spec: %s', (_, custom, errors) => {
    const id = 'grafana-echartscartesian-panel';
    expect(specErrors(id, { type: id, fieldConfig: { defaults: { custom } } })).toEqual(errors);
  });
});

// The parts that each spec has.
describe('the spec of the stat panel', () => {
  it.each([
    ['an option that a suggestion saves', { options: { seriesType: 'stat' } }],
    [
      'a color mode that the Renderer does not support',
      {
        fieldConfig: {
          defaults: { color: { mode: 'gradient', fixedColor: 'blue', gradientColorTo: 'red', reverse: true } },
        },
      },
    ],
    [
      'a threshold from a dashboard variable',
      {
        fieldConfig: {
          defaults: { thresholds: { mode: 'absolute', steps: [{ value: 80, color: 'red', valueExpr: '$limit' }] } },
        },
      },
    ],
    [
      'a base threshold that the dashboard API returns with no value',
      {
        fieldConfig: {
          defaults: { thresholds: { mode: 'absolute', steps: [{ color: 'green' }, { value: 80, color: 'red' }] } },
        },
      },
    ],
    [
      'a range mapping that the dashboard API returns with no open end',
      { fieldConfig: { defaults: { mappings: [{ type: 'range', options: { to: -5, result: { text: 'Low' } } }] } } },
    ],
    [
      'a field option from a dashboard variable',
      { fieldConfig: { defaults: { min: 0, varMappings: { min: '$min' } } } },
    ],
    ['a field option with no value', { fieldConfig: { defaults: { min: null, max: null, decimals: null } } }],
    ['the other keys of a panel', { title: 'CPU', gridPos: { x: 0, y: 0, w: 12, h: 8 }, targets: [{ refId: 'A' }] }],
    [
      'an override',
      {
        fieldConfig: {
          overrides: [{ matcher: { id: 'byName', options: 'A' }, properties: [{ id: 'unit', value: 'short' }] }],
        },
      },
    ],
  ])('accepts %s', (_, panel) => {
    expect(specErrors(STAT, { type: STAT, ...panel })).toEqual([]);
  });

  it.each([
    ['a panel of another type', { type: 'stat' }, '/type const'],
    ['a wrong option name', { options: { colourMode: 'value' } }, '/options additionalProperties'],
    ['a wrong nested name', { options: { text: { size: 12 } } }, '/options/text additionalProperties'],
    ['a value that is not permitted', { options: { colorMode: 'red' } }, '/options/colorMode enum'],
    ['a wrong reducer', { options: { reduceOptions: { calcs: ['avg'] } } }, '/options/reduceOptions/calcs/0 enum'],
    [
      'a wrong color mode',
      { fieldConfig: { defaults: { color: { mode: 'palete-classic' } } } },
      '/fieldConfig/defaults/color/mode enum',
    ],
    ['a number above the limit', { options: { text: { titleSize: 201 } } }, '/options/text/titleSize maximum'],
    [
      'a wrong field option',
      { fieldConfig: { defaults: { units: 'short' } } },
      '/fieldConfig/defaults additionalProperties',
    ],
    [
      'a wrong name in a value mapping',
      { fieldConfig: { defaults: { mappings: [{ type: 'value', options: { '9': { txt: 'Critical' } } }] } } },
      '/fieldConfig/defaults/mappings/0/options/9 additionalProperties',
    ],
    [
      'a wrong type of value mapping',
      { fieldConfig: { defaults: { mappings: [{ type: 'valu', options: {} }] } } },
      '/fieldConfig/defaults/mappings/0/type enum',
    ],
    [
      'an override with no matcher',
      { fieldConfig: { overrides: [{ properties: [] }] } },
      '/fieldConfig/overrides/0 required',
    ],
  ])('rejects %s', (_, panel, error) => {
    expect(specErrors(STAT, { type: STAT, ...panel })).toEqual([error]);
  });
});
