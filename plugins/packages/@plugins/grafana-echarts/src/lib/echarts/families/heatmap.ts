import { BarChart, CustomChart, EffectScatterChart, HeatmapChart, LineChart, ScatterChart } from 'echarts/charts';
import { VisualMapContinuousComponent, VisualMapPiecewiseComponent } from 'echarts/components';
import { registerHeatmapCellsShape } from '../extensions/heatmapCellsShape';
import { registerGrid } from './grid';

export function register() {
  registerGrid(
    [
      BarChart,
      CustomChart,
      EffectScatterChart,
      HeatmapChart,
      LineChart,
      ScatterChart,
      VisualMapContinuousComponent,
      VisualMapPiecewiseComponent,
    ],
    [registerHeatmapCellsShape]
  );
}
