import type { ChartFamily } from './charts/autoSeriesType';
import { type ModuleFamily, moduleFamily } from './charts/moduleFamily';

import { loadCartesian } from './families/loadCartesian';
import { loadGauge } from './families/loadGauge';
import { loadGeo } from './families/loadGeo';
import { loadHeatmap } from './families/loadHeatmap';
import { loadHierarchy } from './families/loadHierarchy';
import { loadMultivariate } from './families/loadMultivariate';
import { loadPartToWhole } from './families/loadPartToWhole';
import { loadRelations } from './families/loadRelations';
import { loadStat } from './families/loadStat';
import { loadStream } from './families/loadStream';
import { loadTimeline } from './families/loadTimeline';

// Only the renderer needs to choose a family at runtime. Plugin entries import a single loader.
const loaders = {
  cartesian: loadCartesian,
  heatmap: loadHeatmap,
  timeline: loadTimeline,
  'part-to-whole': loadPartToWhole,
  multivariate: loadMultivariate,
  hierarchy: loadHierarchy,
  relations: loadRelations,
  geo: loadGeo,
  stream: loadStream,
  gauge: loadGauge,
  stat: loadStat,
} satisfies Record<ModuleFamily, () => Promise<void>>;

export function loadFamily(family: ChartFamily) {
  return loaders[moduleFamily[family]]();
}
