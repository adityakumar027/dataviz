import { AxisPointerComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsExtension, EChartsModules } from './initializeECharts';
import { registerEdgeLabels } from './edgeLabels';

// The fade-in hook must precede LabelLayout, even if a relations panel loads last.
export const defaultModules: EChartsModules = [
  CanvasRenderer,
  TooltipComponent,
  LegendComponent,
  AxisPointerComponent,
  // Without this feature, ECharts accepts series.labelLayout but ignores it.
  LabelLayout,
];
export const defaultExtensions: readonly EChartsExtension[] = [registerEdgeLabels];
