import { type DataFrame, type FieldConfigSource } from '@grafana/data';
import { seriesTypePath } from 'editor/constants';
import { type EChartsGraphFieldConfig } from 'editor/types';
import { type PanelOptions } from 'types';

/**
 * The part of the editor context that `showIf` reads. Grafana 13.3 adds the `context` argument of `showIf`, with
 * `context.fieldConfig` (grafana/grafana#132398). Grafana 13.2 and older do not give it.
 * https://github.com/grafana/grafana/pull/132398
 */
export interface ShowIfContext {
  fieldConfig?: FieldConfigSource;
}

/** The id of the per-field Series type property in an override. */
const seriesTypeOverrideId = `custom.${seriesTypePath}`;

/**
 * True when an option for a set of series types applies: the panel series type is in `types` (unset and `Auto`
 * count as `line`), a field override sets a type in `types`, or the host gives no field config. With no field
 * config, the host cannot see the overrides, so the option shows. The panel type `histogram` reads only `types`:
 * a histogram ignores the series type of a field override (`charts/cartesian.ts`).
 */
export function isSeriesTypesOptionShown(
  options: PanelOptions,
  types: readonly string[],
  context?: ShowIfContext
): boolean {
  const seriesType = options[seriesTypePath];
  const panelType = seriesType === undefined || seriesType === 'Auto' ? 'line' : seriesType;
  if (panelType === 'histogram') {
    return types.includes(panelType);
  }
  if (types.includes(panelType) || context?.fieldConfig === undefined) {
    return true;
  }
  return context.fieldConfig.overrides.some((override) =>
    override.properties.some(
      (property) =>
        property.id === seriesTypeOverrideId && typeof property.value === 'string' && types.includes(property.value)
    )
  );
}

/**
 * The `showIf` of an option for a set of series types. It uses a rest parameter, so `Function.length` is 1: the
 * `viz-options.json` build (`src/standalone/vizOptions.ts`) reads a `length` above 1 as a condition on the data.
 * https://grafana.com/developers/plugin-tools/how-to-guides/panel-plugins/add-support-for-panel-options
 */
export const showIfSeriesTypes =
  (types: readonly string[]) =>
  (options: PanelOptions, ...rest: [data?: DataFrame[], annotations?: DataFrame[], context?: ShowIfContext]): boolean =>
    isSeriesTypesOptionShown(options, types, rest[2]);

/** The `showIf` of a bar option that a histogram ignores. */
export const showIfBarOption = showIfSeriesTypes(['bar']);

/** The `showIf` of a value label option. Candlestick, boxplot and histogram draw no value labels. */
export const showIfValueLabelOption = showIfSeriesTypes(['line', 'bar', 'scatter', 'effectScatter']);

const xTickSeriesTypes = ['line', 'bar', 'scatter', 'effectScatter', 'candlestick', 'boxplot'];

/** The `showIf` of an x tick option that a histogram does not read. */
export const showIfXTickOption = showIfSeriesTypes(xTickSeriesTypes);

/** The `showIf` of "X tick rotation". A histogram rotates the bucket labels. */
export const showIfXTickRotateOption = showIfSeriesTypes([...xTickSeriesTypes, 'histogram']);

/** The `showIf` of an annotation option. Boxplot and histogram have no time axis, so they draw no annotations. */
export const showIfAnnotationOption = showIfSeriesTypes(['line', 'bar', 'scatter', 'effectScatter', 'candlestick']);

/** The `showIf` of an option that only line series read. */
export const showIfLineOption = showIfSeriesTypes(['line']);

/**
 * The `showIf` of a field setting that only line series read. It hides when the panel series type is `histogram`. Grafana 13.2
 * and older give no `context`, so the panel options are not known, and the setting shows for a histogram.
 * https://github.com/grafana/grafana/pull/132398
 */
export const showIfLineFieldConfig = (
  config: { seriesType?: string },
  // The field config builder gives the panel options as `unknown`.
  ...rest: [data?: DataFrame[], annotations?: DataFrame[], context?: { options?: unknown }]
): boolean => {
  const options = rest[2]?.options;
  const panelType =
    typeof options === 'object' && options !== null && seriesTypePath in options && options[seriesTypePath];
  return (
    panelType !== 'histogram' &&
    (config.seriesType === undefined || config.seriesType === 'Auto' || config.seriesType === 'line')
  );
};

/**
 * The `showIf` of a field setting that has the same path and name as a panel option, and sits in the same category.
 * The editor shows the panel options and the field settings of a category together, so the field setting shows only
 * where the panel option does not: in the modes outside `types`, such as the histogram. A field value that is set
 * stays shown, because it wins over the panel option (`resolveFieldStyleOptions`), and the user has to see the control
 * that overrides it. A field override that sets a series type in `types` shows the panel option too, so the field
 * setting hides there as well. Grafana 13.2 and older give no panel options, so the field setting shows there.
 * https://github.com/grafana/grafana/pull/132398
 */
export const showIfFieldStyleOption =
  (types: readonly string[], isSet: (config: EChartsGraphFieldConfig) => boolean) =>
  (
    config: EChartsGraphFieldConfig,
    // The field config builder gives the panel options as `unknown`.
    ...rest: [
      data?: DataFrame[],
      annotations?: DataFrame[],
      context?: { options?: unknown; fieldConfig?: FieldConfigSource },
    ]
  ): boolean => {
    const context = rest[2];
    const options = context?.options;
    // Grafana 13.2 and older give no panel options, so the field setting shows.
    if (typeof options !== 'object' || options === null || !(seriesTypePath in options)) {
      return true;
    }
    const seriesType = options[seriesTypePath];
    const panelType = typeof seriesType === 'string' && seriesType !== 'Auto' ? seriesType : 'line';
    // An override that sets a series type in `types` shows the panel option, as it does for the panel option itself.
    const overrideShowsPanelOption =
      context?.fieldConfig?.overrides.some((override) =>
        override.properties.some(
          (property) =>
            property.id === seriesTypeOverrideId && typeof property.value === 'string' && types.includes(property.value)
        )
      ) ?? false;
    // A histogram ignores the series type of a field override, so its panel options hide there (`isSeriesTypesOptionShown`).
    const panelOptionShown =
      panelType !== 'histogram' &&
      (types.includes(panelType) || context?.fieldConfig === undefined || overrideShowsPanelOption);
    return !panelOptionShown || isSet(config);
  };
