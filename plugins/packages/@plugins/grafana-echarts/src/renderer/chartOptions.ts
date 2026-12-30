// The `charts` of `chart-options.json` (`delivery.16`): the options of each chart that the model can set, read from
// the options builder of each panel. `chartOptions.test.ts` compares the result with the checked-in
// `chartOptions.json`, and the Renderer build copies that file. The bundle does not import this module.
// See docs/renderer.md, Chart options.
// https://grafana.com/developers/plugin-tools/how-to-guides/panel-plugins/add-panel-options
import {
  fieldColorModeRegistry,
  type FieldConfigPropertyItem,
  fieldReducers,
  PanelOptionsEditorBuilder,
  type PanelOptionsEditorItem,
  type VisualizationSuggestion,
} from '@grafana/data';
// `@grafana/schema` of `coreVersion`: the values that the core panels accept.
import { FieldColorModeId, SpecialValueMatch } from '@grafana/schema-core';
import chartTypes from '@grafana/viz-contract/registry/chart-types.json';
import { PATHS_HIDDEN_IN_HISTOGRAM } from 'lib/grafana/editor/cartesian/histogram';
import { CARTESIAN_PRESETS } from 'modules/cartesian/presets';
import { MULTIVARIATE_PRESETS } from 'modules/multivariate/presets';
import { RELATIONS_PRESETS } from 'modules/relations/presets';
import { STAT_PRESETS } from 'modules/stat/presets';
import { ADAPTERS } from './adapters';
import { migrateHistogramOption } from './adapters/echarts/histogramOption';
import { isObject } from './parseSpec';

/** The JSON Schema of an option value, with the keywords of `valueSchema` in `chart-options.schema.json` only. */
export type ValueSchema = Record<string, unknown>;

export interface ChartOption {
  path: string;
  description: string;
  tier: 'default' | 'advanced';
  default?: unknown;
  schema: ValueSchema;
  /** The place of the option in the core panel of the chart (`delivery.25`). */
  core?: { root: 'options' | 'fieldConfig'; path: string };
}

/** A preset of a chart (`delivery.39`). A key of `options` and of `fieldConfig` is the `path` of a `ChartOption`. */
export interface ChartPreset {
  name: string;
  description: string;
  options?: Record<string, unknown>;
  fieldConfig?: Record<string, unknown>;
}

export interface ChartOptionLists {
  options: ChartOption[];
  fieldConfig: ChartOption[];
  presets?: ChartPreset[];
}

/**
 * The presets of each panel that has them, by panel id: the same presets as the presets supplier of the panel
 * (`setPresetsSupplier`). The supplier picks presets for the data, and the build has no data, so a list has each
 * preset of the panel.
 */
const PRESETS: Record<string, Array<VisualizationSuggestion<Record<string, unknown>>>> = {
  'grafana-echartscartesian-panel': CARTESIAN_PRESETS,
  'grafana-echartsstat-panel': STAT_PRESETS,
  'grafana-relations-panel': RELATIONS_PRESETS,
  'grafana-echartsmultivariate-panel': MULTIVARIATE_PRESETS,
};

/**
 * The registered options that the file leaves out, with the reason for each (`delivery.17`, `delivery.19`). A key is
 * the path of a panel option or the id of a field option.
 */
