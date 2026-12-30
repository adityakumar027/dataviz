// The spec of a panel type: one JSON Schema (draft 2020-12) for the panel object of a v1 dashboard. It comes from the
// options builder of the panel. `panelSpec.test.ts` compares the result with the checked-in `<panel id>.json`.
// The format is in https://github.com/grafana/dataviz/issues/926.
// https://json-schema.org/draft/2020-12
import { PanelOptionsEditorBuilder, type PanelPlugin } from '@grafana/data';
import {
  BigValueGraphMode,
  GraphThresholdsStyleMode,
  HeatmapCalculationMode,
  HeatmapCellLayout,
  type LineStyle,
  type MapLayerOptions,
  ScaleDistribution,
  type ScaleDistributionConfig,
  TooltipDisplayMode,
  VizOrientation,
} from '@grafana/schema';
import { type RelationsLabelOverflow } from 'editor/relations/types';
import { type EditorMode } from 'editor/types';
import { editorSchema, object, SCHEMAS, type ValueSchema } from 'renderer/chartOptions';
import { type PanelOptions } from 'types';
import { common, objectOf, oneOf } from './commonSpec';

type XYSeriesConfig = NonNullable<PanelOptions['series']>[number];

interface PanelSource {
  plugin: PanelPlugin;
  manifest: { id: string; name: string; dependencies: { grafanaDependency: string } };
}

const number: ValueSchema = { type: 'number' };
const reducers: ValueSchema = { type: 'array', items: common('reducer') };
const scale = objectOf<ScaleDistributionConfig>(
  { type: { enum: Object.values(ScaleDistribution) }, log: number, linearThreshold: number },
  ['type']
);
/** An axis bound of core Heatmap, which a dashboard has as a number or a text (`parseBound`). */
const heatmapBound: ValueSchema = { type: ['number', 'string', 'null'] };
/** A field or a frame of an XY series. The `options` of a matcher can have each type. */
const xyMatcher = object({ matcher: object({ id: { type: 'string' }, options: {} }, ['id']) }, ['matcher']);

/**
 * The schemas that are not in `SCHEMAS`, or that accept more. `SCHEMAS` has only the values that the Renderer
 * applies, and a dashboard can have each value of the installed Grafana.
 */
const PANEL_SCHEMAS: Record<string, ValueSchema> = {
  'reduceOptions.calcs': reducers,
  'legend.calcs': reducers,
  centerValueReducer: common('reducer'),
  // The migration of the panel changes `break` and `breakAll` of an old dashboard to `truncate`.
  relationsLabelOverflow: oneOf<RelationsLabelOverflow>({ none: true, truncate: true, break: true, breakAll: true }),
  // Pixels, or a text with a unit, for example `35%`.
  'legend.width': { type: ['number', 'string'] },
  // The switch saves 24 for on and -1 for off.
  'annotations.clustering': number,
  // The editor also saves 0, which is the same as no value.
  bucketCount: { type: 'integer', minimum: 0 },
  // Saved for the volume of a candlestick, which the panel does not draw yet.
  'fields.volume': { type: 'string' },
  // The picker has four values, and the panel reads each number of pixels.
  xTickLabelSpacing: number,
  // The picker does not have `api`, which is for dashboard JSON only.
  editorMode: oneOf<EditorMode>({ default: true, advanced: true, api: true }),
  'custom.scaleDistribution': scale,
  // A switch from core Time series keeps each line style and each thresholds style of core (`timeseriesAdapter`).
  'custom.lineStyle': objectOf<LineStyle>({
    fill: oneOf<NonNullable<LineStyle['fill']>>({ solid: true, dash: true, dot: true, square: true, accessible: true }),
    dash: { type: 'array', items: number },
  }),
  'custom.thresholdsStyle.mode': { enum: Object.values(GraphThresholdsStyleMode) },
  'calculation.yBuckets.scale': scale,
  'rowsFrame.yBucketScale': scale,
  'yAxis.min': heatmapBound,
  'yAxis.max': heatmapBound,
  // `type` and `name` are not required: the option defaults of a new panel have a layer with neither (`resolveLayers`).
  layers: {
    type: 'array',
    items: objectOf<MapLayerOptions>({
      type: { enum: ['markers', 'heatmap', 'route', 'geojson'] },
      name: { type: 'string' },
      config: { type: 'object' },
      location: { type: 'object' },
      filterData: { type: 'object' },
      opacity: { type: 'number', minimum: 0, maximum: 1 },
      tooltip: { type: 'boolean' },
      noRepeat: { type: 'boolean' },
    }),
  },
  // In a saved dashboard, `null` is the same as no value.
  min: { type: ['number', 'null'] },
  max: { type: ['number', 'null'] },
  decimals: { ...SCHEMAS.decimals, type: ['integer', 'null'] },
  color: common('color'),
  thresholds: common('thresholds'),
  mappings: common('mappings'),
  links: { type: 'array', items: { type: 'object' } },
  filterable: { type: 'boolean' },
};

