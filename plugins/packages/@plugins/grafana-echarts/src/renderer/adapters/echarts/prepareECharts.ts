// The ECharts step of `preparePanel`: the legend changes of the user, the options that only these panels have, the
// `series-truncated` cut (`state.19`) and the geo notices (`state.11`).
import { type DataFrame, DataTopic } from '@grafana/data';
import { type Notice } from '@grafana/viz-contract/renderer-api';
import { editorModePath, seriesTypePath } from 'editor/constants';
import { type ChartFamily, resolveSeriesType } from 'lib/echarts/charts/autoSeriesType';
import { isMultiValueSeriesType } from 'lib/echarts/charts/narrowing';
import {
  applyLegendOverrides,
  type LegendOverrides,
  mergeLegendOverrides,
  readLegendChange,
} from 'lib/grafana/fields/seriesConfig';
import { type PanelOptions } from 'types';
import { type PrepareInput, type PrepareOutput } from '../../adapter';
import { classicHistogramRows } from '../../classicHistogram';
import { noticeMessage } from '../../messages';
import { isObject } from '../../parseSpec';
import { MAX_SERIES } from '../../registry';
import { orderedResults } from '../../results';
import { type VizSpec } from '../../vizSpec';
import { geoNotices } from './geoNotices';
import { migrateHistogramOption } from './histogramOption';
import { TEXT_FIELD_FAMILIES, TRUNCATED_FAMILIES, truncateSeries } from './truncateSeries';

/**
 * The legend changes of the user for each `render` call (`renderer.34` to `renderer.37`). They live here, in memory,
 * until `destroy`: `update` draws each new viz spec with them. They go to no other object, and a new `render` starts
 * with none.
 */
const legends = new WeakMap<object, LegendOverrides>();

/**
 * Narrows the output of `getPanelOptionsWithDefaults` to the panel options type. The option builders of the plugin
 * make the object, and Grafana gives the same object to the panel with no other check. Not every panel has each
 * option of `PanelOptions` (the geo panel has no legend), as in Grafana.
 */
const isPanelOptions = (options: unknown): options is PanelOptions => isObject(options);

/**
 * The y-axis unit of the bucket metrics in `text`, a metric name or a query line. No unit when they do not all give
 * the same one (`renderer.118`). The name of a label, as in `{s3_bucket="x"}`, is not a metric.
 */