export const LEFT_OUT: Record<string, string> = {
  editorMode: 'It is a setting of the panel editor: it picks the options that the editor shows.',
  links: 'The Renderer shows no data links (renderer.12).',
  filterable: 'The Renderer shows no ad-hoc filter buttons (renderer.12).',
  'custom.sourceFilterLabel':
    'It names an ad-hoc filter, and the Renderer shows no ad-hoc filter buttons (renderer.12).',
  'custom.targetFilterLabel':
    'It names an ad-hoc filter, and the Renderer shows no ad-hoc filter buttons (renderer.12).',
  'layers[0]': 'Only the panel editor reads it: it shows the parts of the first layer of `layers`.',
  relationsRememberView:
    'The panel saves the pan and the zoom in its options, and the Renderer does not change the viz spec.',
  relationsMaxMarks:
    'It replaces the automatic node and mark limits, and a large value on a large graph can freeze the browser tab.',
  mapping: 'Only a scatter panel reads it, and no chart of the Renderer is one.',
  'custom.show': 'Only a scatter on a number x axis reads it, and no chart of the Renderer is one.',
  'custom.pointShape': 'Only a scatter on a number x axis reads it, and no chart of the Renderer is one.',
  'custom.pointStrokeWidth': 'Only a scatter on a number x axis reads it, and no chart of the Renderer is one.',
  'fields.volume': 'The candlestick does not draw the volume yet.',
  calculate: 'The calculation uses the heatmap transformation of Grafana, and the Renderer has no Grafana.',
};

const string: ValueSchema = { type: 'string' };
const number: ValueSchema = { type: 'number' };
const boolean: ValueSchema = { type: 'boolean' };
export const object = (properties: Record<string, ValueSchema>, required: string[] = []): ValueSchema => ({
  type: 'object',
  properties,
  ...(required.length > 0 && { required }),
  additionalProperties: false,
});
/** `true` or `false`, or a time in milliseconds. */
const booleanOrThreshold: ValueSchema = { anyOf: [boolean, { type: 'number', minimum: 0 }] };
const numberOrNull: ValueSchema = { type: ['number', 'null'] };
/** The result of a value mapping (core `ValueMappingResult`). */
const mappingResult = object({ text: string, color: string, icon: string, index: { type: 'integer' } });
/** One kind of value mapping (core `ValueMapping`). */
const mapping = (type: string, options: ValueSchema) =>
  object({ type: { enum: [type] }, options }, ['type', 'options']);
/** The scale of a heatmap axis (`lib/grafana/editor/heatmap/ScaleEditor.tsx`). */
const heatmapScale = object({ type: { enum: ['linear', 'log'] }, log: { enum: [2, 10] } }, ['type']);

/**
 * The schema of each option whose editor does not give its values: a custom editor, or an editor of Grafana core.
 * A key is the path of a panel option or the id of a field option. A schema accepts only the values that the
 * Renderer applies (`delivery.18`).
 */
