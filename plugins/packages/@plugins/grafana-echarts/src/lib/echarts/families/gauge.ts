import { GaugeChart, CustomChart } from 'echarts/charts';
import { registerFamily } from '../echarts';

export function register() {
  registerFamily([GaugeChart, CustomChart]);
}