/** The registered paths that have no saved value of their own, because the editor writes other options. */
const EDITOR_ONLY = ['annotations', 'layers[0]'];

/** The options that the "Hide lines and areas" editor of the annotations writes. */
const ANNOTATION_STYLE = { 'annotations.lines.width': number, 'annotations.regions.opacity': number };

/** The legend options that each panel with a legend reads (`useLegend`), and that not each panel registers. */
const LEGEND_OPTIONS = {
  'legend.calcs': reducers,
  'legend.sortBy': { type: 'string' },
  'legend.sortDesc': { type: 'boolean' },
};

/** A panel with no "All" tooltip reads a saved `multi` as `single` (`buildPanelTooltip`). */
const SINGLE_TOOLTIP = { 'tooltip.mode': { enum: [TooltipDisplayMode.Multi] } };

/**
 * The options that a panel reads or saves and that its options builder does not register, by panel id and path.
 * The values of a registered path are added to the values of its editor.
 */
const SAVED_OPTIONS: Record<string, Record<string, ValueSchema>> = {
  'grafana-echartscartesian-panel': {
    ...ANNOTATION_STYLE,
    // `stackSeries` is from before `stacking` (`resolvePanelStacking`).
    stackSeries: { type: 'boolean' },
    // The series configs of core XY chart (`applySeriesMapping`).
    series: {
      type: 'array',
      items: objectOf<XYSeriesConfig>({
        name: object({ fixed: { type: 'string' } }),
        frame: xyMatcher,
        x: xyMatcher,
        y: xyMatcher,
        size: xyMatcher,
        color: xyMatcher,
      }),
    },
  },
  // The options of core Heatmap that a switch from core Heatmap copies (`heatmapAdapter`).
  'grafana-echartsheatmap-panel': {
    ...ANNOTATION_STYLE,
    seriesType: { const: 'heatmap' },
    'calculation.xBuckets.mode': { enum: Object.values(HeatmapCalculationMode) },
    'calculation.xBuckets.scale': scale,
    'calculation.yBuckets.mode': { enum: Object.values(HeatmapCalculationMode) },
    'rowsFrame.layout': { enum: Object.values(HeatmapCellLayout) },
    selectionMode: oneOf<NonNullable<PanelOptions['selectionMode']>>({ x: true, y: true, xy: true }),
  },
  // The suggestions of a panel save the series type. A switch from another panel type keeps the orientation.
  'grafana-echartsgauge-panel': {
    seriesType: { const: 'gauge' },
    orientation: { enum: Object.values(VizOrientation) },
  },
  'grafana-echartsgeo-panel': { seriesType: { const: 'map' } },
  'grafana-echartshierarchy-panel': SINGLE_TOOLTIP,
  'grafana-echartsmultivariate-panel': SINGLE_TOOLTIP,
  // A switch from core Stat keeps the graph mode `line`, and the panel draws it as `area`.
  'grafana-echartsstat-panel': {
    seriesType: { const: 'stat' },
    graphMode: { enum: Object.values(BigValueGraphMode) },
  },
  'grafana-echartsstatetimeline-panel': { seriesType: { const: 'custom' } },
  'grafana-echartsstatushistory-panel': { seriesType: { const: 'custom' } },
  'grafana-echartsstream-panel': { ...SINGLE_TOOLTIP, seriesType: { const: 'themeRiver' } },
  // The panel saves the pan and the zoom (`useRelationsPersistence`).
  'grafana-relations-panel': {
    ...SINGLE_TOOLTIP,
    relationsViewZoom: number,
    relationsViewCenter: { type: 'array', items: number, minItems: 2, maxItems: 2 },
  },
};

