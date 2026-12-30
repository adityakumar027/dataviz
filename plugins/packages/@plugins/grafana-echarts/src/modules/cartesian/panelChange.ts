// The panel change handler of the cartesian panel: a switch from core Time series, core Bar chart or core Histogram
// keeps its options and overrides.
// https://grafana.com/developers/plugin-tools/how-to-guides/panel-plugins/migration-handler-for-panels
// The mapping is the Time series adapter in lib/grafana/panelChange.
import { type FieldConfigSource, type PanelModel } from '@grafana/data';
import { VizOrientation } from '@grafana/schema';
import {
  CARTESIAN_BAR_BORDER_WIDTH_DEFAULT,
  CARTESIAN_BAR_FILL_OPACITY_DEFAULT,
  CARTESIAN_SHOW_VALUES_DEFAULT,
} from 'editor/cartesian';
import { seriesTypePath } from 'editor/constants';
import { writeFieldConfig } from 'lib/grafana/panelChange/fieldConfigWrite';
import { isObject } from 'lib/grafana/panelChange/objects';
import { timeseriesAdapter } from 'lib/grafana/panelChange/timeseries';

/**
 * The options after a change from `prevPluginId`. For core Time series, core Bar chart and core Histogram, it also
 * changes `panel.fieldConfig`, because the type change clears the custom field config. A change from core Histogram
 * sets the `histogram` series type. For each other type, it changes nothing.
 * Scenes `VizPanel.changePluginType` reads no field config back from the handler, but `panel.fieldConfig` is its
 * state object. So the handler changes that object in place (`writeFieldConfig`), and the panel component applies
 * it on its next render.
 * https://github.com/grafana/scenes/blob/main/packages/scenes/src/components/VizPanel/VizPanel.tsx
 */
export function cartesianPanelChangeHandler(
  panel: PanelModel,
  prevPluginId: string,
  prevOptions: Record<string, unknown>,
  prevFieldConfig: FieldConfigSource
): Record<string, unknown> {
  // Scenes replaces the options with a result that is not empty. So each result starts from the options that the panel
  // has: the ones that Grafana cached for this panel type, or the ones of a clicked suggestion card. Only a card has
  // `suggestedOptions` (`suggestions.ts`), and each result leaves it out, so a dashboard does not save it.
  // Grafana applies the options of a card before it calls the handler:
  // https://github.com/grafana/grafana/blob/main/public/app/features/dashboard-scene/panel-edit/PanelOptionsPane.tsx
  const { suggestedOptions, ...existing }: Record<string, unknown> = isObject(panel.options) ? panel.options : {};
  if (prevPluginId === 'histogram') {
    // The `histogram` series type reads the core option paths and the core field config paths (`getHistogramFieldStyles`),
    // so the handler copies them with no change. Grafana skips an override of a property that is not registered.
    writeFieldConfig(panel, structuredClone(prevFieldConfig));
    return {
      ...existing,
      ...copyOrClear(prevOptions, HISTOGRAM_SAME_OPTIONS),
      [seriesTypePath]: 'histogram',
    };
  }
  if (prevPluginId !== 'timeseries' && prevPluginId !== 'barchart') {
    // Scenes keeps the options for an empty result.
    return suggestedOptions === undefined ? {} : existing;
  }
  // The custom field config of core Bar chart is a subset of the one of core Time series, so one adapter maps the two.
  const imported = timeseriesAdapter.translate({
    type: prevPluginId,
    options: prevOptions,
    fieldConfig: { defaults: { ...prevFieldConfig.defaults }, overrides: prevFieldConfig.overrides },
  });
  writeFieldConfig(panel, imported.fieldConfig);
  return {
    ...existing,
    ...(prevPluginId === 'barchart'
      ? barChartOptions(prevOptions, prevFieldConfig)
      : { ...imported.options, ...copyOrClear(imported.options, TIME_SERIES_OPTIONAL_OPTIONS) }),
    // The user clicked a card, so its options win over the core options.
    ...(isObject(suggestedOptions) ? suggestedOptions : {}),
  };
}

/**
 * A copy of each option of `from` in `keys`. An unset option stays in the result as `undefined`, so it clears the value
 * that Grafana cached.
 */
const copyOrClear = (from: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, structuredClone(from[key])]));

/** The core Histogram options that the cartesian panel has with the same path and the same values. */
const HISTOGRAM_SAME_OPTIONS = ['bucketCount', 'bucketSize', 'bucketOffset', 'combine', 'legend', 'tooltip'];

/** The options that the Time series adapter leaves out when core Time series does not set them. */
const TIME_SERIES_OPTIONAL_OPTIONS = ['legend', 'tooltip', 'annotations', 'timezone', 'stacking'];

/** The core Bar chart options that the cartesian panel has with the same path and the same values. */
const BAR_CHART_SAME_OPTIONS = [
  'xField',
  'orientation',
  'xTickLabelMaxLength',
  'xTickLabelSpacing',
  'stacking',
  'groupWidth',
  'fullHighlight',
  'colorByField',
  'tooltip',
  'legend',
  'text',
];

/**
 * The cartesian options from core Bar chart. `barWidth` and `barRadius` are not copied: core sets them as a share of
 * the slot and of the bar, and this panel as a percent of the category and in px (parity/barchart.md).
 * Core: https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/barchart/panelcfg.cue
 */
function barChartOptions(options: Record<string, unknown>, fieldConfig: FieldConfigSource): Record<string, unknown> {
  const custom = isObject(fieldConfig.defaults.custom) ? fieldConfig.defaults.custom : {};
  return {
    ...copyOrClear(options, BAR_CHART_SAME_OPTIONS),
    [seriesTypePath]: 'bar',
    showValues: options.showValue ?? CARTESIAN_SHOW_VALUES_DEFAULT,
    // Core turns a positive angle clockwise, and ECharts turns it counterclockwise. On horizontal bars, core rotates
    // the labels of the value axis, and `xTickRotate` rotates the category names.
    // https://echarts.apache.org/en/option.html#xAxis.axisLabel.rotate
    xTickRotate: options.orientation === VizOrientation.Horizontal ? 0 : 0 - Number(options.xTickLabelRotation ?? 0),
    lineWidth: custom.lineWidth ?? CARTESIAN_BAR_BORDER_WIDTH_DEFAULT,
    barFillOpacity: custom.fillOpacity ?? CARTESIAN_BAR_FILL_OPACITY_DEFAULT,
    // A change from core Time series sets `false`, and Grafana can keep that value for this panel type.
    barsIncludeZero: true,
  };
}
