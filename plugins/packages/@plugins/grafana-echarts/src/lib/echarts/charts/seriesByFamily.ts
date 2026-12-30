import { cartesianTimeSeriesTypes, multiValueSeriesTypes } from 'editor/cartesian';
import { heatmapSeriesTypes, hierarchySeriesTypes } from 'editor/constants';
import { gaugeSeriesTypes } from 'editor/gauge';
import { partToWholeSeriesTypes } from 'editor/pie';
import { multivariateSeriesTypes } from 'editor/radar';
import { geoSeriesTypes } from 'editor/geo';
import { statSeriesTypes } from 'editor/stat';
import { streamSeriesTypes } from 'editor/stream';
import { timelineSeriesTypes } from 'editor/timeline';
import { type SeriesType } from 'editor/types';
import { relationsSeriesTypes } from 'editor/relations/constants';
import type { ModuleFamily } from './moduleFamily';

export const seriesByFamily: Record<ModuleFamily, readonly SeriesType[]> = {
  cartesian: [...cartesianTimeSeriesTypes, ...multiValueSeriesTypes, 'histogram'],
  heatmap: heatmapSeriesTypes,
  multivariate: multivariateSeriesTypes,
  'part-to-whole': partToWholeSeriesTypes,
  gauge: gaugeSeriesTypes,
  hierarchy: hierarchySeriesTypes,
  relations: relationsSeriesTypes,
  stream: streamSeriesTypes,
  timeline: timelineSeriesTypes,
  geo: geoSeriesTypes,
  stat: statSeriesTypes,
};

export const supportedChartSeriesTypes = Object.values(seriesByFamily).flat();