function bucketUnit(text = ''): string | undefined {
  const metrics = text.match(/\w*_bucket\b(?!\s*[=!~]+\s*["'`])/g) ?? [];
  const units = new Set(metrics.map((metric) => metric.match(/_(seconds|bytes)_bucket$/)?.[1]));
  const [unit] = units.size === 1 ? units : [];
  return unit === 'seconds' ? 's' : unit;
}

/**
 * The result of each target with the format `heatmap` that is one Prometheus classic histogram becomes heatmap rows.
 * The result of a target with no format also does, but only when the result of each target with frames is one classic
 * histogram (`renderer.119`). A result with no target does not change. `unit` is the unit that the metric names give,
 * if they give one unit.
 */
function classicHistograms(series: DataFrame[], { panel, data }: VizSpec): { series: DataFrame[]; unit?: string } {
  // `series` has the frames of `orderedResults` with no annotation frames (`toSpecData`). The key of the result
  // identifies the target, because a frame can have a different refId.
  let start = 0;
  const results = orderedResults(panel.targetRefIds, data.results).map(([refId, result]) => {
    const count = result.frames.filter(({ schema }) => schema?.meta?.dataTopic !== DataTopic.Annotations).length;
    const frames = series.slice(start, (start += count));
    return { refId, frames, rows: classicHistogramRows(frames) };
  });
  const all = results.every(
    ({ refId, frames, rows }) => rows !== frames || frames.length === 0 || !panel.targetRefIds.includes(refId)
  );
  let histogram: { unit?: string } | undefined;
  const rows = results.flatMap(({ refId, frames, rows }) => {
    const convert = panel.heatmapRefIds?.includes(refId) || (all && panel.noFormatRefIds?.includes(refId));
    const converted = convert ? rows : frames;
    if (converted !== frames) {
      const inferred = bucketUnit(
        frames[0].fields[1].labels?.__name__ ?? frames[0].meta?.executedQueryString?.split('\n')[0]
      );
      histogram = { unit: histogram && histogram.unit !== inferred ? undefined : inferred };
    }
    return converted;
  });
  return { series: rows, unit: histogram?.unit };
}

/**
 * The cut runs before the field overrides, only for the families of `TRUNCATED_FAMILIES`. A candlestick is not cut:
 * it draws one series from several number fields of the first frame, as `PanelContent` resolves the series type. A
 * boxplot draws one series for each five-number frame, so its cut keeps the first frames. A boxplot of raw
 * values draws one box for each number field of the frames that stay.
 */
export function prepareECharts(
  { spec, options: specOptions, fieldConfig: specFieldConfig, series, session, redraw }: PrepareInput,
  family: ChartFamily
): PrepareOutput {
  // `renderer.35`: the legend changes of the user win over the overrides of the viz spec.
  const overrides = legends.get(session);
  const fieldConfig = overrides ? applyLegendOverrides(specFieldConfig, overrides) : specFieldConfig;
  // The `histogram` chart row of the contract has the `histogram` switch. It becomes the series type here.
  const migrated = migrateHistogramOption(specOptions);
  if (!isPanelOptions(migrated)) {
    throw new Error(`The options of ${spec.panel.type} are not an object`);
  }
  // `renderer.68`: the Renderer has no panel editor, so the editor mode of the viz spec has no effect. In the
  // Default mode, the panel draws each `advanced` option with its default (`applyEditorModeDefaults`).
  const options: PanelOptions = { ...migrated, [editorModePath]: 'advanced', legendListsHiddenFields: true };
  if (family === 'heatmap') {
    const rows = classicHistograms(series, spec);
    series = rows.series;
    if (rows.unit && !options.yAxis?.unit) {
      options.yAxis = { ...options.yAxis, unit: rows.unit };
    }
  }
  const seriesType = resolveSeriesType(options[seriesTypePath], series, family);
  let cut = { series, omitted: 0 };
  if (seriesType === 'boxplot') {
    // shortcut: this counts each frame as one series, also a frame that the boxplot does not draw, and a wide
    // frame of raw fields is not cut. Upgrade when a viz spec mixes boxplot frames with other frames, or when
    // the contract defines the series of a raw boxplot.
    cut = { series: series.slice(0, MAX_SERIES), omitted: Math.max(0, series.length - MAX_SERIES) };
  } else if (TRUNCATED_FAMILIES.has(family) && !isMultiValueSeriesType(seriesType)) {
    cut = truncateSeries(series, MAX_SERIES, { keepFramesWithNoNumberField: TEXT_FIELD_FAMILIES.has(family) });
  }
  const notices: Notice[] = [];
  if (cut.omitted > 0) {
    notices.push({
      code: 'series-truncated',
      message: noticeMessage('series-truncated', { omitted: cut.omitted, maxSeries: MAX_SERIES }),
    });
  }
  // The options of the viz spec: the defaults of the plugin need no network, and give no notice.
  if (family === 'geo') {
    notices.push(...geoNotices(spec.panel.options));
  }
  return {
    options,
    fieldConfig,
    series: cut.series,
    notices,
    // `renderer.34`: a legend action draws the same viz spec with the new legend changes. The viz spec does not
    // change.
    onFieldConfigChange: (next) => {
      const change = readLegendChange(next, fieldConfig);
      // A write that is not a legend change (the positions of a relations drag) does not draw again. A new draw sets
      // the positions of the viz spec, and the dragged node goes back.
      if (change.hide !== undefined || change.colors.size > 0) {
        legends.set(session, mergeLegendOverrides(legends.get(session), change));
        redraw();
      }
    },
  };
}
