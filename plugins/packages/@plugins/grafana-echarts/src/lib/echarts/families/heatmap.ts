import { BarChart, CustomChart, EffectScatterChart, HeatmapChart, LineChart, ScatterChart } from 'echarts/charts';
import { GraphicComponent, VisualMapContinuousComponent, VisualMapPiecewiseComponent } from 'echarts/components';
import { registerHeatmapCellsShape } from '../extensions/heatmapCellsShape';
import { registerGrid } from './grid';

export function register() {
  registerGrid(
    [
      BarChart,
      CustomChart,
      EffectScatterChart,
      GraphicComponent,
      HeatmapChart,
      LineChart,
      ScatterChart,
      VisualMapContinuousComponent,
      VisualMapPiecewiseComponent,
    ],
    [registerHeatmapCellsShape]
  );
}