export const SCHEMAS: Record<string, ValueSchema> = {
  // Panel options.
  xField: string,
  colorByField: string,
  'fields.open': string,
  'fields.high': string,
  'fields.low': string,
  'fields.close': string,
  // The chart uses the first zone: an IANA name, `utc` or `browser` (`resolveTimeZone`).
  timezone: { type: 'array', items: string },
  hierarchyLevels: { type: 'array', items: string },
  'reduceOptions.fields': string,
  'reduceOptions.calcs': { type: 'array', items: { enum: fieldReducers.list().map((reducer) => reducer.id) } },
  // One label content, or a list of them. The default is one.
  displayLabels: {
    anyOf: [{ enum: ['percent', 'name', 'value'] }, { type: 'array', items: { enum: ['percent', 'name', 'value'] } }],
  },
  'legend.values': { type: 'array', items: { enum: ['percent', 'value'] } },
  'calculation.yBuckets.scale': heatmapScale,
  'rowsFrame.yBucketScale': heatmapScale,
  'yAxis.unit': string,
  'cellValues.unit': string,
  'heatmapColorScale.width': { anyOf: [{ type: 'number', minimum: 0 }, string] },
  relationsLayout: { enum: ['force', 'circular', 'none'] },
  relationsLinkColor: { enum: ['source', 'target', 'gradient'] },
  // The picker does not offer `break`, but a chart saved with it stays valid. The Renderer draws it as `truncate`.
  relationsLabelOverflow: { enum: ['none', 'truncate', 'break'] },
  // `MapViewConfig` of core Geomap, with the parts that `lib/grafana/editor/geo/view.ts` has.
  view: object(
    { id: string, lat: number, lon: number, zoom: number, minZoom: number, maxZoom: number, padding: number },
    ['id']
  ),
  // A layer of core Geomap. The parts of `config` differ for each layer type.
  layers: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        type: { enum: ['markers', 'heatmap', 'route', 'geojson'] },
        name: string,
        config: { type: 'object' },
        location: { type: 'object' },
        filterData: { type: 'object' },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        tooltip: boolean,
      },
      required: ['type', 'name'],
    },
  },
  // The Renderer reads 0 as no value (`sanitizeHistogramOptions`), and core Histogram makes one empty bucket.
  bucketCount: { type: 'integer', minimum: 1 },
  // Custom field options.
  'custom.scaleDistribution': object({ type: { enum: ['linear', 'log'] }, log: { enum: [2, 10] } }, ['type']),
  'custom.lineStyle': object({ fill: { enum: ['solid', 'dash', 'dot'] }, dash: { type: 'array', items: number } }),
  'custom.gradientMode': { enum: ['none', 'opacity', 'hue', 'scheme'] },
  'custom.spanNulls': booleanOrThreshold,
  'custom.insertNulls': booleanOrThreshold,
  'custom.fillBelowTo': string,
  'custom.stacking': object({ mode: { enum: ['none', 'normal', 'percent'] }, group: string }),
  // Core `HideSeriesConfig` needs the three parts.
  'custom.hideFrom': object({ tooltip: boolean, viz: boolean, legend: boolean }, ['tooltip', 'viz', 'legend']),
  // Standard field options of Grafana. A core panel gets them at the same place (`save.10`), so a schema accepts
  // only the values that Grafana of `coreVersion` accepts (`delivery.25`).
  // https://grafana.com/docs/grafana/latest/panels-visualizations/configure-standard-options/
  unit: string,
  min: number,
  max: number,
  fieldMinMax: boolean,
  decimals: { type: 'integer', minimum: 0, maximum: 15 },
  displayName: string,
  noValue: string,
  // The modes that Grafana of `coreVersion` and the Renderer have. Grafana draws an unknown mode with the
  // thresholds colors, with no error (`getFieldColorModeForField`).
  color: object(
    {
      mode: { enum: Object.values(FieldColorModeId).filter((id) => fieldColorModeRegistry.getIfExists(id)) },
      fixedColor: string,
      seriesBy: { enum: ['last', 'min', 'max'] },
    },
    ['mode']
  ),
  // The four kinds of a value mapping. A value map has one key for each value, and a schema cannot give them.
  mappings: {
    type: 'array',
    items: {
      anyOf: [
        mapping('value', { type: 'object' }),
        mapping(
          'range',
          object({ from: numberOrNull, to: numberOrNull, result: mappingResult }, ['from', 'to', 'result'])
        ),
        mapping('regex', object({ pattern: string, result: mappingResult }, ['pattern', 'result'])),
        mapping(
          'special',
          object({ match: { enum: Object.values(SpecialValueMatch) }, result: mappingResult }, ['match', 'result'])
        ),
      ],
    },
  },
  thresholds: object(
    {
      mode: { enum: ['absolute', 'percentage'] },
      steps: { type: 'array', items: object({ value: numberOrNull, color: string }, ['value', 'color']) },
    },
    ['mode', 'steps']
  ),
};

const LEGEND = ['legend.showLegend', 'legend.displayMode', 'legend.placement'];
const TOOLTIP = ['tooltip.mode', 'tooltip.maxWidth'];
const REDUCE = ['reduceOptions.values', 'reduceOptions.calcs', 'reduceOptions.fields'];
/** The axis options of core `AxisConfig`, and `hideFrom`. The cartesian panel has them for each series type. */
const AXIS = [
  'custom.axisPlacement',
  'custom.axisLabel',
  'custom.axisWidth',
  'custom.axisGridShow',
  'custom.axisColorMode',
  'custom.axisBorderShow',
  'custom.scaleDistribution',
  'custom.axisCenteredZero',
  'custom.axisSoftMin',
  'custom.axisSoftMax',
  'custom.hideFrom',
];
/** The ids of the field options that the `histogram` chart does not read (`delivery.17`). */
const UNREAD_IN_HISTOGRAM = PATHS_HIDDEN_IN_HISTOGRAM.map((path) => `custom.${path}`);

