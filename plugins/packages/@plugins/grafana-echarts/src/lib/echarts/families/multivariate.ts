import { RadarChart, ParallelChart } from 'echarts/charts';
import { RadarComponent, ParallelComponent } from 'echarts/components';
import { registerFamily } from '../echarts';

export function register() {
  registerFamily([RadarChart, ParallelChart, RadarComponent, ParallelComponent]);
}
