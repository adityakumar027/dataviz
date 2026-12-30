// The adapter of the core Heatmap panel: it changes Heatmap settings into the settings of the ECharts heatmap panel.
// Core panel: https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/heatmap/
// Core options: https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/heatmap/panelcfg.cue
import { isCoreHeatmapScheme } from 'lib/echarts/options/constants';
import capabilityFile from './capabilities/heatmap.json';
import { toCapability } from './capabilityFile';
import { isObject, pick } from './objects';
import type { CorePanel, ImportAdapter } from './types';

const TARGET = 'grafana-echartsheatmap-panel';

/**
 * The core options that the heatmap panel has with the same path and the same values. An empty list of keys
 * copies the full option. A list of keys copies only those keys, because the heatmap panel does not read the
 * other keys of that option.
 */
const SAME_PATH_OPTIONS: Record<string, string[]> = {
  calculate: [],
  calculation: [],
  cellGap: [],
  filterValues: ['le', 'ge'],
  yAxis: ['axisPlacement', 'unit', 'decimals', 'min', 'max', 'axisWidth', 'axisLabel', 'reverse'],
  color: ['mode', 'fill', 'scale', 'exponent', 'steps', 'reverse', 'min', 'max'],
  rowsFrame: ['layout', 'yBucketScale', 'value'],
  cellValues: ['unit', 'decimals'],
  tooltip: ['mode', 'maxWidth', 'maxHeight', 'yHistogram', 'showColorScale'],
  annotations: ['multiLane', 'clustering', 'lines', 'regions'],
  exemplars: ['color'],
  selectionMode: [],
};

/** The scheme that core draws for a `color.scheme` that it does not know (`DEFAULT_SCHEME` in core `palettes.ts`). */
const CORE_FALLBACK_SCHEME = 'Spectral';

/** The status of each Heatmap setting, from capabilities/heatmap.json. */
export const heatmapCapability = toCapability(capabilityFile);

/** The same-path options of `options`. An option with no kept key is left out. */
const translateSamePathOptions = (options: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(SAME_PATH_OPTIONS).flatMap(([path, keys]) => {
      const value = options[path];
      if (keys.length === 0) {
        return value === undefined ? [] : [[path, structuredClone(value)]];
      }
      const kept = isObject(value) ? pick(value, keys) : {};
      return Object.keys(kept).length > 0 ? [[path, kept]] : [];
    })
  );

/**
 * The `heatmapColorScheme` for the core `color`: the heatmap panel has each core scheme with the same name.
 * A `color` with no scheme gives none.
 */
const translateColorScheme = (color: unknown) =>
  isObject(color) && typeof color.scheme === 'string'
    ? { heatmapColorScheme: isCoreHeatmapScheme(color.scheme) ? color.scheme : CORE_FALLBACK_SCHEME }
    : {};

/**
 * The `heatmapColorScale` for the core `legend`. The legend of core Heatmap is the color scale, and core draws
 * it below the chart (the default) or on the right. The Grafana legend of the heatmap panel is for the overlay
 * series only, so the adapter does not copy `legend`.
 */
const translateLegend = (legend: unknown) => {
  if (!isObject(legend) || typeof legend.show !== 'boolean') {
    return {};
  }
  const shown = legend.placement === 'right' ? 'right' : 'bottom';
  const { width } = legend;
  const hasWidth = (typeof width === 'number' && width > 0) || (typeof width === 'string' && width.trim() !== '');
  return { heatmapColorScale: { placement: legend.show ? shown : 'none', ...(hasWidth && { width }) } };
};

/**
 * Makes the heatmap panel from a core Heatmap panel. It does not change `panel`. The field config is empty:
 * core Heatmap has no field setting that the cells of the heatmap panel read.
 */
const translate = (panel: CorePanel) => {
  const options = isObject(panel.options) ? panel.options : {};
  return {
    type: TARGET,
    options: {
      ...translateSamePathOptions(options),
      ...translateColorScheme(options.color),
      ...translateLegend(options.legend),
    },
    fieldConfig: { defaults: {}, overrides: [] },
  };
};

export const heatmapAdapter: ImportAdapter = { capability: heatmapCapability, translate };
