import { type DataFrame, type FieldConfigEditorBuilder, type PanelOptionsEditorBuilder } from '@grafana/data';
import {
  cartesianXYChartCategoryName,
  pointShapeOptions,
  seriesMappingOptions,
  XY_POINT_STROKE_WIDTH_DEFAULT,
  xyShowOptions,
} from 'editor/cartesian';
import { seriesTypePath } from 'editor/constants';
import { type EChartsGraphFieldConfig, type SeriesTypeOption } from 'editor/types';
import { framesHaveTimeField } from 'lib/echarts/converters/frames';
import { applySeriesMapping } from 'lib/grafana/fields/seriesMapping';
import { type PanelOptions } from 'types';

const isScatter = (type: SeriesTypeOption | undefined) => type === 'scatter' || type === 'effectScatter';

// The field config builder gives the panel options as `unknown`.
const isPanelOptions = (options: unknown): options is PanelOptions => typeof options === 'object' && options !== null;

/**
 * True for a scatter panel that draws on a number x axis (`isNumberXScatter`): the frames of its "Series mapping" have
 * no time field. Grafana 13.2 and older give no `context`, so the panel type is not known, and the setting shows for
 * data with no time field.
 * https://github.com/grafana/grafana/pull/132398
 */
function isXYChart(data: DataFrame[] = [], context: { options?: unknown } | undefined): boolean {
  const options = context?.options;
  if (!isPanelOptions(options)) {
    return !framesHaveTimeField(data);
  }
  return (
    isScatter(options[seriesTypePath]) && !framesHaveTimeField(applySeriesMapping(data, 'scatter', options).frames)
  );
}

/**
 * Register "Series mapping" of core XY chart. Applied by `applySeriesMapping`, with the `series` option of core.
 * https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/xy-chart/#series-mapping
 */
export function addCartesianSeriesMappingOption(builder: PanelOptionsEditorBuilder<PanelOptions>) {
  builder.addRadio({
    path: 'mapping',
    name: 'Series mapping',
    category: [cartesianXYChartCategoryName],
    description:
      'Auto draws each number field against the time field, else against the first number field. Manual draws only the series that the panel defines.',
    defaultValue: 'auto',
    settings: { options: seriesMappingOptions },
    showIf: (options) => isScatter(options[seriesTypePath]),
  });
}

/**
 * Register the Show, Point shape and Point stroke width field settings of core XY chart, for the series on the number
 * x axis. The same series read Fill opacity, Line width and Line style, which other series types register.
 * Rendered by `buildCartesianSeries` from `resolveFieldXYStyle`.
 * Core source: https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/xychart/config.ts
 * https://grafana.com/developers/plugin-tools/how-to-guides/panel-plugins/add-support-for-field-config
 */
export function addCartesianXYChartFieldConfig(builder: FieldConfigEditorBuilder<EChartsGraphFieldConfig>) {
  const category = [cartesianXYChartCategoryName];
  builder
    .addRadio({
      path: 'show',
      name: 'Show',
      category,
      description: 'Points, lines or both, for a scatter on a number x axis. A line connects the points in row order.',
      defaultValue: 'points',
      settings: { options: xyShowOptions },
      showIf: (_config, data, _annotations, context) => isXYChart(data, context),
    })
    .addRadio({
      path: 'pointShape',
      name: 'Point shape',
      category,
      defaultValue: 'circle',
      settings: { options: pointShapeOptions },
      showIf: (config, data, _annotations, context) => config.show !== 'lines' && isXYChart(data, context),
    })
    .addSliderInput({
      path: 'pointStrokeWidth',
      name: 'Point stroke width',
      category,
      defaultValue: XY_POINT_STROKE_WIDTH_DEFAULT,
      settings: { min: 0, max: 10, step: 1 },
      showIf: (config, data, _annotations, context) => config.show !== 'lines' && isXYChart(data, context),
    });
}
