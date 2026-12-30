import { getDisplayProcessor } from '@grafana/data';
import { type XAXisOption, type YAXisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { type HeatmapSeriesType } from 'editor/types';
import { frameToMatrixHeatmap, type MatrixHeatmapData } from 'lib/echarts/converters/matrixHeatmap';
import { getHeatmapGrid } from 'lib/echarts/grid/grid';
import { cartesianCategoryDefaultOptions, getCartesianAxisStyle, mergeAxisStyle } from 'lib/echarts/options/cartesian';
import { getHeatmapColorScaleOption } from 'lib/echarts/options/heatmapVisualMap';
import { getMatrixHeatmapColorScaleLegend, getMatrixHeatmapSeries } from 'lib/echarts/options/matrixHeatmap';
import { getDefaultShortValueFieldConfig } from 'lib/grafana/fields/fieldConfig';
import { type BaseOptionParts, type ChartContext, type EChartMatrixHeatmapOption, type ResizeOption } from './types';

/**
 * Matrix heatmap layout: a category x category grid (one tile per ordinal slot),
 * drawn by the native ECharts `heatmap` series on two category axes.
 * https://echarts.apache.org/en/option.html#series-heatmap
 *
 * Consumes the wide/pivot shape (see `frameToMatrixHeatmap`): the string field
 * of a frame supplies the Y (row) categories and each numeric field is an X
 * (column) category. Several frames join by row label and column name.
 * Cells-only: unlike the binned layout there is no cartesian overlay. Returns
 * null when no numeric data is present (empty panel).
 */
export function buildMatrixHeatmapOption(
  ctx: ChartContext<HeatmapSeriesType>,
  base: BaseOptionParts
): EChartMatrixHeatmapOption | null {
  const { theme, options, timeZone, formatValue } = ctx;
  const data = frameToMatrixHeatmap(ctx.frames, theme);

  // no numeric data: show empty panel
  if (data === null) {
    return null;
  }

  const axisStyle = getCartesianAxisStyle(theme);

  const xAxis = mergeAxisStyle<XAXisOption>(cartesianCategoryDefaultOptions.xAxis, axisStyle, {
    type: 'category',
    data: data.xCategories,
  });
  const yAxis = mergeAxisStyle<YAXisOption>(cartesianCategoryDefaultOptions.yAxis, axisStyle, {
    type: 'category',
    data: data.yCategories,
    zlevel: options.zLevel?.axis,
  });

  return {
    ...cartesianCategoryDefaultOptions,
    ...buildMatrixColorScaleOption(ctx, data, base),
    xAxis,
    yAxis,
    series: [
      getMatrixHeatmapSeries(
        data,
        { theme, timeZone, formatValue, tooltipSink: ctx.tooltipSink },
        options.zLevel?.series
      ),
    ],
  };
}

export function getMatrixHeatmapResizeOption(ctx: ChartContext<HeatmapSeriesType>): ResizeOption {
  const data = frameToMatrixHeatmap(ctx.frames, ctx.theme);
  return (plot) => (data === null ? undefined : buildMatrixColorScaleOption(ctx, data, plot));
}

function buildMatrixColorScaleOption(
  { theme, options, timeZone }: ChartContext<HeatmapSeriesType>,
  data: MatrixHeatmapData,
  { isGrafanaLegend, plotWidth, plotHeight }: BaseOptionParts
): EChartMatrixHeatmapOption {
  const formatDisplayValue = getDisplayProcessor({
    timeZone,
    theme,
    field: getDefaultShortValueFieldConfig(data.xField),
  });
  const colorScaleLegend = getMatrixHeatmapColorScaleLegend({
    data,
    theme,
    seriesIndex: 0,
    scheme: options.heatmapColorScheme,
    placement: options.heatmapColorScale?.placement,
    width: options.heatmapColorScale?.width,
    plotWidth,
    plotHeight,
    formatDisplayValue,
  });
  return {
    grid: getHeatmapGrid(colorScaleLegend, isGrafanaLegend ? undefined : options.legend),
    ...getHeatmapColorScaleOption(colorScaleLegend),
  };
}
