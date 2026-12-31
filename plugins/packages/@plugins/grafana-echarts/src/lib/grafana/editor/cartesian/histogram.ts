import { type FieldConfigEditorBuilder, histogramFieldInfo, type PanelOptionsEditorBuilder } from '@grafana/data';
import { commonOptionsBuilder } from '@grafana/ui';
import {
  cartesianGraphStylesCategoryName,
  histogramCategoryName,
  stackSeriesPath,
  thresholdsStyleModePath,
} from 'editor/cartesian';
import { seriesTypePath } from 'editor/constants';
import { type EChartsGraphFieldConfig } from 'editor/types';
import { showIfFieldStyleOption } from './series-types';
import { type PanelOptions } from 'types';

const isHistogram = (options: PanelOptions) => options[seriesTypePath] === 'histogram';

/**
 * Register the bucket options of the core Histogram panel: Bucket count, Bucket size, Bucket offset and Combine
 * series. They show when the series type is `histogram`. The names and descriptions are the core texts of
 * `histogramFieldInfo`. Rendered by `buildHistogramOption`.
 * https://grafana.com/developers/plugin-tools/reference/panel-options
 */
export function addCartesianHistogramOptions(builder: PanelOptionsEditorBuilder<PanelOptions>) {
  const category = [histogramCategoryName];
  builder
    .addNumberInput({
      path: 'bucketCount',
      name: histogramFieldInfo.bucketCount.name,
      category,
      description: histogramFieldInfo.bucketCount.description,
      settings: { placeholder: 'Default: 30', min: 0 },
      showIf: isHistogram,
    })
    .addNumberInput({
      path: 'bucketSize',
      name: histogramFieldInfo.bucketSize.name,
      category,
      // Grafana gives no description for the bucket size.
      description:
        histogramFieldInfo.bucketSize.description ?? 'The size of each bucket. Empty picks a size from the data.',
      settings: { placeholder: 'Auto', min: 0 },
      showIf: isHistogram,
    })
    .addNumberInput({
      path: 'bucketOffset',
      name: histogramFieldInfo.bucketOffset.name,
      category,
      description: histogramFieldInfo.bucketOffset.description,
      settings: { placeholder: 'Default: 0', min: 0 },
      showIf: isHistogram,
    })
    .addBooleanSwitch({
      path: 'combine',
      name: histogramFieldInfo.combine.name,
      category,
      description: histogramFieldInfo.combine.description,
      showIf: isHistogram,
    });
}

/**
 * The field options that the histogram mode does not read: the Axis options Scale (with Log base and Linear
 * threshold), Centered zero and Soft min, the Series type, the line, point, value label, threshold and bar alignment options,
 * Transform, Fill below to and the stacking of the other modes. The histogram reads the Stacking of
 * `addCartesianHistogramFieldConfig`, not `stackSeries` and `stackGroup`.
 */
export const PATHS_HIDDEN_IN_HISTOGRAM = [
  'scaleDistribution',
  'axisCenteredZero',
  'axisSoftMin',
  seriesTypePath,
  stackSeriesPath,
  'stackGroup',
  'transform',
  'lineStyle',
  'spanNulls',
  'insertNulls',
  'fillBelowTo',
  'lineInterpolation',
  'barAlignment',
  thresholdsStyleModePath,
  'pointSize',
  'showPoints',
  'barWidthFactor',
  'showValues',
  'show',
  'pointShape',
  'pointStrokeWidth',
];

/** True for the panel options of the histogram mode. The editor context gives the options as `unknown`. */
const isHistogramContext = (options: unknown) =>
  typeof options === 'object' &&
  options !== null &&
  seriesTypePath in options &&
  options[seriesTypePath] === 'histogram';

/**
 * Hide the field options that the histogram mode does not read, in the editor and in the "Add override property"
 * picker. Call it after all the options are registered.
 * Grafana 13.3 and later give the panel options to `showIf` and `showIfOverride`. Before 13.3 there is no
 * context, so the options stay in the editor. An override that is already saved stays, and keeps its value.
 * https://grafana.com/developers/plugin-tools/how-to-guides/panel-plugins/add-support-for-field-config
 */
