import { CustomChart, ScatterChart, HeatmapChart } from 'echarts/charts';
import { VisualMapContinuousComponent, VisualMapPiecewiseComponent } from 'echarts/components';
import { registerFamily } from '../echarts';

export function register() {
  registerFamily([CustomChart, ScatterChart, HeatmapChart, VisualMapContinuousComponent, VisualMapPiecewiseComponent]);
}
