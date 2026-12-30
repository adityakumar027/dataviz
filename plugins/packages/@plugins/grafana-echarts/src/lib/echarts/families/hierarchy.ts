import { TreemapChart, SunburstChart, CustomChart } from 'echarts/charts';
import { registerFamily } from '../echarts';

export function register() {
  registerFamily([TreemapChart, SunburstChart, CustomChart]);
}