export function hideUnreadFieldConfigInHistogram(builder: FieldConfigEditorBuilder<EChartsGraphFieldConfig>) {
  for (const item of builder.getItems()) {
    if (!PATHS_HIDDEN_IN_HISTOGRAM.includes(item.id)) {
      continue;
    }
    const showIf = item.showIf;
    item.showIf = (config, data, annotations, context) =>
      !isHistogramContext(context?.options) && (showIf ? showIf(config, data, annotations, context) : true);
    item.showIfOverride = (context) => !isHistogramContext(context.options);
  }
}

/**
 * Register the field settings of the core Histogram panel: Stacking (with a group in an override), Line width
 * and Fill opacity. The `histogram` series type reads them from each field (`getHistogramFieldStyles`). The
 * time series and category modes read Line width and Fill opacity per field (`resolveFieldStyleOptions`).
 * They have no default value. Thus a panel with no field setting keeps its panel options (`stacking`,
 * `barFillOpacity` and `lineWidth`). A histogram does not read the panel `lineWidth`. Gradient mode is registered by `addCartesianSeriesStyleFieldConfig`.
 * Stacking is the one setting only the histogram mode reads, so it stays in the Histogram category and shows there
 * alone (#1375). Line width and Fill opacity move to the Graph styles category, because the other modes read them
 * too: a Histogram category that only the histogram mode can use is not shown outside that mode.
 * The panel options "Line width" and "Fill opacity" share those paths, and the editor shows a category's panel
 * options and field settings together. So each field setting shows only where its panel option does not: the
 * histogram mode, and the modes whose panel option hides (a scatter on a number x axis). A set field value stays
 * shown in every mode, because it wins over the panel option. The override picker keeps both everywhere (#1391).
 * Core source: https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/histogram/module.tsx
 * https://grafana.com/developers/plugin-tools/how-to-guides/panel-plugins/add-support-for-field-config
 */
export function addCartesianHistogramFieldConfig(builder: FieldConfigEditorBuilder<EChartsGraphFieldConfig>) {
  const category = [histogramCategoryName];
  commonOptionsBuilder.addStackingConfig(builder, undefined, category);
  // The histogram mode is the only one that reads this stacking; the other modes read `stackSeries` and `stackGroup`.
  // It is the last item of the category, so outside the histogram the category has nothing to show (#1375).
  for (const item of builder.getItems()) {
    if (!item.id.startsWith('stacking')) {
      continue;
    }
    const showIf = item.showIf;
    item.showIf = (config, data, annotations, context) => {
      // Grafana 13.2 and older give no panel options, so the option stays: the same limit as
      // `hideUnreadFieldConfigInHistogram`.
      if (context?.options === undefined) {
        return showIf ? showIf(config, data, annotations, context) : true;
      }
      return isHistogramContext(context.options) && (showIf ? showIf(config, data, annotations, context) : true);
    };
    item.showIfOverride = (context) => context?.options === undefined || isHistogramContext(context.options);
  }
  builder
    .addSliderInput({
      path: 'lineWidth',
      name: 'Line width',
      category: [cartesianGraphStylesCategoryName],
      description:
        'Empty uses the panel option. For a histogram, empty is 1. For a scatter on a number x axis, empty is 2.',
      settings: { min: 0, max: 10, step: 1 },
      showIf: showIfFieldStyleOption(['line', 'bar'], (config) => config.lineWidth !== undefined),
    })
    .addSliderInput({
      path: 'fillOpacity',
      name: 'Fill opacity',
      category: [cartesianGraphStylesCategoryName],
      description: 'Empty uses the panel option. For a scatter on a number x axis, empty is 50.',
      settings: { min: 0, max: 100, step: 1 },
      showIf: showIfFieldStyleOption(['line'], (config) => config.fillOpacity !== undefined),
    });
  // A per-field Line width and Fill opacity are still for an override in every mode.
  for (const item of builder.getItems()) {
    if (item.id === 'lineWidth' || item.id === 'fillOpacity') {
      item.showIfOverride = () => true;
    }
  }
}
