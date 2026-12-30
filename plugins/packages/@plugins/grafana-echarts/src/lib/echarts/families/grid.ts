import { BrushComponent, GridComponent, MarkAreaComponent, MarkLineComponent } from 'echarts/components';
import { LegacyGridContainLabel } from 'echarts/features';
import { registerAxisEndLabels } from '../extensions/endLabels';
import { registerFamily } from '../echarts';
import type { EChartsExtension, EChartsModules } from '../extensions/initializeECharts';

// Time axes share the brush, annotation markers and threshold components.
export function registerGrid(modules: EChartsModules, extensions: EChartsExtension[] = []) {
  registerFamily(
    [...modules, GridComponent, BrushComponent, MarkLineComponent, MarkAreaComponent, LegacyGridContainLabel],
    [registerAxisEndLabels, ...extensions]
  );
}