/**
 * The options of each chart that its core panel has too, in Grafana of `coreVersion` (`delivery.25`). An item is
 * the path of the option, when the core panel has it at the same path. `<path> > <core path>` gives another path.
 * An option is in a list only when each value has the same meaning in the core panel, and the core panel draws
 * the same with no value or gets the default. The check of `delivery.27` knows the types and not the meaning:
 * review each new item against the core panel. The entry of a standard field option needs no item (`save.10`).
 * Core panels: https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/
 */
export const CORE: Record<string, { options: string[]; fieldConfig: string[] }> = {
  // The same lists as the adapter of core Time series (`lib/grafana/panelChange/timeseries.ts`).
  timeseries: {
    options: [...LEGEND, 'legend.calcs', ...TOOLTIP],
    fieldConfig: [
      ...AXIS,
      'custom.transform',
      'custom.lineStyle',
      'custom.spanNulls',
      'custom.insertNulls',
      'custom.fillBelowTo',
      'custom.lineInterpolation',
      'custom.barAlignment',
      'custom.lineWidth',
      'custom.fillOpacity',
      'custom.gradientMode',
      'custom.showPoints',
      'custom.showValues',
    ],
  },
  barchart: {
    options: [
      'xField',
      'stacking',
      'orientation',
      'fullHighlight',
      'colorByField',
      'groupWidth',
      'showValues > showValue',
      'xTickLabelSpacing',
      ...LEGEND,
      'legend.calcs',
      ...TOOLTIP,
      'text.valueSize',
    ],
    fieldConfig: AXIS,
  },
  // `lib/grafana/fields/histogramStyle.ts` reads the field options as core Histogram does.
  histogram: {
    options: ['bucketCount', 'bucketSize', 'bucketOffset', 'combine', ...LEGEND, 'legend.calcs', ...TOOLTIP],
    fieldConfig: [
      ...AXIS.filter((id) => !UNREAD_IN_HISTOGRAM.includes(id)),
      'custom.stacking',
      'custom.lineWidth',
      'custom.fillOpacity',
      'custom.gradientMode',
    ],
  },
  candlestick: {
    options: ['fields.open', 'fields.high', 'fields.low', 'fields.close', ...LEGEND, 'legend.calcs', ...TOOLTIP],
    fieldConfig: AXIS,
  },
  // `reduceOptions.values` has no item: the preset of the core row sets it.
  piechart: {
    options: ['reduceOptions.calcs', 'reduceOptions.fields', 'pieType', 'sort', ...LEGEND, 'legend.values', ...TOOLTIP],
    fieldConfig: ['custom.hideFrom'],
  },
  // The same options as the adapter of core Heatmap (`lib/grafana/panelChange/heatmap.ts`).
  heatmap: {
    options: [
      'yAxis.axisPlacement',
      'yAxis.unit',
      'yAxis.decimals',
      'yAxis.min',
      'yAxis.max',
      'yAxis.axisWidth',
      'yAxis.axisLabel',
      'yAxis.reverse',
      'color.mode',
      'color.min',
      'color.max',
      'cellGap',
      'rowsFrame.layout',
      'rowsFrame.value',
      'cellValues.unit',
      'cellValues.decimals',
      'filterValues.le',
      'filterValues.ge',
      ...TOOLTIP,
      'tooltip.yHistogram',
      'tooltip.showColorScale',
    ],
    fieldConfig: [],
  },
  geomap: { options: ['view', 'controls.showZoom', 'controls.mouseWheelZoom', 'tooltip.mode'], fieldConfig: [] },
  'state-timeline': {
    options: ['mergeValues', 'showValue', 'alignValue', 'rowHeight', 'perPage', ...LEGEND, ...TOOLTIP],
    fieldConfig: ['custom.lineWidth', 'custom.fillOpacity'],
  },
  'status-history': {
    options: ['showValue', 'rowHeight', 'colWidth', 'perPage', ...LEGEND, ...TOOLTIP],
    fieldConfig: ['custom.lineWidth', 'custom.fillOpacity'],
  },
  gauge: { options: [...REDUCE, 'showThresholdMarkers'], fieldConfig: [] },
  // The same options as the adapter of core Stat (`lib/grafana/panelChange/stat.ts`).
  stat: {
    options: [
      ...REDUCE,
      'text.titleSize',
      'text.valueSize',
      'text.percentSize',
      'orientation',
      'textMode',
      'colorMode',
      'graphMode',
      'justifyMode',
      'showPercentChange',
    ],
    fieldConfig: [],
  },
};

