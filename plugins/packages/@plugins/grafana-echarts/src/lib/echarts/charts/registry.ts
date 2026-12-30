import { type SeriesType } from 'editor/types';
import { partToWholeSeriesTypes } from 'editor/pie';
import { geoSeriesTypes } from 'editor/geo';
import {
  isCartesianSingleValueSeriesType,
  isGaugeSeriesType,
  isHierarchySeriesType,
  isMultiValueSeriesType,
  isMultivariateSeriesType,
  isRelationsSeriesType,
  isStatSeriesType,
  isStreamSeriesType,
  isTimelineSeriesType,
} from './narrowing';
import { cartesianChartModule } from './cartesian';
import { gaugeChartModule } from './gauge';
import { heatmapChartModule } from './heatmap';
import { hierarchyChartModule } from './hierarchy';
import { multivariateChartModule, radarChartModule } from './multivariate';
import { partToWholeChartModule, pieChartModule } from './pie';
import { relationsChartModule } from 'lib/echarts/relations/chartModule';
import { geoChartModule } from './geo';
import { statChartModule } from './stat';
import { streamChartModule } from './stream';
import { timelineChartModule } from './timeline';
import { type ChartModule } from './types';

export { supportedChartSeriesTypes } from './seriesByFamily';
const partToWholeModule = partToWholeChartModule;

/**
 * Resolve the chart module for a concrete series type.
 *
 * Routing keys off the (already-resolved) series type alone: each nested panel
 * fixes its own family, and `'Auto'`/unset values are resolved to a concrete
 * type upstream — scoped to the panel's family — before they reach here (see
 * `resolveSeriesType`/`resolveAutoSeriesType`). Only the heatmap panel
 * (`seriesType === 'heatmap'`) uses the composite heatmap module; heatmap-tagged
 * frames no longer force any other panel into heatmap rendering (that data-driven
 * detection lives in each panel's Visualization Suggestions supplier).
 */
export function resolveChartModule(seriesType: SeriesType): ChartModule {
  if (seriesType === 'heatmap') {
    return heatmapChartModule;
  }
  // The single-value types, the multi-value types and `histogram` share the cartesian panel; the module picks the build path from the type.
  if (
    isCartesianSingleValueSeriesType(seriesType) ||
    isMultiValueSeriesType(seriesType) ||
    seriesType === 'histogram'
  ) {
    return cartesianChartModule;
  }
  if (isMultivariateSeriesType(seriesType)) {
    return multivariateChartModule;
  }
  // Pie and funnel share the part-to-whole module; the module picks the render
  // variant from the type.
  if (partToWholeSeriesTypes.includes(seriesType)) {
    return partToWholeModule;
  }
  // `gauge` is the only render type of the gauge family.
  if (isGaugeSeriesType(seriesType)) {
    return gaugeChartModule;
  }
  // Treemap, sunburst and flame graph share the hierarchy module; the module picks
  // the render variant from the type.
  if (isHierarchySeriesType(seriesType)) {
    return hierarchyChartModule;
  }
  // Graph (and, once they land, sankey/chord) share the relations module; all
  // three ECharts series consume the same node/link model.
  if (isRelationsSeriesType(seriesType)) {
    return relationsChartModule;
  }
  // themeRiver is the stream family's only render type (ECharts `singleAxis`).
  if (isStreamSeriesType(seriesType)) {
    return streamChartModule;
  }
  // The state timeline draws its bars with a `custom` series (the ECharts Gantt pattern).
  if (isTimelineSeriesType(seriesType)) {
    return timelineChartModule;
  }
  // `map` is the geo family's only routing token.
  if (geoSeriesTypes.some((type) => type === seriesType)) {
    return geoChartModule;
  }
  // `stat` is the stat family's only routing token.
  if (isStatSeriesType(seriesType)) {
    return statChartModule;
  }
  throw new Error(`Cannot resolve chart module, invalid ${seriesType}!`);
}

export {
  cartesianChartModule,
  gaugeChartModule,
  geoChartModule,
  heatmapChartModule,
  hierarchyChartModule,
  multivariateChartModule,
  partToWholeChartModule,
  pieChartModule,
  radarChartModule,
  relationsChartModule,
  statChartModule,
  streamChartModule,
  timelineChartModule,
};