const enumOf = (schema?: ValueSchema): unknown[] => (Array.isArray(schema?.enum) ? schema.enum : []);

/** The schema of two editors of one path, or of an editor and `SAVED_OPTIONS`: it accepts the values of both. */
const merge = (first: ValueSchema | undefined, second: ValueSchema): ValueSchema => ({
  ...first,
  ...second,
  ...(second.enum !== undefined && { enum: [...new Set([...enumOf(first), ...enumOf(second)])] }),
});

/** The schema of an object with the option at each path. A path with dots is a nested object. */
function nest(schemas: Record<string, ValueSchema>): ValueSchema {
  const properties: Record<string, ValueSchema> = {};
  const nested: Record<string, Record<string, ValueSchema>> = {};
  for (const [path, schema] of Object.entries(schemas)) {
    const [key, ...rest] = path.split('.');
    if (rest.length === 0) {
      properties[key] = schema;
    } else {
      (nested[key] ??= {})[rest.join('.')] = schema;
    }
  }
  for (const [key, group] of Object.entries(nested)) {
    properties[key] = nest(group);
  }
  return object(properties);
}

/** The spec of a panel. It throws when a registered option has no schema. */
export function panelSpec({ plugin, manifest: { id, name, dependencies } }: PanelSource) {
  const problems: string[] = [];
  const schemas = (items: Array<[string, Parameters<typeof editorSchema>[0]]>) => {
    const result: Record<string, ValueSchema> = {};
    for (const [path, item] of items.filter(([path]) => !EDITOR_ONLY.includes(path))) {
      const schema = PANEL_SCHEMAS[path] ?? SCHEMAS[path] ?? editorSchema(item);
      if (schema === undefined) {
        problems.push(path);
      }
      // A path can have two editors, for example `funnelLabelPosition`. `showIf` shows one of them.
      result[path] = merge(result[path], {
        ...schema,
        ...(item.defaultValue !== undefined && { default: item.defaultValue }),
      });
    }
    return result;
  };

  const builder = new PanelOptionsEditorBuilder<Record<string, unknown>>();
  plugin.getPanelOptionsSupplier()(builder, { data: [], options: {} });
  const options = schemas(builder.getItems().map((item) => [item.path, item]));
  const fieldOptions = schemas(plugin.fieldConfigRegistry.list().map((item) => [item.id, item]));
  if (problems.length > 0) {
    throw new Error(`${id}: add a schema to PANEL_SCHEMAS in src/spec/panelSpec.ts for ${problems.join(', ')}`);
  }
  for (const [path, schema] of Object.entries(SAVED_OPTIONS[id] ?? {})) {
    options[path] = merge(options[path], schema);
  }

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: name,
    // No panel version: a release does not change the checked-in file. The published spec needs the version.
    'x-panel': { id, grafanaDependency: dependencies.grafanaDependency },
    type: 'object',
    required: ['type'],
    properties: {
      type: { const: id },
      options: nest({ ...('legend.showLegend' in options && LEGEND_OPTIONS), ...options }),
      fieldConfig: {
        type: 'object',
        properties: {
          defaults: { $ref: '#/$defs/fieldOptions' },
          overrides: { type: 'array', items: common('override') },
        },
      },
    },
    $defs: {
      fieldOptions: nest({
        custom: { type: 'object' },
        // The dashboard variable of a field option, by option id. No panel registers it.
        varMappings: { type: 'object', additionalProperties: { type: 'string' } },
        ...fieldOptions,
      }),
    },
  };
}