/** The `core` of the option at `path` in a list of `CORE`, or `undefined`. */
function coreOf(root: 'options' | 'fieldConfig', path: string, chart: string): ChartOption['core'] {
  const item = CORE[chart]?.[root].find((entry) => entry.split(' > ')[0] === path);
  return item === undefined ? undefined : { root, path: item.split(' > ').pop() ?? path };
}

/** The parts of an option that the file reads. `settings` has the settings of the standard editors. */
type Item = Pick<PanelOptionsEditorItem, 'name' | 'description' | 'category'> & {
  defaultValue?: unknown;
  editor?: unknown;
  settings?: { options?: Array<{ value?: unknown }>; integer?: boolean; step?: number; min?: number; max?: number };
};

/** The schema that the standard editor of an option gives, or `undefined` for an editor with no known values. */
export function editorSchema({ editor, settings = {} }: Item): ValueSchema | undefined {
  // `fillStandardRegistries` gives each standard editor its id as the `displayName`.
  const kind = typeof editor === 'function' && 'displayName' in editor ? editor.displayName : undefined;
  switch (kind) {
    case 'boolean':
      return { type: 'boolean' };
    case 'select':
    case 'radio': {
      const values = (settings.options ?? []).map((option) => option.value).filter((value) => value !== undefined);
      return values.length > 0 ? { enum: values } : undefined;
    }
    case 'number':
    case 'slider':
      return {
        type: settings.integer || Number.isInteger(settings.step) ? 'integer' : 'number',
        ...(typeof settings.min === 'number' && { minimum: settings.min }),
        ...(typeof settings.max === 'number' && { maximum: settings.max }),
      };
    case 'text':
    case 'color':
      return { type: 'string' };
    case 'stats-picker':
      return { type: 'array', items: { enum: fieldReducers.list().map((reducer) => reducer.id) } };
    default:
      return undefined;
  }
}

/** A description is one line (`chart-options.schema.json`). An option with no description gets its editor label. */
const describe = ({ description, category, name }: Item) =>
  (description || [...(category ?? []), name].join(': ')).replace(/\s+/g, ' ').trim();

function toOption(
  path: string,
  item: Item,
  tier: ChartOption['tier'],
  problems: string[],
  core: ChartOption['core']
): ChartOption {
  const schema = SCHEMAS[path] ?? editorSchema(item);
  if (schema === undefined) {
    problems.push(`${path}: add a schema to SCHEMAS, or a reason to LEFT_OUT`);
  }
  return {
    path,
    description: describe(item),
    tier,
    ...(item.defaultValue !== undefined && { default: item.defaultValue }),
    schema: schema ?? {},
    ...(core && { core }),
  };
}

/** True when `path` is `start`, or is inside the object at `start`. */
export const isAtOrInside = (path: string, start: string) => path === start || path.startsWith(`${start}.`);

/**
 * The options of a chart row, as the panel reads them. The `histogram` row of the contract 1.41.0 has the
 * `histogram` switch, and the Renderer draws it as the `histogram` series type (`prepareECharts`).
 */
export const rowOptions = (row: (typeof chartTypes.charts)[number]): Record<string, unknown> =>
  migrateHistogramOption(row.options);

/** The registered panel options of a chart row, each with its tier, or `undefined` when the builder hides it. */
export function registeredPanelOptions(row: (typeof chartTypes.charts)[number]) {
  const { plugin } = ADAPTERS[row.panel];
  const builder = new PanelOptionsEditorBuilder<Record<string, unknown>>();
  plugin.getPanelOptionsSupplier()(builder, { data: [], options: rowOptions(row) });
  const options = { ...plugin.defaults, ...rowOptions(row) };
  const shows = (item: PanelOptionsEditorItem, editorMode: string) =>
    item.showIf === undefined || item.showIf({ ...options, editorMode }, []) === true;
  return builder.getItems().map((item) => ({
    item,
    // An advanced option shows only in the Advanced editor mode (`lib/grafana/editor/common/editor-mode.ts`).
    tier: shows(item, 'default') ? ('default' as const) : shows(item, 'advanced') ? ('advanced' as const) : undefined,
  }));
}

/** The registered field options of the panel of a chart row. */
export const registeredFieldOptions = (row: (typeof chartTypes.charts)[number]): FieldConfigPropertyItem[] =>
  ADAPTERS[row.panel].plugin.fieldConfigRegistry.list();

/**
 * The leaf paths of an object that set a value, for example `legend.placement`. A list is a leaf. `undefined` and
 * an empty list set nothing: the relations presets have `legend.calcs: []`, and the panel has no such option.
 */
const leafPaths = (value: unknown, prefix = ''): string[] =>
  Object.entries(isObject(value) ? value : {}).flatMap(([key, part]) =>
    isObject(part)
      ? leafPaths(part, `${prefix}${key}.`)
      : part === undefined || (Array.isArray(part) && part.length === 0)
        ? []
        : [`${prefix}${key}`]
  );

/** The value at `path` in `object`, or `undefined`. */
const valueAt = (object: unknown, path: string) =>
  path.split('.').reduce<unknown>((value, key) => (isObject(value) ? value[key] : undefined), object);

/** The values of `source` that the options of `list` have, by option path, or `undefined` when there are none. */
function presetValues(source: unknown, list: ChartOption[]) {
  const values = list.flatMap(({ path }) => {
    const value = valueAt(source, path);
    return value === undefined ? [] : [[path, value] as const];
  });
  return values.length > 0 ? Object.fromEntries(values) : undefined;
}

/**
 * The presets of a chart row (`delivery.39`): the presets of its panel that do not set a different chart. For
 * example, a relations preset with `seriesType: 'sankey'` is a preset of the `sankey` chart only.
 * A preset keeps only the values of the options of the lists. The other values are options of the row, of
 * `LEFT_OUT`, or of a different chart of the panel. Each other value is a problem, because the model then gets a
 * preset that is not the preset of the panel.
 */
function chartPresets(row: (typeof chartTypes.charts)[number], lists: ChartOptionLists, problems: string[]) {
  const rowValues = rowOptions(row);
  const items = registeredPanelOptions(row);
  const registered = items.map(({ item }) => item.path);
  const fieldIds = registeredFieldOptions(row).map((item) => item.id);
  const names = new Set<string>();
  // An option that the builder hides for the chart row is not in the list, so the model cannot set it.
  const hidden = items.filter(
    ({ item, tier }) =>
      tier === undefined && !(item.path in LEFT_OUT) && !Object.keys(rowValues).some((key) => item.path === key)
  );
  return (
    (PRESETS[row.panel] ?? [])
      .filter(({ options = {} }) =>
        Object.entries(rowValues).every(([key, value]) => options[key] === undefined || options[key] === value)
      )
      // A preset that changes a hidden option needs a value that the file cannot give. Without the value it is a
      // different preset, so the chart does not get it. A hidden option at its default changes nothing. A switch
      // with no default is off, so `false` is its default.
      .filter(({ options = {} }) =>
        hidden.every(({ item }) => {
          const value = valueAt(options, item.path);
          const unchanged = JSON.stringify(value) === JSON.stringify(item.defaultValue ?? false);
          return value === undefined || unchanged;
        })
      )
      .map(({ name = '', description = '', options = {}, fieldConfig }): ChartPreset => {
        // shortcut: the name comes from the display name, so a new display name is a new preset name. Give each
        // preset a fixed id when Grafana translates the display names.
        const id = name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
        const at = `PRESETS.${row.panel} ${name}`;
        if (id === '' || names.has(id) || description === '') {
          problems.push(`${at}: a preset needs a description and a name that no other preset of the chart has`);
        }
        names.add(id);
        for (const path of leafPaths(options)) {
          if (![...registered, ...Object.keys(rowValues)].some((start) => isAtOrInside(path, start))) {
            problems.push(`${at}: ${path} is not a registered panel option`);
          }
        }
        // A field option of the panel is a standard option, or a custom option (`custom.<id>`).
        for (const path of leafPaths(fieldConfig?.defaults)) {
          if (!fieldIds.some((fieldId) => isAtOrInside(path, fieldId))) {
            problems.push(`${at}: ${path} is not a registered field option`);
          }
        }
        if (fieldConfig?.overrides.length) {
          problems.push(`${at}: a preset of chart-options.json cannot have a field override`);
        }
        const values = presetValues(options, lists.options);
        const fieldValues = presetValues(fieldConfig?.defaults, lists.fieldConfig);
        return {
          name: id,
          description: description.replace(/\s+/g, ' ').trim(),
          ...(values && { options: values }),
          ...(fieldValues && { fieldConfig: fieldValues }),
        };
      })
  );
}

/** The `charts` of `chart-options.json`. It throws when a registered option has no schema. */
export function chartOptions(): Record<string, ChartOptionLists> {
  const problems: string[] = [];
  const charts = Object.fromEntries(
    chartTypes.charts.map((row) => {
      const rowPaths = Object.keys(rowOptions(row));
      const options = registeredPanelOptions(row).flatMap(({ item, tier }) =>
        // `delivery.17`: the `type` argument sets the paths of the row. The Renderer applies the options of each
        // tier (`renderer.68`, `prepareECharts`).
        tier === undefined || item.path in LEFT_OUT || rowPaths.some((path) => isAtOrInside(item.path, path))
          ? []
          : [toOption(item.path, item, tier, problems, coreOf('options', item.path, row.name))]
      );
      const fieldConfig = registeredFieldOptions(row).flatMap((item) =>
        item.id in LEFT_OUT || (row.name === 'histogram' && UNREAD_IN_HISTOGRAM.includes(item.id))
          ? []
          : [toOption(item.id, item, 'default', problems, coreOf('fieldConfig', item.id, row.name))]
      );
      // An item of `CORE` that is not an option of the chart is a mistake.
      for (const root of ['options', 'fieldConfig'] as const) {
        const paths = (root === 'options' ? options : fieldConfig).map((option) => option.path);
        for (const item of CORE[row.name]?.[root] ?? []) {
          if (!paths.includes(item.split(' > ')[0])) {
            problems.push(`CORE.${row.name}.${root} ${item}: the chart has no such option`);
          }
        }
      }
      const presets = chartPresets(row, { options, fieldConfig }, problems);
      return [row.name, { options, fieldConfig, ...(presets.length > 0 && { presets }) }];
    })
  );
  if (problems.length > 0) {
    throw new Error(`src/renderer/chartOptions.ts:\n  ${[...new Set(problems)].join('\n  ')}`);
  }
  return charts;
}
